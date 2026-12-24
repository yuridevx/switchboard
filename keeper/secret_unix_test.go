//go:build unix

package main

// Значение не остаётся после команды сейфа ни на диске, ни в выводе; о чём она промолчала бы — говорит. Все значения случайные.
import (
	"bytes"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func buildSb(t *testing.T) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), "sb")
	if b, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, b)
	}
	return bin
}

// чьё: дизайн, «Команда sb»: команда кончилась — файла нет; «Чего он не держит» называет только принудительное снятие (kill -9).
func TestSecretFileLeavesWithTheCommand(t *testing.T) {
	bin := buildSb(t)
	for name, end := range map[string]func(cmd *exec.Cmd, out *os.File){
		"вывод закрыли: … | head -1": func(_ *exec.Cmd, out *os.File) { io.ReadFull(out, make([]byte, 10)); out.Close() },
		"терминал или ssh закрылись, HUP": func(cmd *exec.Cmd, out *os.File) {
			io.ReadFull(out, make([]byte, 10))
			cmd.Process.Signal(syscall.SIGHUP)
		},
		"сняли, TERM": func(cmd *exec.Cmd, out *os.File) {
			io.ReadFull(out, make([]byte, 10))
			cmd.Process.Signal(syscall.SIGTERM)
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("XDG_RUNTIME_DIR", dir)
			secretStand(t, map[string]map[string]string{"pem": {"KEY_FILE": random(40)}})
			r, w, _ := os.Pipe()
			cmd := exec.Command(bin, "secret", "run", "pem", "--file", "KEY_FILE", "--", `while sleep 0.02; do echo строка вывода; done`)
			cmd.Stdout = w
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			w.Close()
			end(cmd, r)
			done := make(chan error, 1)
			go func() { done <- cmd.Wait() }()
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				cmd.Process.Kill()
				t.Error("команда не кончилась")
			}
			if left, _ := filepath.Glob(filepath.Join(dir, "*", "*")); len(left) > 0 {
				t.Errorf("файл с ключом остался: %d", len(left))
			}
		})
	}
}

// чьё: код. Пущенная через nohup переживает уход терминала вместе со своей командой.
func TestSecretNohup(t *testing.T) {
	bin := buildSb(t)
	secretStand(t, map[string]map[string]string{"k": {"TOKEN": random(20)}})
	r, w, _ := os.Pipe()
	cmd := exec.Command("nohup", bin, "secret", "run", "k", "--", `echo начала; sleep 0.3; echo кончила`)
	cmd.Stdout = w
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	w.Close()
	begin := make([]byte, len("начала\n"))
	io.ReadFull(r, begin)
	cmd.Process.Signal(syscall.SIGHUP)
	rest, _ := io.ReadAll(r)
	if err := cmd.Wait(); err != nil || string(rest) != "кончила\n" {
		t.Errorf("команду сняли вместе с терминалом: %v, вывод %q", err, rest)
	}
}

// чьё: дизайн, «Чего он не держит»: точки ставятся на само значение и его base64.
func TestSecretBasicHeader(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	for n := 20; n < 23; n++ { // длина решает, на каком знаке base64 кончится значение
		for _, user := range []string{`$TOKEN:`, `x-access-token:$TOKEN`, `api:$TOKEN`, `me:$TOKEN`} { // «имя:» перед значением и «:» после
			v := random(n)
			secretStand(t, map[string]map[string]string{"k": {"TOKEN": v}})
			_, out, err := sbSecret(t, "", "run", "k", "--", fmt.Sprintf(`curl -sv -u "%s" %s`, user, srv.URL))
			if err != nil {
				t.Fatal(err)
			}
			for _, l := range strings.Split(out, "\n") {
				if _, b, ok := strings.Cut(l, "Basic "); ok {
					raw, _ := base64.StdEncoding.DecodeString(strings.TrimSpace(b))
					if bytes.Contains(raw, []byte(v)) {
						t.Errorf("-u %s, значение в %d знаков: из заголовка читается целиком", user, len(v))
					}
				}
			}
		}
	}
}

func TestSecretBase64Wrapped(t *testing.T) {
	v := random(90)
	secretStand(t, map[string]map[string]string{"k": {"TOKEN": v}})
	_, out, _ := sbSecret(t, "", "run", "k", "--", `printf %s "$TOKEN" | base64`)
	raw, _ := base64.StdEncoding.DecodeString(strings.ReplaceAll(out, "\n", ""))
	if string(raw) == v {
		t.Error("base64 с переносами: значение читается целиком")
	}
}

// значение одного — начало другого, вывод пришёл двумя кусками
func TestSecretMaskPieces(t *testing.T) {
	a := random(12)
	b := a + random(20)
	var out bytes.Buffer
	m := newMask(&out, []string{a, b})
	m.Write([]byte(b[:len(a)+3]))
	m.Write([]byte(b[len(a)+3:] + "\n"))
	m.end()
	if strings.Contains(out.String(), b[len(a)+3:]) {
		t.Errorf("хвост длинного значения вышел: %q", out.String())
	}
}

func TestSecretSameVar(t *testing.T) {
	a, b := random(12), random(12)
	secretStand(t, map[string]map[string]string{"secret": {"SECRET": a}, "secret-2": {"SECRET": b}})
	t.Setenv("A", a)
	code, out, err := sbSecret(t, "", "run", "secret,secret-2", "--", `test "$SECRET" = "$A"`)
	if err == nil {
		t.Errorf("два секрета в одной переменной: запуск прошёл молча, код %d %s", code, out)
	}
}

// чьё: решение code-chief 24 дек. 2026 — новый ключ не теряется молча
func TestSecretPutLines(t *testing.T) {
	secrets := map[string]map[string]string{}
	secretStand(t, secrets)
	pem := "-----BEGIN KEY-----\n" + random(20) + "\n-----END KEY-----"
	if _, _, err := sbSecret(t, "# вход\n\nLOGIN=yuri\nKEY="+pem+"\n", "put", "q", "--about", "x", "--var", "LOGIN", "--var", "KEY"); err == nil || strings.Contains(err.Error(), "BEGIN") || secrets["q"] != nil {
		t.Errorf("ключ в несколько строк лёг первой строкой: %v", err)
	}
}

func TestSecretListRefusedReplacement(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"type":"reply","ok":true,"result":{"secrets":[{"name":"cf","about":"Токен","vars":{"T":"Токен"},"put":{"by":"x","at":1},"no":{"by":"x","at":2}}]}}`)
	}))
	defer srv.Close()
	t.Setenv("SB_DOOR", strings.Replace(srv.URL, "http://", "http://s-1.sig@", 1))
	if _, out, err := sbSecret(t, "", "list"); err != nil || strings.Contains(out, "не дан") {
		t.Errorf("секрет лежит, отказали только в замене: %v %s", err, out)
	}
}
