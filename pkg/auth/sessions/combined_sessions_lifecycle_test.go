package sessions

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestCombinedSessionStore_RecoverSession(t *testing.T) {
	start := time.Now()
	tests := []struct {
		name            string
		recoveryToken   string
		elapsed         time.Duration
		wantError       bool
		wantReplacement bool
	}{
		{name: "same credential", recoveryToken: "original"},
		{name: "different credential", recoveryToken: "different", wantError: true},
		{name: "rotation due before expiry", recoveryToken: "original", elapsed: 50 * time.Minute, wantReplacement: true},
		{name: "expired tracked session", recoveryToken: "original", elapsed: 2 * time.Hour, wantReplacement: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api")
			original, err := store.AddSession(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/", nil), nil, &oauth2.Token{AccessToken: "original", Expiry: start.Add(time.Hour)})
			require.NoError(t, err)
			store.serverStore.mux.Lock()
			original.now = func() time.Time { return start.Add(tt.elapsed) }
			store.serverStore.mux.Unlock()
			writer := httptest.NewRecorder()
			recovered, err := store.RecoverSession(writer, httptest.NewRequest(http.MethodGet, "/api/", nil), original.SessionToken(), &oauth2.Token{AccessToken: tt.recoveryToken, Expiry: start.Add(3 * time.Hour)})
			require.Equal(t, 1, store.serverStore.SessionCount())
			if tt.wantError {
				require.Error(t, err)
				require.Nil(t, recovered)
				require.Empty(t, writer.Result().Cookies())
				require.Same(t, original, store.GetSessionByToken(original.SessionToken()))
				return
			}
			require.NoError(t, err)
			if tt.wantReplacement {
				require.NotEqual(t, original.SessionToken(), recovered.SessionToken())
				require.Nil(t, store.GetSessionByToken(original.SessionToken()))
			} else {
				require.Equal(t, original.SessionToken(), recovered.SessionToken())
			}
			request := httptest.NewRequest(http.MethodGet, "/api/", nil)
			for _, cookie := range writer.Result().Cookies() {
				request.AddCookie(cookie)
			}
			fromCookie, err := store.GetSession(httptest.NewRecorder(), request)
			require.NoError(t, err)
			require.NotNil(t, fromCookie)
			require.Equal(t, recovered.SessionToken(), fromCookie.SessionToken())
			require.Equal(t, tt.recoveryToken, fromCookie.AccessToken())
			require.False(t, fromCookie.ShouldRotate())
		})
	}
}

func TestCombinedSessionStore_RecoverSessionCookieFailure(t *testing.T) {
	store := NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api")
	request := httptest.NewRequest(http.MethodGet, "/api/", nil)
	store.getCookieSession(request).sessionToken.Values["invalid"] = make(chan int)
	_, err := store.RecoverSession(httptest.NewRecorder(), request, "", &oauth2.Token{AccessToken: "replacement", Expiry: time.Now().Add(time.Hour)})
	require.Error(t, err)
	require.Empty(t, store.serverStore.byToken, "failed recovery must not leave an untracked session")
}

func TestCombinedSessionStore_DeleteTrackedSessionDuringLogin(t *testing.T) {
	store := NewSessionStore([]byte(randomString(64)), []byte(randomString(32)), false, "/api")
	tokens := make(chan string)
	done := make(chan struct{})
	go func() {
		defer close(tokens)
		for i := 0; i < 300; i++ {
			ls, err := store.AddSession(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/", nil), nil, &oauth2.Token{AccessToken: "test-access", Expiry: time.Now().Add(time.Hour)})
			if err != nil {
				t.Error(err)
				return
			}
			tokens <- ls.SessionToken()
		}
	}()
	go func() {
		defer close(done)
		for token := range tokens {
			if err := store.DeleteSessionWithToken(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/", nil), token); err != nil {
				t.Error(err)
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("concurrent login and deletion did not complete")
	}
	require.Empty(t, store.serverStore.byToken)
}
