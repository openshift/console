package oauth2

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"sync"
	"time"

	oidc "github.com/coreos/go-oidc"
	"golang.org/x/oauth2"

	"github.com/openshift/console/pkg/auth"
	"github.com/openshift/console/pkg/auth/sessions"
	oscrypto "github.com/openshift/library-go/pkg/crypto"

	"k8s.io/client-go/rest"
	"k8s.io/klog/v2"
)

const (
	stateCookieName   = "login-state"
	errorOAuth        = "oauth_error"
	stateLength       = 32 // hex-encoded 16 random bytes
	errorLoginState   = "login_state_error"
	errorCookie       = "cookie_error"
	errorInternal     = "internal_error"
	errorMissingCode  = "missing_code"
	errorMissingState = "missing_state"
	errorInvalidCode  = "invalid_code"
	errorInvalidState = "invalid_state"
)

var (
	// Cache HTTP clients to avoid recreating them for each request to the
	// OAuth server. The key is the ca.crt bytes cast to a string and the
	// value is a pointer to the http.Client. Keep two maps: one that
	// incldues system roots and one that doesn't.
	httpClientCache            sync.Map
	httpClientCacheSystemRoots sync.Map
)

type OAuth2Authenticator struct {
	clientFunc func() *http.Client

	clientID     string
	clientSecret string
	scopes       []string
	authSource   AuthSource
	googleIssuer bool

	loginMethod

	redirectURL   string
	errorURL      string
	successURL    string
	secureCookies bool

	k8sConfig *rest.Config
	metrics   *auth.Metrics

	// Custom login command to display in the console
	ocLoginCommand string

	// allowedRedirectHosts maps host (or host:port) strings that are
	// allowed for dynamic OAuth redirect_uri selection.
	allowedRedirectHosts map[string]bool
}

// loginMethod is used to handle OAuth2 responses and associate bearer tokens
// with a user.
//
// This interface is largely a hack to allow both OpenShift and generic Tectonic
// support. It should not be made public or exposed to other packages.
type loginMethod interface {
	// login turns on oauth2 token response into a user session and associates a
	// cookie with the user.
	login(http.ResponseWriter, *http.Request, *oauth2.Token) (*sessions.LoginState, error)
	// Removes user token cookie, but does not write a response.
	DeleteSession(http.ResponseWriter, *http.Request)
	// logout deletes any cookies associated with the user, and writes a no-content response.
	logout(http.ResponseWriter, *http.Request)
	// LogoutRedirectURL returns the URL to redirect to after a logout.
	LogoutRedirectURL() string

	// Authenticate checks if there's an authenticated session connected to the
	// request based on a cookie, and returns a user associated to the cookie
	// This does not itself perform an actual token request but it's based solely
	// on the cookie.
	Authenticate(http.ResponseWriter, *http.Request) (*auth.User, error)
	oauth2Config() *oauth2.Config
	GetSpecialURLs() auth.SpecialAuthURLs
}

// AuthSource allows callers to switch between Tectonic and OpenShift login support.
type AuthSource int

const (
	AuthSourceOIDC      AuthSource = 0
	AuthSourceOpenShift AuthSource = 1
)

type Config struct {
	AuthSource AuthSource

	IssuerURL              string
	LogoutRedirectOverride string // overrides the OIDC provider's front-channel logout URL
	IssuerCA               string
	RedirectURL            string
	ConsoleBaseAddress     string // used as post_logout_redirect_uri in OIDC RP-Initiated Logout
	ClientID               string
	ClientSecret           string
	Scope                  []string

	// K8sCA is required for OpenShift OAuth metadata discovery. This is the CA
	// used to talk to the master, which might be different than the issuer CA.
	K8sCA string

	SuccessURL string
	ErrorURL   string
	// cookiePath is an abstraction leak. (unfortunately, a necessary one.)
	CookiePath                      string
	SecureCookies                   bool
	CookieEncryptionKey             []byte
	CookieAuthenticationKey         []byte
	PreviousCookieEncryptionKey     []byte
	PreviousCookieAuthenticationKey []byte

	K8sConfig *rest.Config
	Metrics   *auth.Metrics

	// Custom login command to display in the console
	OCLoginCommand string

	// AllowedRedirectHosts maps host (or host:port) strings that are allowed
	// for dynamic OAuth redirect_uri rewriting (multi-domain console support).
	AllowedRedirectHosts map[string]bool
}

type completedConfig struct {
	*Config

	clientFunc func() *http.Client
}

func newHTTPClient(issuerCA string, includeSystemRoots bool) (*http.Client, error) {
	if issuerCA == "" {
		return http.DefaultClient, nil
	}
	data, err := os.ReadFile(issuerCA)
	if err != nil {
		return nil, fmt.Errorf("load issuer CA file %s: %v", issuerCA, err)
	}

	caKey := string(data)
	var certPool *x509.CertPool
	if includeSystemRoots {
		if httpClient, ok := httpClientCacheSystemRoots.Load(caKey); ok {
			return httpClient.(*http.Client), nil
		}
		certPool, err = x509.SystemCertPool()
		if err != nil {
			klog.Errorf("error copying system cert pool: %v", err)
			certPool = x509.NewCertPool()
		}
	} else {
		if httpClient, ok := httpClientCache.Load(caKey); ok {
			return httpClient.(*http.Client), nil
		}
		certPool = x509.NewCertPool()
	}
	if !certPool.AppendCertsFromPEM(data) {
		return nil, fmt.Errorf("file %s contained no CA data", issuerCA)
	}

	httpClient := &http.Client{
		Transport: &http.Transport{
			Proxy: http.ProxyFromEnvironment,
			TLSClientConfig: oscrypto.SecureTLSConfig(&tls.Config{
				RootCAs: certPool,
			}),
		},
		Timeout: time.Second * 5,
	}

	if includeSystemRoots {
		httpClientCacheSystemRoots.Store(caKey, httpClient)
	} else {
		httpClientCache.Store(caKey, httpClient)
	}

	return httpClient, nil
}

// NewAuthenticator initializes an Authenticator struct. It blocks until the authenticator is
// able to contact the provider.
func NewOAuth2Authenticator(ctx context.Context, config *Config) (*OAuth2Authenticator, error) {
	c, err := config.Complete()
	if err != nil {
		return nil, err
	}

	a := newUnstartedAuthenticator(c)

	authConfig := &oidcConfig{
		getClient:                       a.clientFunc,
		issuerURL:                       c.IssuerURL,
		logoutRedirectOverride:          c.LogoutRedirectOverride,
		clientID:                        c.ClientID,
		consoleBaseAddress:              c.ConsoleBaseAddress,
		cookiePath:                      c.CookiePath,
		secureCookies:                   c.SecureCookies,
		cookieAuthenticationKey:         c.CookieAuthenticationKey,
		cookieEncryptionKey:             c.CookieEncryptionKey,
		previousCookieAuthenticationKey: c.PreviousCookieAuthenticationKey,
		previousCookieEncryptionKey:     c.PreviousCookieEncryptionKey,
		constructOAuth2Config:           a.oauth2ConfigConstructor,
	}

	var tokenHandler loginMethod
	switch c.AuthSource {
	case AuthSourceOpenShift:
		// TODO: once https://github.com/kubernetes/kubernetes/issues/11948 is fixed,
		// copy the transport config from c.k8sConfig with rest.CopyConfig,
		// add the c.K8SCA to it and use the roundtripper created from that config
		//
		// Use the k8s CA for OAuth metadata discovery.
		k8sClient, errK8Client := newHTTPClient(c.K8sCA, true)
		if errK8Client != nil {
			return nil, errK8Client
		}

		tokenHandler, err = newOpenShiftAuth(ctx, k8sClient, authConfig)
		if err != nil {
			return nil, err
		}
	case AuthSourceOIDC:
		var prevKeys [][]byte
		if len(c.PreviousCookieAuthenticationKey) > 0 && len(c.PreviousCookieEncryptionKey) > 0 {
			prevKeys = [][]byte{c.PreviousCookieAuthenticationKey, c.PreviousCookieEncryptionKey}
		}
		sessionStore := sessions.NewSessionStore(
			c.CookieAuthenticationKey,
			c.CookieEncryptionKey,
			c.SecureCookies,
			c.CookiePath,
			prevKeys...,
		)
		tokenHandler, err = newOIDCAuth(ctx, sessionStore, authConfig, a.metrics)
		if err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("unknown auth source: %v", c.AuthSource)
	}
	a.loginMethod = tokenHandler

	return a, nil
}

func (a *OAuth2Authenticator) oauth2ConfigConstructor(endpointConfig oauth2.Endpoint) *oauth2.Config {
	// rebuild non-pointer struct each time to prevent any mutation
	scopesCopy := make([]string, len(a.scopes))
	copy(scopesCopy, a.scopes)
	baseOAuth2Config := oauth2.Config{
		ClientID:     a.clientID,
		ClientSecret: a.clientSecret,
		RedirectURL:  a.redirectURL,
		Scopes:       scopesCopy,
		Endpoint:     endpointConfig,
	}

	return &baseOAuth2Config
}

// oauth2ConfigForHost returns an oauth2.Config with the redirect URL rewritten
// to use the given host, if that host is in the allowed set. Otherwise it
// returns the default config with the original redirect URL.
func (a *OAuth2Authenticator) oauth2ConfigForHost(host string) *oauth2.Config {
	cfg := a.oauth2Config()
	if host == "" || !a.allowedRedirectHosts[host] {
		return cfg
	}
	u, err := url.Parse(a.redirectURL)
	if err != nil {
		klog.Errorf("failed to parse redirect URL %q: %v", a.redirectURL, err)
		return cfg
	}
	u.Host = host
	cfg.RedirectURL = u.String()
	return cfg
}

func newUnstartedAuthenticator(c *completedConfig) *OAuth2Authenticator {
	a := &OAuth2Authenticator{
		clientFunc: c.clientFunc,

		clientID:     c.ClientID,
		clientSecret: c.ClientSecret,
		scopes:       c.Scope,
		authSource:   c.AuthSource,
		googleIssuer: isGoogleIssuer(c.IssuerURL),

		redirectURL:          c.RedirectURL,
		errorURL:             c.ErrorURL,
		successURL:           c.SuccessURL,
		secureCookies:        c.SecureCookies,
		k8sConfig:            c.K8sConfig,
		metrics:              c.Metrics,
		ocLoginCommand:       c.OCLoginCommand,
		allowedRedirectHosts: c.AllowedRedirectHosts,
	}

	// For external OIDC providers, request a refresh token (offline access) so a
	// session can be re-established without an interactive login — see LoginFunc
	// for the full story. Google rejects the offline_access scope (HTTP 400
	// invalid_scope); for a Google issuer the refresh token is requested via
	// authorization request params instead.
	if c.AuthSource == AuthSourceOIDC && !a.googleIssuer && !slices.Contains(a.scopes, oidc.ScopeOfflineAccess) {
		a.scopes = append(a.scopes, oidc.ScopeOfflineAccess)
	}

	return a
}

// googleIssuerHost is the OIDC issuer host of Google's identity platform.
const googleIssuerHost = "accounts.google.com"

// isGoogleIssuer reports whether the given OIDC issuer URL belongs to Google.
// Google does not honor the standard `offline_access` scope; it returns a
// refresh token only when the authorization request carries access_type=offline.
func isGoogleIssuer(issuerURL string) bool {
	u, err := url.Parse(issuerURL)
	return err == nil && u.Host == googleIssuerHost
}

// LoginFunc redirects to the OIDC provider for user login.
func (a *OAuth2Authenticator) LoginFunc(w http.ResponseWriter, r *http.Request) {
	if a.metrics != nil {
		a.metrics.LoginRequested()
	}

	var randData [16]byte
	if _, err := io.ReadFull(rand.Reader, randData[:]); err != nil {
		panic(err)
	}
	state := hex.EncodeToString(randData[:])

	cookie := http.Cookie{
		Name:     stateCookieName + "-" + state[:8],
		Value:    state,
		HttpOnly: true,
		Secure:   a.secureCookies,
		Path:     "/auth",
		MaxAge:   300,
	}
	http.SetCookie(w, &cookie)

	// For external OIDC providers, request a refresh token so a session can be
	// re-established without an interactive login — e.g. after the short-lived
	// access token expires, after a pod restart, or when a request is
	// load-balanced to another replica that has no in-memory session (the OIDC
	// login path recovers a cross-pod session only from the refresh-token cookie;
	// see pkg/auth/oauth2/auth_oidc.go getLoginState). The standard way to ask
	// for one is the `offline_access` scope (added in newUnstartedAuthenticator).
	// Google rejects that scope (400 invalid_scope), so for a Google issuer it is
	// skipped and we instead pass access_type=offline, plus prompt=consent to
	// force Google to re-issue a refresh token even for already-consented
	// accounts. Not applied to the OpenShift OAuth source, whose tokens work
	// differently.
	authCodeOpts := []oauth2.AuthCodeOption{}
	if a.authSource == AuthSourceOIDC && a.googleIssuer {
		authCodeOpts = append(authCodeOpts, oauth2.AccessTypeOffline, oauth2.ApprovalForce)
	}
	http.Redirect(w, r, a.oauth2ConfigForHost(r.Host).AuthCodeURL(state, authCodeOpts...), http.StatusSeeOther)
}

// LogoutFunc cleans up session cookies.
func (a *OAuth2Authenticator) LogoutFunc(w http.ResponseWriter, r *http.Request) {
	if a.metrics != nil {
		a.metrics.LogoutRequested(auth.UnknownLogoutReason)
	}

	a.logout(w, r)
}

// CallbackFunc handles OAuth2 callbacks and code/token exchange.
// Requests with unexpected params are redirected to the root route.
func (a *OAuth2Authenticator) CallbackFunc(fn func(loginInfo sessions.LoginJSON, successURL string, w http.ResponseWriter)) func(w http.ResponseWriter, r *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		qErr := q.Get("error")
		qErrDesc := q.Get("error_description")
		code := q.Get("code")
		urlState := q.Get("state")

		if qErr != "" && qErrDesc != "" {
			klog.Errorf("OAuth error: %s", qErrDesc)
			a.redirectAuthError(w, qErrDesc)
			return
		}

		// Look up the per-state cookie for this login flow.
		var cookieState *http.Cookie
		if len(urlState) == stateLength {
			cookieState, _ = r.Cookie(stateCookieName + "-" + urlState[:8])
		}
		if cookieState == nil {
			// Fall back to legacy single cookie for rolling-update compat.
			var cookieErr error
			cookieState, cookieErr = r.Cookie(stateCookieName)
			if cookieErr != nil {
				klog.Errorf("failed to parse state cookie: %v", cookieErr)
				a.redirectAuthError(w, errorMissingState)
				return
			}
		}

		// Lack of both `error` and `code` indicates some other redirect with no params.
		if qErr == "" && code == "" {
			http.Redirect(w, r, a.errorURL, http.StatusSeeOther)
			return
		}

		if code == "" {
			klog.Error("missing auth code in query param")
			a.redirectAuthError(w, errorMissingCode)
			return
		}

		if urlState != cookieState.Value {
			klog.Errorf("state in url does not match state cookie %s", cookieState.Name)
			a.redirectAuthError(w, errorInvalidState)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: cookieState.Name, Path: "/auth", MaxAge: -1})

		ctx := oidc.ClientContext(r.Context(), a.clientFunc())
		oauthConfig := a.oauth2ConfigForHost(r.Host)
		token, err := oauthConfig.Exchange(ctx, code)
		if err != nil {
			klog.Errorf("unable to verify auth code with issuer: %v", err)
			a.redirectAuthError(w, errorInvalidCode)
			return
		}

		ls, err := a.login(w, r, token)
		if err != nil {
			klog.Errorf("error constructing login state: %v", err)
			a.redirectAuthError(w, errorInternal)
			return
		}

		if a.metrics != nil {
			a.metrics.LoginSuccessful(a.k8sConfig, ls)
		}

		klog.Infof("oauth success, redirecting to: %q", a.successURL)
		fn(ls.ToLoginJSON(), a.successURL, w)
	}
}

func (a *OAuth2Authenticator) redirectAuthError(w http.ResponseWriter, authErr string) {
	if a.metrics != nil {
		a.metrics.LoginFailed(auth.UnknownLoginFailureReason)
	}

	var u url.URL
	up, err := url.Parse(a.errorURL)
	if err != nil {
		u = url.URL{Path: a.errorURL}
	} else {
		u = *up
	}
	q := url.Values{}
	q.Set("error", authErr)
	q.Set("error_type", "auth")
	u.RawQuery = q.Encode()
	w.Header().Set("Location", u.String())
	w.WriteHeader(http.StatusSeeOther)
}

func (c *Config) Complete() (*completedConfig, error) {
	completed := &completedConfig{
		Config: c,
	}

	// make sure we get a valid starting client
	fallbackClient, err := newHTTPClient(c.IssuerCA, true)
	if err != nil {
		return nil, err
	}

	clientFunc := func() *http.Client {
		currentClient, err := newHTTPClient(c.IssuerCA, true)
		if err != nil {
			klog.Errorf("failed to get latest http client: %v", err)
			return fallbackClient
		}
		return currentClient
	}
	completed.clientFunc = clientFunc

	errURL := "/"
	if c.ErrorURL != "" {
		errURL = c.ErrorURL
	}
	completed.ErrorURL = errURL

	sucURL := "/"
	if c.SuccessURL != "" {
		sucURL = c.SuccessURL
	}
	completed.SuccessURL = sucURL

	if c.CookiePath == "" {
		completed.CookiePath = "/"
	}

	return completed, nil
}

func (a *OAuth2Authenticator) GetOCLoginCommand() string {
	return a.ocLoginCommand
}

func (a *OAuth2Authenticator) IsStatic() bool { return false }
