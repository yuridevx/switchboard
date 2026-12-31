package main

// Команда сейфа на поддельной службе: значение доходит до запущенной команды и не выходит ни в вывод, ни в строку «чем пользовались».
// Чьё: слово владельца 24 дек. 2026 — «секурно передаются»; значения в тесте случайные.
import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func secretStand(t *testing.T, secrets map[string]map[string]string, others ...map[string]string) (asked *[]map[string]any) {
	t.Helper()
	asked = &[]map[string]any{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var f map[string]any
		json.NewDecoder(r.Body).Decode(&f)
		*asked = append(*asked, f)
		reply := func(ok bool, v any, word, why string) {
			json.NewEncoder(w).Encode(map[string]any{"type": "reply", "id": f["id"], "ok": ok, "result": v, "error": word, "why": why})
		}
		if r.Header.Get("authorization") != "Bearer s-1.sig" {
			reply(false, nil, "forbidden", "чужой секрет сессии")
			return
		}
		switch f["type"] {
		case "secret.put":
			if sent, ok := f["values"].(map[string]any); ok {
				v := map[string]string{}
				for k, x := range sent {
					v[k] = x.(string)
				}
				secrets[f["name"].(string)] = v
			}
			reply(true, map[string]any{"name": f["name"]}, "", "")
		case "secret.value":
			out := []any{}
			for _, n := range f["names"].([]any) {
				v, ok := secrets[n.(string)]
				if !ok {
					reply(false, nil, "no_secret", "секрета "+n.(string)+" в сейфе проекта нет: попроси — secret_ask")
					return
				}
				out = append(out, map[string]any{"name": n, "values": v})
			}
			reply(true, map[string]any{"secrets": out}, "", "")
		case "secret.list":
			reply(true, map[string]any{"secrets": []any{map[string]any{"name": "cf", "about": "Свой", "vars": map[string]string{"CF_TOKEN": "Токен"}}}, "others": others}, "", "")
		default:
			reply(false, nil, "unknown_request", "")
		}
	}))
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	u.User = url.User("s-1.sig")
	t.Setenv("SB_DOOR", u.String())
	return asked
}

func random(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return "a/+" + base64.RawURLEncoding.EncodeToString(b)
}

func sbSecret(t *testing.T, in string, args ...string) (code int, out string, err error) {
	t.Helper()
	var o, e bytes.Buffer
	fleet, rest, err := takeName(args)
	if err != nil {
		t.Fatal(err)
	}
	code, err = secretCommand(fleet, rest, strings.NewReader(in), &o, &e)
	return code, o.String() + e.String(), err
}

func TestSecretRun(t *testing.T) {
	if runtime.GOOS == "windows" { // зовут из Git Bash
		t.Setenv("PATH", filepath.Join(os.Getenv("ProgramFiles"), "Git", "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
	}
	v, pw := random(30), random(12)
	secrets := map[string]map[string]string{"cf": {"CF_TOKEN": v}, "game": {"LOGIN": "yuri-21", "PASSWORD": pw}}
	asked := secretStand(t, secrets)

	// значение дошло до команды: её код — ответ на сравнение; --name после «--» — её, а не наш
	t.Setenv("WANT", v)
	if code, out, err := sbSecret(t, "", "run", "cf", "--", "sh", "-c", `test "$CF_TOKEN" = "$WANT" && test "$1" = --name && exit 7`, "sh", "--name", "night-2"); code != 7 || err != nil {
		t.Fatalf("код %d, %v, %s", code, err, out)
	}
	if runtime.GOOS != "windows" { // снятая команда — не успех
		if code, _, err := sbSecret(t, "", "run", "cf", "--", "kill -9 $$"); code == 0 || err == nil {
			t.Fatalf("снятая команда: код %d, %v", code, err)
		}
	}
	// вывод: само значение, base64, адресная запись, JSON и кусками с паузой
	os.Unsetenv("WANT")
	_, out, err := sbSecret(t, "", "run", "cf,game", "--", `echo "raw $CF_TOKEN"; printf %s "$CF_TOKEN" | base64 -w0; echo; printf '%s' "$CF_TOKEN" | cut -c1-15 | tr -d '\n'; sleep 0.05; printf '%s\n' "$CF_TOKEN" | cut -c16-; env | grep -E 'CF_TOKEN|PASSWORD'; echo "$LOGIN:$PASSWORD" >&2; printf %s "$LOGIN:$PASSWORD" | base64 -w0`)
	if err != nil {
		t.Fatal(err)
	}
	for _, leak := range []string{v, pw, base64.StdEncoding.EncodeToString([]byte(v)), url.QueryEscape(v), base64.StdEncoding.EncodeToString([]byte("yuri-21:" + pw))} {
		if strings.Contains(out, strings.TrimRight(leak, "=")) {
			t.Errorf("значение вышло в вывод (вид %d знаков)", len(leak))
		}
	}
	if n := strings.Count(out, sealed); n < 6 {
		t.Errorf("отметок %d: %s", n, out)
	}
	// строка «чем пользовались» — команда без аргументов
	if last := (*asked)[len(*asked)-1]; last["run"] != "echo" {
		t.Errorf("run: %v", last["run"])
	}
	// оболочка с аргументами после строки: подпись — о команде в строке, а не о последнем слове
	if _, _, err := sbSecret(t, "", "run", "cf", "--", "bash", "-c", "node measure.mjs || true", "x", "https://example.com/?k=1"); err != nil || (*asked)[len(*asked)-1]["run"] != "node measure.mjs" {
		t.Errorf("подпись: %v %v", (*asked)[len(*asked)-1]["run"], err)
	}
	// ведущие set, cd и export — не команда: подпись о том, что идёт после них
	if _, _, err := sbSecret(t, "", "run", "cf", "--", "bash", "-c", "set -o pipefail; cd . && export A=1\nnode measure.mjs 2>&1 | cat; true"); err != nil || (*asked)[len(*asked)-1]["run"] != "node measure.mjs" {
		t.Errorf("подпись после set и cd: %v %v", (*asked)[len(*asked)-1]["run"], err)
	}
	for _, line := range []string{`export P='ab;Secret12 x'; node measure.mjs; true`, `export P="a\";Secret12 x"; node measure.mjs; true`, "export P='line\nSecret12\n'; node measure.mjs; true"} { // кусок значения в кавычках подписью не станет
		if _, _, err := sbSecret(t, "", "run", "cf", "--", "bash", "-c", line); err != nil || (*asked)[len(*asked)-1]["run"] != "node" {
			t.Errorf("подпись «%s»: %v %v", line, (*asked)[len(*asked)-1]["run"], err)
		}
	}
	// чего нет — отказ со словом, что делать
	if _, _, err := sbSecret(t, "", "run", "нет", "--", "true"); err == nil || !strings.Contains(err.Error(), "secret_ask") {
		t.Errorf("отказ: %v", err)
	}
}

func TestSecretFile(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("оболочка sh")
	}
	dir := t.TempDir()
	t.Setenv("XDG_RUNTIME_DIR", dir)
	pem := "-----BEGIN KEY-----\n" + random(40) + "\n" + random(40) + "\n-----END KEY-----"
	secretStand(t, map[string]map[string]string{"pem": {"KEY_FILE": pem}})
	_, out, err := sbSecret(t, "", "run", "pem", "--file", "KEY_FILE", "--", `ls -l "$KEY_FILE" | cut -c1-10; tail -c1 "$KEY_FILE" | od -An -tx1 | tr -d " "; cat "$KEY_FILE"`)
	if err != nil || !strings.HasPrefix(out, "-rw-------\n0a\n") || strings.Contains(out, strings.Split(pem, "\n")[1]) || strings.Contains(out, strings.Split(pem, "\n")[2]) {
		t.Errorf("%v\n%s", err, out)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*")); len(left) > 0 {
		t.Errorf("файл остался: %v", left)
	}
}

func TestSecretPut(t *testing.T) {
	secrets, v := map[string]map[string]string{}, random(30)
	asked := secretStand(t, secrets)
	if _, out, err := sbSecret(t, v+"\n", "put", "cf", "--about", "проба", "--var", "CF_TOKEN"); err != nil || strings.Contains(out, v) || secrets["cf"]["CF_TOKEN"] != v {
		t.Fatalf("%v %s", err, out)
	}
	if _, _, err := sbSecret(t, "A="+v+"\nexport B=\"два\"\nC=лишнее\n", "put", "pair", "--var", "A", "--var", "B"); err != nil || secrets["pair"]["A"] != v || secrets["pair"]["B"] != "два" || len(secrets["pair"]) != 2 {
		t.Fatalf("%v %v", err, len(secrets["pair"]))
	}
	// значение в строке команды — отказ, и в отказе его нет
	if _, _, err := sbSecret(t, "", "put", "cf", v, "--var", "CF_TOKEN"); err == nil || strings.Contains(err.Error(), v) {
		t.Errorf("отказ: %v", err)
	}
	// чьё: решение code-chief 24 дек. 2026 — забытый --var молча терял новый ключ: теперь отказ, и до сейфа не доходит ничего, даже срок
	n := len(*asked)
	if _, _, err := sbSecret(t, random(30), "put", "cf", "--until", "2027-03-12", "--about", "новый"); err == nil || !strings.Contains(err.Error(), "ключ не сохранён: назови --var") {
		t.Errorf("отказ: %v", err)
	}
	// описание правит другая команда: ввода она не читает — у Antigravity он открыт и не кончается
	for _, args := range [][]string{{"edit", "cf"}, {"edit", "cf", "--var", "CF_TOKEN"}} {
		if _, _, err := sbSecret(t, "", args...); err == nil || !strings.Contains(err.Error(), "что править") {
			t.Errorf("%v: %v", args, err)
		}
	}
	if len(*asked) != n || secrets["cf"]["CF_TOKEN"] != v {
		t.Errorf("до сейфа дошло запросов: %d", len(*asked)-n)
	}
	open, _ := io.Pipe()
	var said bytes.Buffer
	if _, err := secretCommand("", []string{"edit", "cf", "--until", "2027-03-12"}, open, &said, io.Discard); err != nil || said.String() != "поправлено: cf\n" {
		t.Errorf("%v %s", err, said.String())
	}
	if last := (*asked)[n]; last["until"] != 1804809600000.0 || last["vars"] != nil || last["values"] != nil {
		t.Errorf("запрос правки: %v", last)
	}
}

func TestSecretOutside(t *testing.T) {
	t.Setenv("SB_DOOR", "")
	for _, a := range [][]string{{"list"}, {"put", "x", "--var", "X"}, {"rm", "x"}} {
		if _, _, err := sbSecret(t, "", a...); err == nil || !strings.Contains(err.Error(), "вне сессии") {
			t.Errorf("%v: %v", a, err)
		}
	}
}

// чьё: page/d-safe-share, «Договор»: «sb secret list печатает их ниже своих»
func TestSecretListOthers(t *testing.T) {
	secretStand(t, nil, map[string]string{"project": "infra", "name": "hetzner", "about": "Токен Hetzner"})
	if _, out, err := sbSecret(t, "", "list"); err != nil || out != "cf    Свой [CF_TOKEN]\n\nу других проектов — доступ просит secret_ask с same:\ninfra/hetzner  Токен Hetzner\n" {
		t.Errorf("%q %v", out, err)
	}
	secretStand(t, nil)
	if _, out, err := sbSecret(t, "", "list"); err != nil || out != "cf    Свой [CF_TOKEN]\n" {
		t.Errorf("%q %v", out, err)
	}
}
