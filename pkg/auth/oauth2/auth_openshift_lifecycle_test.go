package oauth2

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/openshift/console/pkg/auth/sessions"
)

func Test_openShiftAuth_multipleRecoveriesBeforeLogout(t *testing.T) {
	var deletes atomic.Int32
	provider := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		deletes.Add(1)
		if r.Method != http.MethodDelete || r.URL.Path != "/apis/oauth.openshift.io/v1/oauthaccesstokens/"+tokenToObjectName("test-access-token") {
			t.Errorf("unexpected revocation request: %s %s", r.Method, r.URL.Path)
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
	cookieWriter := httptest.NewRecorder()
	require.NoError(t, o.sessions.SetRecoveryCookie(cookieWriter, httptest.NewRequest(http.MethodGet, "/api/", nil), "test-access-token", time.Now().Add(time.Hour)))
	newRequest := func(cookies []*http.Cookie) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/api/", nil)
		for _, cookie := range cookies {
			r.AddCookie(cookie)
		}
		return r
	}
	cookies := cookieWriter.Result().Cookies()
	var sessionToken string
	var recoveredCookies [][]*http.Cookie
	for i := 0; i < 3; i++ {
		writer := httptest.NewRecorder()
		ls, err := o.recoverSession(writer, newRequest(cookies))
		require.NoError(t, err)
		if i == 0 {
			sessionToken = ls.SessionToken()
		}
		require.Equal(t, sessionToken, ls.SessionToken(), "recoveries must reuse the same server session")
		responseCookies := append(writer.Result().Cookies(), cookies...)
		recoveredCookies = append(recoveredCookies, responseCookies)
		user, err := o.Authenticate(httptest.NewRecorder(), newRequest(responseCookies))
		require.NoError(t, err)
		require.Equal(t, "test-access-token", user.Token)
	}
	logoutWriter := httptest.NewRecorder()
	o.logout(logoutWriter, newRequest(cookies))
	require.Equal(t, http.StatusNoContent, logoutWriter.Code)
	require.Equal(t, int32(1), deletes.Load())
	require.Nil(t, o.sessions.GetSessionByToken(sessionToken))
	for _, responseCookies := range recoveredCookies {
		writer := httptest.NewRecorder()
		_, err := o.Authenticate(writer, newRequest(responseCookies))
		require.Error(t, err)
		for _, cookie := range writer.Result().Cookies() {
			require.Equal(t, -1, cookie.MaxAge, "authentication must not restore a logged-out session")
		}
	}
}

func Test_openShiftAuth_recoverRotationDueSession(t *testing.T) {
	wallTime := time.Now().Round(0)
	o := &openShiftAuth{sessions: sessions.NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api")}
	synctest.Test(t, func(t *testing.T) {
		// The session pruner runs on the wall clock outside this bubble.
		time.Sleep(wallTime.Sub(time.Now()))
		const token = "test-access-token"
		newRequest := func(cookies []*http.Cookie) *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/api/", nil)
			for _, cookie := range cookies {
				r.AddCookie(cookie)
			}
			return r
		}
		expiry := time.Now().Add(time.Hour)
		cookieWriter := httptest.NewRecorder()
		require.NoError(t, o.sessions.SetRecoveryCookie(cookieWriter, newRequest(nil), token, expiry))
		recoveryCookies := cookieWriter.Result().Cookies()
		firstWriter := httptest.NewRecorder()
		_, err := o.Authenticate(firstWriter, newRequest(recoveryCookies))
		require.NoError(t, err)
		firstID := o.sessions.GetCookieSessionToken(newRequest(firstWriter.Result().Cookies()))
		require.NotEmpty(t, firstID)
		first := o.sessions.GetSessionByToken(firstID)
		require.NotNil(t, first)

		time.Sleep(50 * time.Minute)
		require.True(t, first.ShouldRotate())
		require.False(t, first.IsExpired())

		replacementWriter := httptest.NewRecorder()
		_, err = o.Authenticate(replacementWriter, newRequest(recoveryCookies))
		require.NoError(t, err)
		followup := newRequest(replacementWriter.Result().Cookies())
		replacementID := o.sessions.GetCookieSessionToken(followup)
		require.NotEmpty(t, replacementID)
		require.NotEqual(t, firstID, replacementID)
		require.Nil(t, o.sessions.GetSessionByToken(firstID))
		replacement := o.sessions.GetSessionByToken(replacementID)
		require.NotNil(t, replacement)
		require.Equal(t, expiry.Unix(), replacement.ToLoginJSON().Exp)
		user, err := o.Authenticate(httptest.NewRecorder(), followup)
		require.NoError(t, err)
		require.Equal(t, token, user.Token)
	})
}

func Test_openShiftAuth_guardRetirement(t *testing.T) {
	o := &openShiftAuth{sessions: sessions.NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api")}
	writer := httptest.NewRecorder()
	_, err := o.login(writer, httptest.NewRequest(http.MethodGet, "/api/", nil), &oauth2.Token{
		AccessToken: "test-access-token", RefreshToken: "test-refresh-token", Expiry: time.Now().Add(time.Hour),
	})
	require.NoError(t, err)
	newRequest := func() *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/api/", nil)
		for _, cookie := range writer.Result().Cookies() {
			r.AddCookie(cookie)
		}
		return r
	}
	guard, release := o.sessionGuard(newRequest(), "")
	require.NotNil(t, guard)
	guard.Lock()
	guard.loggedOut = true
	guard.Unlock()
	queued, releaseQueued := o.sessionGuard(newRequest(), "")
	require.Same(t, guard, queued)
	prune := func(now time.Time) int {
		o.guardLock.Lock()
		defer o.guardLock.Unlock()
		o.pruneSessionGuards(now)
		return len(o.guardAliases)
	}
	future := time.Now().Add(2 * o.sessions.CookieLifetime())
	require.Equal(t, 3, prune(future), "in-flight and queued requests retain all aliases")
	release()
	require.Equal(t, 3, prune(future), "the queued request still owns the guard")
	releaseQueued()
	require.Equal(t, 3, prune(time.Now()), "logout markers outlive all issued cookies")
	replayed, releaseReplay := o.sessionGuard(newRequest(), "")
	require.Same(t, guard, replayed)
	replayed.Lock()
	require.True(t, replayed.loggedOut)
	replayed.Unlock()
	releaseReplay()

	// A rotated cookie can reach the same guard after the original cookies expire.
	o.guardLock.Lock()
	oldExpiry := o.guardAliases["refresh:test-refresh-token"].expiresAt
	o.rememberAlias("refresh:rotated", guard, oldExpiry.Add(-time.Hour))
	o.guardLock.Unlock()
	current, releaseCurrent := o.sessionGuard(httptest.NewRequest(http.MethodGet, "/api/", nil), "rotated")
	require.Same(t, guard, current)
	require.Equal(t, 1, prune(oldExpiry), "a request using the rotated token must not pin expired aliases")
	require.True(t, current.loggedOut)
	releaseCurrent()
	require.Zero(t, prune(future), "expired idle guards release every alias")
}
