package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Чьё: договор «Машины и места», раздел 4 — «keeper git: он берёт github.token под пропуском машины»; своих ключей на компьютере нет.
func TestGitCredential(t *testing.T) {
	var got struct{ Type, Repo, auth string }
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		got.auth = r.Header.Get("authorization")
		if got.Repo == "team/site" {
			w.Write([]byte(`{"type":"reply","ok":true,"result":{"token":"ghs_1","expires":1}}`))
			return
		}
		w.Write([]byte(`{"type":"reply","ok":false,"error":"forbidden","why":"нет в заказе"}`))
	}))
	defer srv.Close()
	home := t.TempDir()
	os.WriteFile(filepath.Join(home, "machine.key"), []byte("box:kid:0123456789abcdef\n"), 0o600)
	os.WriteFile(filepath.Join(home, "keeper.json"), []byte(`{"base":"`+srv.URL+`","machine":"p-1"}`), 0o600)
	ask := func(action, path string) (string, error) {
		var out strings.Builder
		err := gitCredential(home, action, strings.NewReader("protocol=https\nhost=github.com\npath="+path+"\n\n"), &out)
		return out.String(), err
	}
	if out, err := ask("get", "team/site.git"); err != nil || out != "username=x-access-token\npassword=ghs_1\n" {
		t.Fatalf("токен: %q, %v", out, err)
	}
	if got.Type != "github.token" || got.auth != "Bearer box:kid:0123456789abcdef" {
		t.Fatalf("запрос флоту: %+v", got)
	}
	if out, err := ask("get", "team/other"); out != "quit=1\n" || err == nil || !strings.Contains(err.Error(), "нет в заказе") {
		t.Fatalf("отказ: %q, %v", out, err)
	}
	if out, err := ask("store", "team/site"); out != "" || err != nil {
		t.Fatalf("store: %q, %v", out, err)
	}
}
