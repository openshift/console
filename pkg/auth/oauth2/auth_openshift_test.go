package oauth2

import (
	"context"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	gorilla "github.com/gorilla/sessions"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/openshift/console/pkg/auth/csrfverifier"
	"github.com/openshift/console/pkg/auth/sessions"
	"github.com/openshift/console/pkg/middleware"
)

func Test_openShiftAuth_logout(t *testing.T) {
	tests := []struct {
		name                string
		recoveryCookie      string
		cleanupFailure      bool
		removeSession       bool
		recoverBeforeLogout bool
		expiredSession      bool
		refreshToken        string
		invalidIssuer       bool
		revocationStatus    int
		wantStatus          int
		wantDeletes         int32
	}{
		{
			name: "expired access token with stale refresh token", recoveryCookie: "expired", expiredSession: true,
			refreshToken: "test-refresh-token", wantStatus: http.StatusInternalServerError,
		},
		{
			name: "expired access token without refresh token", recoveryCookie: "expired", expiredSession: true,
			wantStatus: http.StatusInternalServerError,
		},
		{
			name: "existing session", recoveryCookie: "valid",
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name:       "existing session without recovery cookie",
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "existing session with expired recovery cookie", recoveryCookie: "expired",
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "existing session with invalid recovery cookie", recoveryCookie: "invalid",
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "completed recovery with stale logout cookies", recoveryCookie: "valid", removeSession: true, recoverBeforeLogout: true,
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "recovery cookie only", recoveryCookie: "valid", removeSession: true,
			wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "recovery and stale refresh cookies without session", recoveryCookie: "valid", removeSession: true,
			refreshToken: "test-refresh-token", wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
		{
			name: "recovery access token revocation failure with stale refresh cookie", recoveryCookie: "valid", removeSession: true,
			refreshToken: "test-refresh-token", revocationStatus: http.StatusInternalServerError,
			wantStatus: http.StatusInternalServerError, wantDeletes: 1,
		},
		{
			name: "stale refresh cookie without session or recovery cookie", removeSession: true,
			refreshToken: "test-refresh-token", wantStatus: http.StatusInternalServerError,
		},
		{
			name: "stale refresh cookie without session and invalid recovery cookie", removeSession: true, recoveryCookie: "invalid",
			refreshToken: "test-refresh-token", wantStatus: http.StatusInternalServerError,
		},
		{
			name: "expired recovery cookie with stale refresh cookie", removeSession: true, recoveryCookie: "expired",
			refreshToken: "test-refresh-token", wantStatus: http.StatusInternalServerError,
		},
		{
			name: "missing session and recovery cookie", removeSession: true,
			wantStatus: http.StatusInternalServerError,
		},
		{
			name: "expired recovery cookie only", recoveryCookie: "expired", removeSession: true,
			wantStatus: http.StatusInternalServerError,
		},
		{
			name: "invalid recovery cookie only", recoveryCookie: "invalid", removeSession: true,
			wantStatus: http.StatusInternalServerError,
		},
		{
			name: "revocation failure", recoveryCookie: "valid", revocationStatus: http.StatusInternalServerError,
			wantStatus: http.StatusInternalServerError, wantDeletes: 1,
		},
		{
			name: "access token revocation failure with stale refresh cookie", recoveryCookie: "valid",
			refreshToken: "test-refresh-token", revocationStatus: http.StatusInternalServerError,
			wantStatus: http.StatusInternalServerError, wantDeletes: 1,
		},
		{
			name: "cleanup failure still revokes token", recoveryCookie: "valid", cleanupFailure: true,
			wantStatus: http.StatusInternalServerError, wantDeletes: 1,
		},
		{
			name: "invalid issuer", recoveryCookie: "valid", invalidIssuer: true,
			wantStatus: http.StatusInternalServerError,
		},
		{
			name: "existing session with stale refresh token", recoveryCookie: "valid",
			refreshToken: "test-refresh-token", wantStatus: http.StatusNoContent, wantDeletes: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			const accessToken = "sha256~test-access-token"
			const recoveryToken = "sha256~test-recovery-token"
			expectedToken := accessToken
			if tt.removeSession {
				expectedToken = recoveryToken
			}
			var deletes atomic.Int32
			provider := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				deletes.Add(1)
				if r.Method != http.MethodDelete {
					t.Errorf("unexpected OAuth method: %s", r.Method)
				}
				if r.Header.Get("Authorization") != "Bearer "+expectedToken {
					t.Error("unexpected OAuth authorization header")
				}
				if r.URL.Path != "/apis/oauth.openshift.io/v1/oauthaccesstokens/"+tokenToObjectName(expectedToken) {
					t.Errorf("unexpected OAuth request: %s", r.URL.Path)
				}
				w.Header().Set("Content-Type", "application/json")
				if tt.revocationStatus != 0 && r.URL.Path == "/apis/oauth.openshift.io/v1/oauthaccesstokens/"+tokenToObjectName(expectedToken) {
					w.WriteHeader(tt.revocationStatus)
					if _, err := w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"InternalError","code":500}`)); err != nil {
						t.Errorf("failed to write OAuth failure response: %v", err)
					}
					return
				}
				if _, err := w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Success"}`)); err != nil {
					t.Errorf("failed to write OAuth success response: %v", err)
				}
			}))
			defer provider.Close()

			authnKey, encryptionKey := []byte(randomString(64)), []byte(randomString(32))
			o := &openShiftAuth{
				oidcConfig: &oidcConfig{issuerURL: provider.URL},
				k8sClient:  provider.Client(),
				sessions: sessions.NewSessionStore(
					authnKey, encryptionKey, false, "/api",
				),
			}
			if tt.invalidIssuer {
				o.issuerURL = ":invalid"
			}

			logoutURL, err := url.Parse("http://console.example.com/api/console/logout")
			require.NoError(t, err)
			jar, err := cookiejar.New(nil)
			require.NoError(t, err)
			expiry := time.Now().Add(time.Hour)
			if tt.expiredSession {
				expiry = time.Now().Add(-time.Hour)
			}
			loginRequest := httptest.NewRequest(http.MethodGet, logoutURL.String(), nil)
			loginWriter := httptest.NewRecorder()
			ls, err := o.login(loginWriter, loginRequest, &oauth2.Token{
				AccessToken: accessToken, RefreshToken: tt.refreshToken, Expiry: expiry,
			})
			require.NoError(t, err)
			jar.SetCookies(logoutURL, loginWriter.Result().Cookies())

			switch tt.recoveryCookie {
			case "valid", "expired":
				recoveryExpiry := time.Now().Add(time.Hour)
				if tt.recoveryCookie == "expired" || tt.expiredSession {
					recoveryExpiry = time.Now().Add(-time.Hour)
				}
				writer := httptest.NewRecorder()
				require.NoError(t, o.sessions.SetRecoveryCookie(writer, loginRequest, recoveryToken, recoveryExpiry))
				jar.SetCookies(logoutURL, writer.Result().Cookies())
			case "invalid":
				jar.SetCookies(logoutURL, []*http.Cookie{{Name: "openshift-recovery-token", Value: "invalid", Path: "/api"}})
			default:
				jar.SetCookies(logoutURL, []*http.Cookie{{Name: "openshift-recovery-token", MaxAge: -1, Path: "/api"}})
			}
			if tt.removeSession {
				o.sessions.ServerStore().DeleteBySessionToken(ls.SessionToken())
			}

			var recoveredSessionToken string
			if tt.recoverBeforeLogout {
				recoveryRequest := httptest.NewRequest(http.MethodGet, logoutURL.String(), nil)
				for _, cookie := range jar.Cookies(logoutURL) {
					recoveryRequest.AddCookie(cookie)
				}
				recovered, err := o.recoverSession(httptest.NewRecorder(), recoveryRequest)
				require.NoError(t, err)
				recoveredSessionToken = recovered.SessionToken()
			}

			request := httptest.NewRequest(http.MethodPost, logoutURL.String(), nil)
			for _, cookie := range jar.Cookies(logoutURL) {
				request.AddCookie(cookie)
			}
			if tt.cleanupFailure {
				cookie, err := gorilla.NewCookieStore(authnKey, encryptionKey).Get(request, "openshift-refresh-token")
				require.NoError(t, err)
				cookie.Values["invalid"] = make(chan int)
			}
			writer := httptest.NewRecorder()
			o.logout(writer, request)

			response := writer.Result()
			require.Equal(t, tt.wantStatus, response.StatusCode)
			require.Equal(t, tt.wantDeletes, deletes.Load())
			require.Nil(t, o.sessions.ServerStore().GetSession(ls.SessionToken(), ""))
			require.Nil(t, o.sessions.ServerStore().GetSession(recoveredSessionToken, ""))
			require.NotEmpty(t, response.Cookies())
			for _, cookie := range response.Cookies() {
				require.Equal(t, -1, cookie.MaxAge, "logout must only expire cookies: %s", cookie.Name)
				require.Equal(t, "/api", cookie.Path)
			}
			jar.SetCookies(logoutURL, response.Cookies())
			if tt.cleanupFailure {
				cookies := jar.Cookies(logoutURL)
				require.Len(t, cookies, 1)
				require.Equal(t, "openshift-refresh-token", cookies[0].Name)
			} else {
				require.Empty(t, jar.Cookies(logoutURL))
			}

			authenticator := &OAuth2Authenticator{loginMethod: o}
			upstreamCalled := false
			handler := middleware.AuthMiddleware(authenticator, csrfverifier.NewCSRFVerifier(nil, false), func(w http.ResponseWriter, r *http.Request) {
				upstreamCalled = true
			})
			followup := httptest.NewRequest(http.MethodGet, "http://console.example.com/api/kubernetes/apis/user.openshift.io/v1/users/~", nil)
			for _, cookie := range jar.Cookies(followup.URL) {
				followup.AddCookie(cookie)
			}
			followupWriter := httptest.NewRecorder()
			handler.ServeHTTP(followupWriter, followup)
			require.Equal(t, http.StatusUnauthorized, followupWriter.Code)
			require.Empty(t, followupWriter.Body.String())
			require.False(t, upstreamCalled)
		})
	}
}

func Test_openShiftAuth_recoverSession(t *testing.T) {
	o := &openShiftAuth{
		sessions: sessions.NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api"),
	}
	request := httptest.NewRequest(http.MethodGet, "/api/kubernetes/", nil)
	writer := httptest.NewRecorder()
	require.NoError(t, o.sessions.SetRecoveryCookie(writer, request, "test-access-token", time.Now().Add(time.Hour)))
	authRequest := httptest.NewRequest(http.MethodGet, "/api/kubernetes/", nil)
	for _, cookie := range writer.Result().Cookies() {
		authRequest.AddCookie(cookie)
	}

	recoveredWriter := httptest.NewRecorder()
	user, err := o.Authenticate(recoveredWriter, authRequest)
	require.NoError(t, err)
	require.Equal(t, "test-access-token", user.Token)
	var sessionCookie *http.Cookie
	for _, cookie := range recoveredWriter.Result().Cookies() {
		if cookie.Name == sessions.SessionCookieName() {
			sessionCookie = cookie
		}
	}
	require.NotNil(t, sessionCookie)
	require.Positive(t, sessionCookie.MaxAge)
}

func Test_openShiftAuth_logoutWaitsForRefresh(t *testing.T) {
	for _, missingRefreshCookie := range []bool{false, true} {
		t.Run(fmt.Sprintf("missing refresh cookie=%t", missingRefreshCookie), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			started := make(chan struct{})
			release := make(chan struct{})
			var refreshes, deletes atomic.Int32
			provider := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.URL.Path == "/token" {
					refreshes.Add(1)
					close(started)
					select {
					case <-release:
					case <-ctx.Done():
						return
					}
					if _, err := w.Write([]byte(`{"access_token":"fresh-access-token","refresh_token":"rotated-refresh-token","expires_in":3600,"token_type":"Bearer"}`)); err != nil {
						t.Errorf("failed to write refresh response: %v", err)
					}
					return
				}
				deletes.Add(1)
				if r.URL.Path != "/apis/oauth.openshift.io/v1/oauthaccesstokens/"+tokenToObjectName("fresh-access-token") ||
					r.Method != http.MethodDelete || r.Header.Get("Authorization") != "Bearer fresh-access-token" {
					t.Error("logout must revoke using the refreshed credentials")
				}
				if _, err := w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Success"}`)); err != nil {
					t.Errorf("failed to write revocation response: %v", err)
				}
			}))
			defer provider.Close()
			o := &openShiftAuth{
				oidcConfig: &oidcConfig{issuerURL: provider.URL, getClient: provider.Client},
				k8sClient:  provider.Client(),
				sessions:   sessions.NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api"),
			}
			loginRequest := httptest.NewRequest(http.MethodGet, "http://console.example.com/api/", nil)
			loginWriter := httptest.NewRecorder()
			ls, err := o.login(loginWriter, loginRequest, &oauth2.Token{
				AccessToken: "original-access-token", RefreshToken: "original-refresh-token", Expiry: time.Now().Add(time.Hour),
			})
			require.NoError(t, err)
			newRequest := func(method string, cookies []*http.Cookie) *http.Request {
				r := httptest.NewRequest(method, "http://console.example.com/api/console/logout", nil).WithContext(ctx)
				for _, cookie := range cookies {
					if method == http.MethodPost && missingRefreshCookie && cookie.Name == "openshift-refresh-token" {
						continue
					}
					r.AddCookie(cookie)
				}
				return r
			}
			cookies := loginWriter.Result().Cookies()
			refreshRequest := newRequest(http.MethodGet, cookies)
			refreshWriter := httptest.NewRecorder()
			config := &oauth2.Config{Endpoint: oauth2.Endpoint{TokenURL: provider.URL + "/token", AuthStyle: oauth2.AuthStyleInHeader}}
			refreshed := make(chan error, 1)
			go func() {
				_, err := o.refreshSession(ctx, refreshWriter, refreshRequest, config, "original-refresh-token")
				refreshed <- err
			}()
			select {
			case <-started:
			case <-ctx.Done():
				t.Fatal("refresh did not start")
			}
			logoutWriter := httptest.NewRecorder()
			loggedOut := make(chan struct{})
			go func() {
				o.logout(logoutWriter, newRequest(http.MethodPost, cookies))
				close(loggedOut)
			}()
			select {
			case <-loggedOut:
				t.Error("logout completed before the active refresh")
			case <-time.After(20 * time.Millisecond):
			}
			close(release)
			require.NoError(t, <-refreshed)
			select {
			case <-loggedOut:
			case <-ctx.Done():
				t.Fatal("logout did not complete")
			}
			require.Equal(t, http.StatusNoContent, logoutWriter.Code)
			require.Nil(t, o.sessions.ServerStore().GetSession(ls.SessionToken(), ""))
			for _, cookie := range logoutWriter.Result().Cookies() {
				require.Equal(t, -1, cookie.MaxAge)
			}
			for _, requestCookies := range [][]*http.Cookie{cookies, refreshWriter.Result().Cookies()} {
				request := newRequest(http.MethodGet, requestCookies)
				writer := httptest.NewRecorder()
				_, err := o.refreshSession(ctx, writer, request, config, o.sessions.GetCookieRefreshToken(request))
				require.Error(t, err)
				require.Empty(t, writer.Result().Cookies())
			}
			require.Equal(t, int32(1), refreshes.Load())
			require.Equal(t, int32(1), deletes.Load())
			require.Nil(t, o.sessions.ServerStore().GetSession(ls.SessionToken(), ""))
		})
	}
}

func Test_openShiftAuth_logoutBlocksConcurrentRecovery(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	revoking := make(chan struct{})
	release := make(chan struct{})
	provider := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(revoking)
		select {
		case <-release:
		case <-ctx.Done():
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if _, err := w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Success"}`)); err != nil {
			t.Errorf("failed to write revocation response: %v", err)
		}
	}))
	defer provider.Close()
	o := &openShiftAuth{
		oidcConfig: &oidcConfig{issuerURL: provider.URL},
		k8sClient:  provider.Client(),
		sessions:   sessions.NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api"),
	}
	loginRequest := httptest.NewRequest(http.MethodGet, "http://console.example.com/api/", nil)
	loginWriter := httptest.NewRecorder()
	ls, err := o.login(loginWriter, loginRequest, &oauth2.Token{AccessToken: "access-token", Expiry: time.Now().Add(time.Hour)})
	require.NoError(t, err)
	newRequest := func(method string) *http.Request {
		r := httptest.NewRequest(method, "http://console.example.com/api/console/logout", nil).WithContext(ctx)
		for _, cookie := range loginWriter.Result().Cookies() {
			r.AddCookie(cookie)
		}
		return r
	}
	logoutWriter := httptest.NewRecorder()
	loggedOut := make(chan struct{})
	go func() {
		o.logout(logoutWriter, newRequest(http.MethodPost))
		close(loggedOut)
	}()
	select {
	case <-revoking:
	case <-ctx.Done():
		t.Fatal("logout did not start revocation")
	}
	require.Nil(t, o.sessions.ServerStore().GetSession(ls.SessionToken(), ""))
	recoveryWriter := httptest.NewRecorder()
	var recoveryErr error
	recovered := make(chan struct{})
	go func() {
		_, recoveryErr = o.Authenticate(recoveryWriter, newRequest(http.MethodGet))
		close(recovered)
	}()
	require.Eventually(t, func() bool {
		select {
		case <-recovered:
			return true
		default:
		}
		o.guardLock.Lock()
		defer o.guardLock.Unlock()
		alias := o.guardAliases["session:"+ls.SessionToken()]
		return alias != nil && alias.users >= 2
	}, time.Second, time.Millisecond, "recovery must reach the lifecycle guard or reject the request")
	close(release)
	select {
	case <-loggedOut:
	case <-ctx.Done():
		t.Fatal("logout did not complete")
	}
	select {
	case <-recovered:
	case <-ctx.Done():
		t.Fatal("recovery did not complete")
	}
	require.Equal(t, http.StatusNoContent, logoutWriter.Code)
	require.Error(t, recoveryErr)
	for _, cookie := range recoveryWriter.Result().Cookies() {
		require.Negative(t, cookie.MaxAge, "recovery must not issue a live cookie")
	}
	require.Zero(t, o.sessions.ServerStore().SessionCount(), "recovery must not leave a replacement session")
}
