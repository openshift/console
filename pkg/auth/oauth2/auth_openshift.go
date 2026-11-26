package oauth2

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/rest"
	"k8s.io/klog/v2"

	oauthv1client "github.com/openshift/client-go/oauth/clientset/versioned/typed/oauth/v1"

	"github.com/openshift/console/pkg/auth"
	"github.com/openshift/console/pkg/auth/sessions"
	"github.com/openshift/console/pkg/proxy"
	"github.com/openshift/console/pkg/serverutils/asynccache"
	"github.com/openshift/console/pkg/utils"
)

// openShiftAuth implements OpenShift Authentication as defined in:
// https://access.redhat.com/documentation/en-us/openshift_container_platform/4.9/html/authentication_and_authorization/understanding-authentication
type openShiftAuth struct {
	*oidcConfig

	k8sClient *http.Client

	oauthEndpointCache *asynccache.AsyncCache[*oidcDiscovery]
	sessions           *sessions.CombinedSessionStore
	guardAliases       map[string]*guardAlias
	guardLock          sync.Mutex
	nextGuardCleanup   time.Time
}

type openShiftRefreshLock struct {
	sync.Mutex
	loggedOut    bool
	sessionToken string
}

type guardAlias struct {
	guard     *openShiftRefreshLock
	users     int
	expiresAt time.Time
}

type oidcDiscovery struct {
	Issuer string `json:"issuer"`
	Auth   string `json:"authorization_endpoint"`
	Token  string `json:"token_endpoint"`
}

func validateAbsURL(value string) error {
	ur, err := url.Parse(value)
	if err != nil {
		return err
	}

	if ur == nil || ur.String() == "" || ur.Scheme == "" || ur.Host == "" {
		return fmt.Errorf("url is not absolute: %v", ur)
	}

	return nil
}

func newOpenShiftAuth(ctx context.Context, k8sClient *http.Client, c *oidcConfig) (loginMethod, error) {
	o := &openShiftAuth{
		oidcConfig: c,
		k8sClient:  k8sClient,
	}

	var err error
	// TODO: repeat the discovery several times as in the auth.go logic
	o.oauthEndpointCache, err = asynccache.NewAsyncCache[*oidcDiscovery](ctx, 5*time.Minute, o.getOIDCDiscoveryInternal)
	if err != nil {
		return nil, fmt.Errorf("failed to construct OAuth endpoint cache: %w", err)
	}
	o.oauthEndpointCache.Run(ctx)

	var authnKey, encryptionKey []byte
	if len(c.cookieAuthenticationKey) > 0 && len(c.cookieEncryptionKey) > 0 {
		authnKey = c.cookieAuthenticationKey
		encryptionKey = c.cookieEncryptionKey
	} else {
		authnKeyStr, err := utils.RandomString(64)
		if err != nil {
			return nil, err
		}
		encryptionKeyStr, err := utils.RandomString(32)
		if err != nil {
			return nil, err
		}
		authnKey = []byte(authnKeyStr)
		encryptionKey = []byte(encryptionKeyStr)
	}

	var previousKeyPairs [][]byte
	if len(c.previousCookieAuthenticationKey) > 0 && len(c.previousCookieEncryptionKey) > 0 {
		previousKeyPairs = [][]byte{c.previousCookieAuthenticationKey, c.previousCookieEncryptionKey}
	}

	o.sessions = sessions.NewSessionStore(
		authnKey,
		encryptionKey,
		c.secureCookies,
		c.cookiePath,
		previousKeyPairs...,
	)

	return o, nil
}

func (o *openShiftAuth) getOIDCDiscovery() *oidcDiscovery {
	return o.oauthEndpointCache.GetItem()
}

func (o *openShiftAuth) getOIDCDiscoveryInternal(ctx context.Context) (*oidcDiscovery, error) {
	// Use metadata discovery to determine the OAuth2 token and authorization URL.
	// https://access.redhat.com/documentation/en-us/openshift_container_platform/4.9/html/authentication_and_authorization/configuring-internal-oauth#oauth-server-metadata_configuring-internal-oauth
	wellKnownURL := strings.TrimSuffix(o.issuerURL, "/") + "/.well-known/oauth-authorization-server"

	req, err := http.NewRequest(http.MethodGet, wellKnownURL, nil)
	if err != nil {
		return nil, err
	}

	resp, err := o.k8sClient.Do(req.WithContext(ctx))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("discovery through endpoint %s failed: %s",
			wellKnownURL, resp.Status)
	}

	metadata := &oidcDiscovery{}
	if err := json.NewDecoder(resp.Body).Decode(metadata); err != nil {
		return nil, fmt.Errorf("discovery through endpoint %s failed to decode body: %v",
			wellKnownURL, err)
	}

	if err := validateAbsURL(metadata.Issuer); err != nil {
		return nil, err
	}

	if err := validateAbsURL(metadata.Auth); err != nil {
		return nil, err
	}

	if err := validateAbsURL(metadata.Token); err != nil {
		return nil, err
	}

	// Make sure we can talk to the issuer endpoint.
	req, err = http.NewRequest(http.MethodHead, metadata.Issuer, nil)
	if err != nil {
		return nil, err
	}

	resp, err = o.getClient().Do(req.WithContext(ctx))
	if err != nil {
		return nil, fmt.Errorf("request to OAuth issuer endpoint %s failed: %v",
			metadata.Token, err)
	}
	defer resp.Body.Close()

	return metadata, nil
}

func (o *openShiftAuth) login(w http.ResponseWriter, r *http.Request, token *oauth2.Token) (*sessions.LoginState, error) {
	if token.AccessToken == "" {
		return nil, fmt.Errorf("token response did not contain an access token %#v", token)
	}

	ls, err := o.sessions.AddSession(w, r, nil, token)
	if err != nil {
		return nil, fmt.Errorf("failed to create session: %w", err)
	}

	if err := o.sessions.SetRecoveryCookie(w, r, token.AccessToken, token.Expiry); err != nil {
		klog.V(4).Infof("failed to set recovery cookie: %v", err)
	}

	return ls, nil
}

func (o *openShiftAuth) DeleteSession(w http.ResponseWriter, r *http.Request) {
	o.sessions.DeleteSession(w, r)
	o.sessions.ClearRecoveryCookie(w, r)
}

// sessionGuard associates cookies from the same login with one lifecycle lock.
func (o *openShiftAuth) sessionGuard(r *http.Request, refreshToken string) (*openShiftRefreshLock, func()) {
	var keys []string
	if token := o.sessions.GetCookieSessionToken(r); token != "" {
		keys = append(keys, "session:"+token)
	}
	if token, _, ok := o.sessions.GetRecoveryCookie(r); ok {
		keys = append(keys, "recovery:"+token)
	}
	if refreshToken == "" {
		refreshToken = o.sessions.GetCookieRefreshToken(r)
	}
	if refreshToken != "" {
		keys = append(keys, "refresh:"+refreshToken)
	}
	if len(keys) == 0 {
		return nil, nil
	}

	o.guardLock.Lock()
	defer o.guardLock.Unlock()
	now := time.Now()
	// Retire idle guards lazily when another credential-bearing request arrives.
	if !now.Before(o.nextGuardCleanup) {
		o.pruneSessionGuards(now)
		o.nextGuardCleanup = now.Add(time.Minute)
	}
	var guard *openShiftRefreshLock
	for _, key := range keys {
		if alias := o.guardAliases[key]; alias != nil {
			guard = alias.guard
			break
		}
	}
	if guard == nil {
		guard = &openShiftRefreshLock{}
	}
	aliases := make([]*guardAlias, 0, len(keys))
	for _, key := range keys {
		alias := o.rememberAlias(key, guard, now)
		alias.users++
		aliases = append(aliases, alias)
	}
	return guard, func() {
		o.guardLock.Lock()
		defer o.guardLock.Unlock()
		for _, alias := range aliases {
			alias.users--
		}
	}
}

// pruneSessionGuards requires guardLock and retains guards used by queued requests.
func (o *openShiftAuth) pruneSessionGuards(now time.Time) {
	for key, alias := range o.guardAliases {
		if alias.users == 0 && !now.Before(alias.expiresAt) {
			delete(o.guardAliases, key)
		}
	}
}

// rememberAlias requires guardLock. SecureCookie accepts the entire last second of MaxAge.
func (o *openShiftAuth) rememberAlias(key string, guard *openShiftRefreshLock, now time.Time) *guardAlias {
	if o.guardAliases == nil {
		o.guardAliases = make(map[string]*guardAlias)
	}
	alias := o.guardAliases[key]
	if alias == nil || alias.guard != guard {
		alias = &guardAlias{guard: guard}
		o.guardAliases[key] = alias
	}
	if expiry := now.Truncate(time.Second).Add(o.sessions.CookieLifetime() + time.Second); expiry.After(alias.expiresAt) {
		alias.expiresAt = expiry
	}
	return alias
}

func (o *openShiftAuth) logout(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	refreshGuard, release := o.sessionGuard(r, "")
	if refreshGuard != nil {
		defer release()
		refreshGuard.Lock()
		defer refreshGuard.Unlock()
	}

	// Read credentials without creating or updating a session.
	ls, err := o.sessions.GetSession(w, r)
	if err == nil && ls == nil && refreshGuard != nil && refreshGuard.sessionToken != "" {
		ls = o.sessions.GetSessionByToken(refreshGuard.sessionToken)
	}
	var token string
	var expired bool
	if err == nil {
		if ls != nil {
			token = ls.AccessToken()
			expired = ls.IsExpired()
		} else {
			if accessToken, expiry, ok := o.sessions.GetRecoveryCookie(r); ok {
				token = accessToken
				expired = !time.Now().Before(expiry)
			}
		}
	}

	if err == nil && (token == "" || expired) {
		err = fmt.Errorf("no usable access token is available")
	}

	// Clear local state before writing response headers, including error responses.
	var trackedSession string
	if refreshGuard != nil {
		trackedSession = refreshGuard.sessionToken
	}
	cleanupErr := o.sessions.DeleteSessionWithToken(w, r, trackedSession)
	if cleanupErr != nil {
		klog.Errorf("failed to delete session on logout: %v", cleanupErr)
	}
	o.sessions.ClearRecoveryCookie(w, r)
	if refreshGuard != nil {
		refreshGuard.loggedOut = true
	}

	if err != nil {
		klog.Errorf("error logging out: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	k8sURL, err := url.Parse(o.issuerURL)
	if err != nil {
		klog.Errorf("failed to parse the URL to kube-apiserver: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	configWithBearerToken := &rest.Config{
		Host:        "https://" + k8sURL.Host,
		Transport:   o.k8sClient.Transport,
		BearerToken: token,
		Timeout:     30 * time.Second,
	}

	oauthClient, err := oauthv1client.NewForConfig(configWithBearerToken)
	if err != nil {
		klog.Errorf("failed setting up the oauthaccesstokens client: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	err = oauthClient.OAuthAccessTokens().Delete(ctx, tokenToObjectName(token), metav1.DeleteOptions{})
	if err != nil {
		klog.Errorf("failed to revoke access token on logout: %v", err)
	}

	if err != nil || cleanupErr != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (o *openShiftAuth) refreshSession(ctx context.Context, w http.ResponseWriter, r *http.Request, oauthConfig *oauth2.Config, cookieRefreshToken string) (*sessions.LoginState, error) {
	guard, release := o.sessionGuard(r, cookieRefreshToken)
	if guard == nil {
		return nil, fmt.Errorf("no session credentials are available")
	}
	defer release()
	guard.Lock()
	defer guard.Unlock()
	if guard.loggedOut {
		return nil, fmt.Errorf("session was logged out")
	}

	session, err := o.sessions.GetSession(w, r)
	if err != nil {
		return nil, err
	}

	// if the refresh token got changed by someone else in the meantime (guarded by the refreshLock),
	//  use the most current session instead of doing the full token refresh
	if session != nil && session.RefreshToken() != cookieRefreshToken {
		o.sessions.UpdateCookieRefreshToken(w, r, session.RefreshToken())
		o.guardLock.Lock()
		o.rememberAlias("refresh:"+session.RefreshToken(), guard, time.Now())
		o.guardLock.Unlock()
		return session, nil
	}

	newTokens, err := oauthConfig.TokenSource(
		context.WithValue(ctx, oauth2.HTTPClient, o.getClient()), // supply our client with custom trust
		&oauth2.Token{RefreshToken: cookieRefreshToken},
	).Token()

	if err != nil {
		return nil, fmt.Errorf("failed to refresh a token: %w", err)
	}

	ls, err := o.sessions.UpdateTokens(w, r, nil, newTokens)
	if err != nil {
		return nil, fmt.Errorf("failed to update session tokens: %w", err)
	}

	guard.sessionToken = ls.SessionToken()
	o.guardLock.Lock()
	if newTokens.RefreshToken != "" {
		o.rememberAlias("refresh:"+newTokens.RefreshToken, guard, time.Now())
	}
	o.rememberAlias("session:"+ls.SessionToken(), guard, time.Now())
	o.guardLock.Unlock()
	return ls, nil
}

func (o *openShiftAuth) getLoginState(w http.ResponseWriter, r *http.Request) (*sessions.LoginState, error) {
	ls, err := o.sessions.GetSession(w, r)
	if err != nil {
		return nil, fmt.Errorf("failed to retrieve login state: %v", err)
	}

	if ls == nil || ls.ShouldRotate() {
		if refreshToken := o.sessions.GetCookieRefreshToken(r); refreshToken != "" {
			return o.refreshSession(r.Context(), w, r, o.oauth2Config(), refreshToken)
		}

		if ls == nil {
			if recovered, recoverErr := o.recoverSession(w, r); recoverErr == nil {
				return recovered, nil
			}
		}

		return nil, fmt.Errorf("a session was not found on server or is expired")
	}
	return ls, nil
}

func (o *openShiftAuth) recoverSession(w http.ResponseWriter, r *http.Request) (*sessions.LoginState, error) {
	guard, release := o.sessionGuard(r, "")
	if guard != nil {
		defer release()
		guard.Lock()
		defer guard.Unlock()
		if guard.loggedOut {
			return nil, fmt.Errorf("session was logged out")
		}
	}

	accessToken, expiry, ok := o.sessions.GetRecoveryCookie(r)
	if !ok {
		return nil, fmt.Errorf("no recovery cookie")
	}

	if time.Now().After(expiry) {
		o.sessions.ClearRecoveryCookie(w, r)
		return nil, fmt.Errorf("recovery token expired")
	}

	token := &oauth2.Token{
		AccessToken: accessToken,
		Expiry:      expiry,
	}

	var trackedSession string
	if guard != nil {
		trackedSession = guard.sessionToken
	}
	ls, err := o.sessions.RecoverSession(w, r, trackedSession, token)
	if err != nil {
		return nil, fmt.Errorf("failed to recover session: %w", err)
	}

	if guard != nil {
		guard.sessionToken = ls.SessionToken()
		o.guardLock.Lock()
		o.rememberAlias("session:"+ls.SessionToken(), guard, time.Now())
		if ls.RefreshToken() != "" {
			o.rememberAlias("refresh:"+ls.RefreshToken(), guard, time.Now())
		}
		o.guardLock.Unlock()
	}
	klog.V(4).Info("session recovered from cookie after pod restart")
	return ls, nil
}

func (o *openShiftAuth) LogoutRedirectURL() string {
	return o.logoutRedirectOverride
}

func (o *openShiftAuth) Authenticate(w http.ResponseWriter, r *http.Request) (*auth.User, error) {
	ls, err := o.getLoginState(w, r)
	if err != nil {
		return nil, fmt.Errorf("authentication error: %w", err)
	}

	if ls == nil {
		return nil, fmt.Errorf("user not authenticated")
	}

	return &auth.User{
		Token: ls.AccessToken(),
	}, nil
}

func (o *openShiftAuth) GetSpecialURLs() auth.SpecialAuthURLs {
	discovery := o.getOIDCDiscovery()

	// Special page on the integrated OAuth server for requesting a token.
	// TODO: We will need to implement this directly console to support external OAuth servers.
	requestTokenURL := proxy.SingleJoiningSlash(discovery.Token, "/request")
	kubeAdminLogoutURL := proxy.SingleJoiningSlash(discovery.Issuer, "/logout")

	return auth.SpecialAuthURLs{
		RequestToken:    requestTokenURL,
		KubeAdminLogout: kubeAdminLogoutURL,
	}
}

func (o *openShiftAuth) oauth2Config() *oauth2.Config {
	metadata := o.getOIDCDiscovery()

	return o.constructOAuth2Config(oauth2.Endpoint{
		AuthURL:  metadata.Auth,
		TokenURL: metadata.Token,
	})
}

func tokenToObjectName(token string) string {
	const sha256Prefix = "sha256~"

	name := strings.TrimPrefix(token, sha256Prefix)
	h := sha256.Sum256([]byte(name))
	return sha256Prefix + base64.RawURLEncoding.EncodeToString(h[0:])
}
