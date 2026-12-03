package main

// Стенд Keeper: настоящие keeper и держатели на временной папке, поддельный флот (POST /call, вебсокет /m/<флот>/<машина>, ссылки на файлы
// сборки). Host, посредник, держатель, npm и новый файл keeper — этот же тестовый файл в другой роли. Формы договора — план, запись о
// процессе, кадры держателя — стенд берёт из порождённого пакета wire; кадры собирает и разбирает код, сверенный с эталонными байтами договора.
import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	neturl "net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

const testKey = "home:k8f3a2:0123456789abcdef0123"

// sessID — постоянный номер сессии: под ним держатель сессии пишет запись о процессе.
const sessID = "s-6f1c2a9e-0b7d-4c3a-9e2f-5d8a1b4c7e90"

func TestMain(m *testing.M) {
	if os.Getenv("KEEPER_TEST_CHILD") == "1" && len(os.Args) > 1 {
		switch a := os.Args[1]; {
		case a == "hold":
			if d, err := time.ParseDuration(os.Getenv("KEEPER_TEST_OWNER_WAIT")); err == nil {
				setOwnerWait(d)
			}
			holderProbes()
			main()
			return
		case a == "run":
			// Keeper отдельным процессом: папка флота — SB_HOME, пределы — как в работе
			main()
			return
		case a == "version":
			fmt.Println(os.Getenv("KEEPER_TEST_VERSION"))
			return
		case a == "check":
			// новый файл keeper: папку флота прочёл, сборку называет стенд
			fmt.Printf("{\"ok\":true,\"build\":%s}\n", os.Getenv("KEEPER_TEST_VERSION"))
			return
		case a == "app":
			fakeApp()
			return
		case a == "kid":
			depth, _ := strconv.Atoi(os.Args[2])
			fakeKid(depth, os.Args[3] == "true")
			return
		case strings.HasSuffix(a, "main.ts"):
			fakeHost(a)
			return
		case strings.HasSuffix(a, "npm-cli.js"):
			// под именем npm: свои аргументы — в файл рабочей папки
			os.WriteFile("npm-ran", []byte(strings.Join(os.Args[2:], " ")), 0o644)
			return
		}
	}
	os.Setenv("KEEPER_TEST_CHILD", "1")
	os.Unsetenv("SB_HOME")
	os.Exit(m.Run())
}

// fakeApp — процесс под держателем: строка о старте, эхо каждой строки ввода, ввод закрыт — «bye» и выход 0. Что он сделал, говорит стенду по
// адресу KEEPER_TEST_SAID. Режимы — KEEPER_TEST_APP, через запятую:
//
//	kin   — запускает потомка, тот — внука; оба в его группе ОС и живут, пока их не снимут; каждый говорит стенду «child <pid>»;
//	child — то же, но потомок и внук уходят каждый в свою сессию ОС (ownSession);
//	flood — после строки о старте пишет KEEPER_TEST_FLOOD байт вывода (по умолчанию 8 МиБ) строками с номерами подряд и говорит «flooded»:
//	        запись вернулась, значит, вывод принят трубой и держателем;
//	deaf  — после закрытия ввода не выходит: снимает его только «убей»;
//	mute  — ввод не читает вовсе и сам не выходит: снимает его только «убей»;
//	tail  — после закрытия ввода пишет хвост без перевода строки и выходит;
//	quit  — выходит сам сразу после строки о старте, ввода не ждёт;
//	cat   — без строки о старте: ввод уходит в вывод байт в байт, ввод закрыт — выход 0.
func fakeApp() {
	said := os.Getenv("KEEPER_TEST_SAID")
	mode := map[string]bool{}
	for _, m := range strings.Split(os.Getenv("KEEPER_TEST_APP"), ",") {
		mode[m] = true
	}
	if mode["cat"] {
		io.Copy(os.Stdout, os.Stdin)
		return
	}
	fmt.Printf("app start pid %d\n", os.Getpid())
	if mode["quit"] {
		return
	}
	if mode["kin"] || mode["child"] {
		spawnKid(2, mode["child"])
	}
	if mode["flood"] {
		n, err := strconv.Atoi(os.Getenv("KEEPER_TEST_FLOOD"))
		if err != nil {
			n = 8 << 20
		}
		out := bufio.NewWriterSize(os.Stdout, 1<<16)
		for i := 0; i*floodLine < n; i++ {
			fmt.Fprintf(out, "flood %08d %s\n", i, strings.Repeat("x", floodLine-16))
		}
		out.Flush()
		say(said, "flooded")
	}
	if mode["mute"] {
		say(said, "mute")
		select {}
	}
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(nil, 64<<20)
	for in.Scan() {
		fmt.Println("echo " + in.Text())
	}
	if mode["deaf"] {
		say(said, "deaf")
		select {}
	}
	if mode["tail"] {
		fmt.Print("bye")
		return
	}
	fmt.Println("bye")
}

// holderProbes — точки держателя этого процесса, названные в KEEPER_TEST_PROBE через запятую: держатель говорит стенду «<точка> <номер>» и
// стоит, пока стенд не ответит (рычаг fleet.gate).
func holderProbes() {
	points := map[string]bool{}
	for _, p := range strings.Split(os.Getenv("KEEPER_TEST_PROBE"), ",") {
		points[p] = true
	}
	said := os.Getenv("KEEPER_TEST_SAID")
	hold.Probe = func(point string, seq int64) {
		if points[point] {
			say(said, fmt.Sprintf("%s %d", point, seq))
		}
	}
}

// floodLine — длина строки потока вывода fakeApp вместе с переводом строки.
const floodLine = 64

// spawnKid — потомок fakeApp: без ввода и вывода родителя — трубы держателя он не держит; own — в своей сессии ОС.
func spawnKid(depth int, own bool) {
	cmd := exec.Command(self(), "kid", strconv.Itoa(depth), strconv.FormatBool(own))
	if own {
		ownSession(cmd)
	}
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, "потомок: "+err.Error())
		os.Exit(1)
	}
}

// fakeKid — потомок fakeApp: говорит стенду «child <pid>», запускает следующего и живёт, пока его не снимут.
func fakeKid(depth int, own bool) {
	say(os.Getenv("KEEPER_TEST_SAID"), fmt.Sprintf("child %d", os.Getpid()))
	if depth > 1 {
		spawnKid(depth-1, own)
	}
	select {}
}

// fakeHost — Host сборки: поведение — в тексте его main.ts. ok — говорит «готов» строкой договора и живёт до закрытия ввода; crash —
// падает сразу, «готов» не сказав; crashonce — так падает один раз; fall — говорит «готов», говорит стенду «fall <номер запуска>» и, получив
// ответ, падает (рычаг fleet.gate держит ответ); mute — жив, «готов» не говорит; late — говорит стенду «late» и «готов» — только получив
// ответ; session — как ok, запускает держателя сессии; deaf — конец ввода не слушает; heir — как deaf, и его потомок в своей сессии ОС
// держит его вывод: Host убит, а труба вывода открыта — держатель не отдаёт выход, пока её дочитывает; more — как ok, но говорит стенду
// «more» и, получив ответ, пишет вторую строку вывода. Что сделал, говорит стенду по адресу флота: env — окружение записано, session —
// держатель сессии запущен, child <pid> — потомок роли heir.
// «proxy <порт> [адрес стенда]» — поддельный посредник (fakeProxy): порт и адрес для своих слов ему даёт стенд текстом роли, мимо Keeper.
// С аргументом --check — проверка сборки до запуска: строка JSON и код; badcheck — не годна, mutecheck — не отвечает; на диск не пишет.
func fakeHost(mainTs string) {
	b, _ := os.ReadFile(mainTs)
	mode := strings.TrimSpace(string(b))
	said := os.Getenv("SB_BASE") + "/said"
	if len(os.Args) > 2 && os.Args[2] == "--check" {
		switch mode {
		case "badcheck":
			fmt.Println(`{"ok":false,"why":"набор модулей не годен"}`)
			os.Exit(1)
		case "mutecheck":
			say(said, "check")
			select {}
		}
		fmt.Println(`{"ok":true}`)
		return
	}
	if f := strings.Fields(mode); len(f) >= 2 && f[0] == "proxy" {
		if len(f) > 2 {
			said = f[2]
		}
		fakeProxy(f[1], said)
		return
	}
	data := os.Getenv("SB_DATA")
	env := map[string]string{}
	for _, n := range []string{"SB_HOME", "SB_FLEET", "SB_MACHINE", "SB_BASE", "SB_BUILD", "SB_DATA", "SB_HOLDER", "SB_BOOT"} {
		env[n] = os.Getenv(n)
	}
	wd, _ := os.Getwd()
	env["cwd"], env["main"] = wd, mainTs
	eb, _ := json.Marshal(env)
	os.WriteFile(filepath.Join(data, "env.json"), eb, 0o644)
	say(said, "env")
	// первая строка вывода: «готов» договора, а у ролей, которые его не говорят или говорят позже, — строка о старте
	ready := func() {
		fmt.Printf("{\"type\":\"ready\",\"part\":\"host\",\"build\":%s,\"pid\":%d}\n", os.Getenv("SB_BUILD"), os.Getpid())
	}
	start := func() { fmt.Printf("host %s start pid %d\n", os.Getenv("SB_BUILD"), os.Getpid()) }
	crashed := filepath.Join(data, "crashed")
	switch {
	case mode == "crash", mode == "crashonce" && !fileExists(crashed), mode == "mute", mode == "late":
		start()
	default:
		ready()
	}
	switch mode {
	case "crash":
		fmt.Fprintln(os.Stderr, "упал нарочно")
		os.Exit(1)
	case "crashonce":
		if !fileExists(crashed) {
			os.WriteFile(crashed, nil, 0o644)
			os.Exit(1)
		}
	case "fall":
		runs := filepath.Join(data, "runs")
		was, _ := os.ReadFile(runs)
		os.WriteFile(runs, append(was, 'x'), 0o644)
		say(said, fmt.Sprintf("fall %d", len(was)+1))
		os.Exit(1)
	case "late":
		say(said, "late")
		ready()
	case "session":
		if !fileExists(filepath.Join(os.Getenv("SB_HOME"), "procs", sessID+".json")) {
			me, _ := os.Executable()
			if _, err := spawnHolder([]string{"--id", sessID, "--owner", "host", "--", me, "app"}, os.Environ(), time.Hour); err != nil {
				fmt.Fprintln(os.Stderr, "держатель сессии: "+err.Error())
				os.Exit(1)
			}
			say(said, "session")
		}
	case "more":
		say(said, "more")
		fmt.Println("host more")
	case "heir":
		kid := exec.Command(self(), "kid", "1", "true")
		kid.Stdout = os.Stdout
		kid.Env = append(os.Environ(), "KEEPER_TEST_SAID="+said)
		ownSession(kid)
		if err := kid.Start(); err != nil {
			fmt.Fprintln(os.Stderr, "потомок: "+err.Error())
			os.Exit(1)
		}
		fallthrough
	case "deaf":
		// ждёт вечно своей трубы: ввод не слушает, сам не выходит — снимает держатель
		r, w, _ := os.Pipe()
		defer w.Close()
		r.Read(make([]byte, 1))
		return
	}
	io.Copy(io.Discard, os.Stdin)
}

// fakeProxy — поддельный посредник, вторая часть машины: держит названный порт, говорит стенду «proxy <pid>» и, получив ответ (рычаг
// fleet.gate держит его: порт уже взят, «готов» ещё не сказан), — «готов» строкой договора с частью proxy; соединению отвечает строкой «proxy <pid>» и дальше — эхом каждой его строки: открытый вызов жив, пока жив посредник. Ввод
// закрыт — выход 0. Порт занят — «готов» не сказан, причина — последней строкой stderr, выход 1. В папку данных не пишет.
func fakeProxy(port, said string) {
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		fmt.Fprintf(os.Stderr, "посредник: порт %s занят: %v\n", port, err)
		os.Exit(1)
	}
	build, _ := strconv.ParseInt(os.Getenv("SB_BUILD"), 10, 64)
	ready, _ := json.Marshal(wire.WireReady{Type: wire.WireReadyType, Part: wire.WireMachinePartProxy, Build: build, Pid: int64(os.Getpid())})
	say(said, fmt.Sprintf("proxy %d", os.Getpid()))
	fmt.Println(string(ready))
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				fmt.Fprintf(c, "proxy %d\n", os.Getpid())
				in := bufio.NewScanner(c)
				for in.Scan() {
					fmt.Fprintln(c, "echo "+in.Text())
				}
			}()
		}
	}()
	io.Copy(io.Discard, os.Stdin)
}

// proxyRole — текст роли поддельного посредника на этом порту: свои слова он говорит этому стенду.
func (f *fleet) proxyRole(port int) string { return fmt.Sprintf("proxy %d %s/said", port, f.srv.URL) }

// say — слово процесса стенду: что сделано; стенда нет — молча.
func say(url, what string) {
	if url == "" {
		return
	}
	if r, err := http.Get(url + "?what=" + neturl.QueryEscape(what)); err == nil {
		r.Body.Close()
	}
}

/* ===== Звонок стенда ===== */

// bell — звонок стенда: каждое событие — запрос или соединение флоту, ping, строка журнала Keeper, слово процесса — будит ожидания.
type bell struct {
	mu sync.Mutex
	ch chan struct{}
}

func newBell() *bell { return &bell{ch: make(chan struct{})} }

func (b *bell) ring() {
	b.mu.Lock()
	close(b.ch)
	b.ch = make(chan struct{})
	b.mu.Unlock()
}

// until — ждать, пока cond не станет верным: проверка — после каждого события; предел — срок теста.
func (b *bell) until(t *testing.T, what string, cond func() bool) {
	t.Helper()
	limit := testLimit(t)
	for {
		b.mu.Lock()
		ch := b.ch
		b.mu.Unlock()
		if cond() {
			return
		}
		select {
		case <-ch:
		case <-limit:
			t.Fatalf("не дождался: %s", what)
		}
	}
}

// testDeadline — срок теста (go test -timeout) с запасом на сообщение о сбое; срока нет — ноль.
func testDeadline(t *testing.T) time.Time {
	d, ok := t.Deadline()
	if !ok {
		return time.Time{}
	}
	return d.Add(-5 * time.Second)
}

// testLimit — срок теста каналом; срока нет — nil, ожидание без предела.
func testLimit(t *testing.T) <-chan time.Time {
	d := testDeadline(t)
	if d.IsZero() {
		return nil
	}
	return time.After(time.Until(d))
}

// waitChan — дождаться закрытия канала за срок теста.
func waitChan(t *testing.T, what string, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-testLimit(t):
		t.Fatalf("не дождался: %s", what)
	}
}

/* ===== Поддельный флот ===== */

type fleet struct {
	t     *testing.T
	srv   *httptest.Server
	b     *bell
	mu    sync.Mutex
	plan  any // ответ builds.plan; nil — null
	files map[string][]byte
	// что видел флот
	asks    []map[string]any
	links   []map[string]any // запросы builds.link
	auth    []string
	ledger  []map[string]any
	hellos  []map[string]any
	conns   []*linkView // соединения по порядку hello
	said    []string    // слова процессов стенда
	gets    []string    // имена файлов сборки, за которыми приходили, по порядку
	conn    *websocket.Conn
	replies chan map[string]any
	// как отвечает
	closeWith  string // закрыть новое соединение этим словом
	pongs      int    // сколько ping подтвердить pong; дальше вместо pong — кадр: соединение есть, но сеть его не подтверждает. -1 — все
	planRefuse string
	planHold   chan struct{}            // придержать ответ на следующий вопрос о плане, пока канал не закрыт
	fileCode   map[string]int           // на путь этого файла сборки — код ответа вместо файла
	fileHold   map[string]chan struct{} // придержать файл сборки, пока канал не закрыт
	redeem     func(f map[string]any) map[string]any
	gates      map[string]chan struct{} // слово процесса с этим началом придержано: процесс стоит, пока канал не закрыт
}

// gate — рычаг «процесс стоит в точке»: кто скажет стенду слово с этим началом, ждёт ответа, пока тест не отпустит.
func (f *fleet) gate(prefix string) (release func()) {
	ch := make(chan struct{})
	f.locked(func() { f.gates[prefix] = ch })
	var once sync.Once
	release = func() { once.Do(func() { f.locked(func() { delete(f.gates, prefix) }); close(ch) }) }
	f.t.Cleanup(release)
	return release
}

// saidWith — есть слово процесса с этим началом.
func (f *fleet) saidWith(prefix string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, w := range f.said {
		if strings.HasPrefix(w, prefix) {
			return true
		}
	}
	return false
}

// linkView — одно соединение глазами флота: ping по нему и кончилось ли его чтение.
type linkView struct {
	pings int
	over  bool
}

func newFleet(t *testing.T) *fleet {
	f := &fleet{t: t, b: newBell(), files: map[string][]byte{}, fileCode: map[string]int{}, fileHold: map[string]chan struct{}{}, gates: map[string]chan struct{}{}, replies: make(chan map[string]any, 16), pongs: -1}
	mux := http.NewServeMux()
	mux.HandleFunc("/call", f.call)
	mux.HandleFunc("/m/", f.socket)
	mux.HandleFunc("/said", func(w http.ResponseWriter, r *http.Request) {
		what := r.URL.Query().Get("what")
		var hold chan struct{}
		f.locked(func() {
			f.said = append(f.said, what)
			for prefix, ch := range f.gates {
				if strings.HasPrefix(what, prefix) {
					hold = ch
				}
			}
		})
		f.b.ring()
		if hold != nil {
			select {
			case <-hold:
			case <-r.Context().Done():
			}
		}
	})
	mux.HandleFunc("/files/", func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/files/")
		f.mu.Lock()
		b, ok := f.files[name]
		code, hold := f.fileCode[name], f.fileHold[name]
		f.gets = append(f.gets, name)
		f.mu.Unlock()
		f.b.ring()
		if hold != nil {
			select {
			case <-hold:
			case <-r.Context().Done(): // спросивший ушёл: отдавать некому
				return
			}
		}
		if code != 0 {
			http.Error(w, "AccessDenied", code)
			return
		}
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Write(b)
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fleet) call(w http.ResponseWriter, r *http.Request) {
	var in map[string]any
	json.NewDecoder(r.Body).Decode(&in)
	var hold chan struct{}
	f.mu.Lock()
	f.auth = append(f.auth, r.Header.Get("authorization"))
	out := map[string]any{"type": "reply", "id": in["id"], "ok": true, "trace": in["trace"]}
	switch in["type"] {
	case "builds.plan":
		f.asks = append(f.asks, in)
		hold, f.planHold = f.planHold, nil
		if f.planRefuse != "" {
			out["ok"], out["error"] = false, f.planRefuse
		} else {
			out["result"] = f.plan
		}
	case "builds.link":
		// ссылка на файл новых полей плана — по sha256, в момент скачивания
		f.links = append(f.links, in)
		out["ok"], out["error"] = false, wire.WireWordNotFound
		for name, b := range f.files {
			if sha(b) == in["sha256"] {
				out["ok"], out["result"] = true, map[string]any{"url": f.srv.URL + "/files/" + name}
				delete(out, "error")
			}
		}
	case "ledger.add":
		f.ledger = append(f.ledger, in)
		out["result"] = map[string]any{}
	case "redeem":
		if f.redeem != nil {
			for k, v := range f.redeem(in) {
				out[k] = v
			}
		}
	default:
		out["ok"], out["error"] = false, "unknown_request"
	}
	f.mu.Unlock()
	f.b.ring()
	if hold != nil {
		select {
		case <-hold:
		case <-r.Context().Done(): // спросивший ушёл: отвечать некому
			return
		}
	}
	json.NewEncoder(w).Encode(out)
}

// holdPlan — рычаг «два плана наоборот»: ответ на следующий вопрос о плане придержан, в нём — план флота на момент вопроса. Возврат
// отпускает ответ: тест зовёт его после ответа на более поздний вопрос — старый план приходит Keeper позже нового.
func (f *fleet) holdPlan() (release func()) {
	ch := make(chan struct{})
	f.locked(func() { f.planHold = ch })
	var once sync.Once
	release = func() { once.Do(func() { close(ch) }) }
	f.t.Cleanup(release)
	return release
}

// holdFile — рычаг «план исполняется»: файл сборки придержан — Keeper стоит на его скачивании, пока тест не отпустит.
func (f *fleet) holdFile(name string) (release func()) {
	ch := make(chan struct{})
	f.locked(func() { f.fileHold[name] = ch })
	var once sync.Once
	release = func() { once.Do(func() { close(ch) }) }
	f.t.Cleanup(release)
	return release
}

// got — сколько раз приходили за файлом сборки.
func (f *fleet) got(name string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, g := range f.gets {
		if g == name {
			n++
		}
	}
	return n
}

func (f *fleet) socket(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	_, b, err := c.Read(r.Context())
	if err != nil {
		return
	}
	var hello map[string]any
	json.Unmarshal(b, &hello)
	hello["path"] = r.URL.Path
	view := &linkView{}
	f.mu.Lock()
	f.hellos = append(f.hellos, hello)
	f.conns = append(f.conns, view)
	word := f.closeWith
	if word == "" {
		f.conn = c
	}
	f.mu.Unlock()
	f.b.ring()
	// чтение кончилось — соединения у флота больше нет: кадр в закрытое соединение пропал бы молча
	defer func() {
		f.locked(func() {
			view.over = true
			if f.conn == c {
				f.conn = nil
			}
		})
		f.b.ring()
	}()
	if word != "" {
		c.Close(websocket.StatusPolicyViolation, word)
		return
	}
	for {
		_, b, err := c.Read(context.Background())
		if err != nil {
			return
		}
		if string(b) == "ping" {
			// как автоответ relay: "ping" → "pong"; флот, который pong больше не шлёт, шлёт кадр — живость доказывает только pong
			f.mu.Lock()
			view.pings++
			answer := f.pongs != 0
			if f.pongs > 0 {
				f.pongs--
			}
			f.mu.Unlock()
			if answer {
				c.Write(context.Background(), websocket.MessageText, []byte("pong"))
			} else {
				c.Write(context.Background(), websocket.MessageText, []byte(`{"type":"noop"}`))
			}
			f.b.ring()
			continue
		}
		var m map[string]any
		if json.Unmarshal(b, &m) == nil && m["type"] == "reply" {
			f.replies <- m
		}
	}
}

func (f *fleet) locked(fn func()) { f.mu.Lock(); fn(); f.mu.Unlock() }

func (f *fleet) hellosN() int { f.mu.Lock(); defer f.mu.Unlock(); return len(f.hellos) }
func (f *fleet) asksN() int   { f.mu.Lock(); defer f.mu.Unlock(); return len(f.asks) }
func (f *fleet) online() bool { f.mu.Lock(); defer f.mu.Unlock(); return f.conn != nil }

func (f *fleet) saidHas(what string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, w := range f.said {
		if w == what {
			return true
		}
	}
	return false
}
func (f *fleet) ledgerHas(what string, sub string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, e := range f.ledger {
		if e["what"] == what && strings.Contains(fmt.Sprint(e["text"]), sub) {
			return true
		}
	}
	return false
}

// kids — номера процессов потомков fakeApp, назвавших себя стенду.
func (f *fleet) kids() []int {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []int
	for _, w := range f.said {
		if pid, err := strconv.Atoi(strings.TrimPrefix(w, "child ")); err == nil && strings.HasPrefix(w, "child ") {
			out = append(out, pid)
		}
	}
	return out
}

// pidNum — номер процесса: int у ОС, int64 в формах договора.
type pidNum interface{ int | int64 }

// alive — процесс с этим номером жив.
func alive[P pidNum](pid P) bool { return pidAlive(int(pid)) }

// waitGone — дождаться выхода процесса.
func waitGone[P pidNum](pid P) { pidGone(int(pid)) }

// gone — процесс вышел за срок теста.
func gone[P pidNum](t *testing.T, what string, pid P) {
	t.Helper()
	done := make(chan struct{})
	go func() { waitGone(pid); close(done) }()
	waitChan(t, what+" вышел", done)
}

// push — кадр keeper'у по живому соединению: его нет — ждёт приветствия; предел — срок теста.
func (f *fleet) push(m map[string]any) {
	f.t.Helper()
	b, _ := json.Marshal(m)
	f.b.until(f.t, "keeper на связи", f.online)
	f.mu.Lock()
	c := f.conn
	f.mu.Unlock()
	if err := c.Write(context.Background(), websocket.MessageText, b); err != nil {
		f.t.Fatalf("кадр %v не ушёл: %v", m["type"], err)
	}
}

// ask — запрос keeper'у и его ответ за срок теста.
func (f *fleet) ask(m map[string]any) map[string]any {
	f.push(m)
	select {
	case r := <-f.replies:
		return r
	case <-testLimit(f.t):
		f.t.Fatal("keeper не ответил на " + fmt.Sprint(m["type"]))
		return nil
	}
}

func sha(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }

func tgz(files map[string]string) []byte {
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(zw)
	for name, text := range files {
		tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(text)), Typeflag: tar.TypeReg})
		tw.Write([]byte(text))
	}
	tw.Close()
	zw.Close()
	return buf.Bytes()
}

// hostPlan — план со сборкой Host по договору: поведение Host — mode; extra — ещё файлы архива. Файл Keeper в плане — тот, что уже стоит;
// rev — номер сборки. with — новые поля договора: части и программы (withPart, withProgram). Возврат — тот же план разобранным JSON:
// тест правит его как ответ флота.
func (f *fleet) hostPlan(build int, mode string, extra map[string]string, with ...func(*wire.WirePlan)) map[string]any {
	files := map[string]string{"src/main.ts": mode + "\n"}
	for n, t := range extra {
		files[n] = t
	}
	b := tgz(files)
	name := fmt.Sprintf("host-%d.tgz", build)
	p := wire.WirePlan{Build: int64(build), Rev: int64(build),
		Host:   wire.WirePlanFile{Url: f.srv.URL + "/files/" + name, Sha256: sha(b)},
		Keeper: wire.WirePlanFile{Url: f.srv.URL + "/files/keeper", Sha256: selfSha()}}
	f.locked(func() { f.files[name] = b })
	for _, w := range with {
		w(&p)
	}
	var m map[string]any
	pb, _ := json.Marshal(p)
	json.Unmarshal(pb, &m)
	return m
}

// withPart — часть плана по договору: архив сборки части с src/main.ts роли mode лежит у флота под именем файла части — у каждой сборки
// части свой архив и свой отпечаток; needs — программы, которые ей нужны.
func (f *fleet) withPart(name wire.WireMachinePart, build int, mode string, needs ...wire.WirePlanPartNeedsItem) func(*wire.WirePlan) {
	b := tgz(map[string]string{"src/main.ts": mode + "\n", "part.txt": fmt.Sprintf("%s %d\n", name, build)})
	file := fmt.Sprintf("part-%s-%d.tgz", name, build)
	f.locked(func() { f.files[file] = b })
	if needs == nil {
		needs = []wire.WirePlanPartNeedsItem{}
	}
	return func(p *wire.WirePlan) {
		p.Parts = append(p.Parts, wire.WirePlanPart{Name: name, Print: sha(b)[:12], Build: int64(build), File: file, Sha256: sha(b), Size: int64(len(b)), Needs: needs})
	}
}

// withProgram — программа плана по договору: архив с одним файлом <имя>[.exe] (text — его содержимое) лежит у флота под именем файла программы.
func (f *fleet) withProgram(name wire.WireProgramName, version, text string) func(*wire.WirePlan) {
	b := tgz(map[string]string{exe(name): text})
	file := fmt.Sprintf("%s-%s.tgz", name, version)
	f.locked(func() { f.files[file] = b })
	return func(p *wire.WirePlan) {
		p.Programs = append(p.Programs, wire.WirePlanProgram{Name: name, Version: version, File: file, Sha256: sha(b), Size: int64(len(b))})
	}
}

func (f *fleet) setPlan(p any) { f.locked(func() { f.plan = p }) }

/* ===== Машина ===== */

type stand struct {
	t     *testing.T
	home  string
	f     *fleet
	mu    sync.Mutex
	lines []map[string]any // строки журнала Keeper стенда в порядке записи — из tap; строки держателей — только в файле
}

func self() string { p, _ := os.Executable(); return p }

// selfSha — sha256 файла, которым работает Keeper стенда: файл Keeper в плане тот же — подмены нет.
func selfSha() string { s, _ := fileSha(self()); return s }

// newStand — папка флота на машине win: пропуск, keeper.json с адресом поддельного флота; Node — тестовый файл.
func newStand(t *testing.T) *stand {
	s := &stand{t: t, home: t.TempDir(), f: newFleet(t)}
	os.WriteFile(filepath.Join(s.home, "machine.key"), []byte(testKey+"\n"), 0o600)
	s.conf(s.f.srv.URL)
	t.Cleanup(func() { killHolders(s.home) })
	return s
}

func (s *stand) conf(base string) {
	b, _ := json.Marshal(map[string]any{"base": base, "machine": "win", "node": self()})
	os.WriteFile(filepath.Join(s.home, "keeper.json"), b, 0o600)
}

// fast — пределы стенда. Срок, который проверяется (ping, «закрой ввод»), тест задаёт сам; пределы сбоев — дольше срока теста и на медленной
// машине не срабатывают; паузы переподключения короткие — тест ждёт переподключения.
var fast = tuning{stop: time.Hour, planWait: time.Hour, ping: time.Hour, pauseFirst: 30 * time.Millisecond,
	pauseMax: 200 * time.Millisecond, download: time.Hour, holderWait: time.Hour, ready: time.Hour, check: time.Hour}

func (s *stand) start() keeperHandle { return s.startWith(fast) }

func (s *stand) startWith(tn tuning) keeperHandle {
	tn.tap = s.tap
	// соединение прежнего Keeper флот дочитал: кадры теста пойдут новому, а не в закрытое
	s.until("флот дочитал прежнее соединение", func() bool { return !s.f.online() })
	k, err := bootKeeper(s.home, tn)
	if err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(func() {
		select {
		case <-k.Done():
		default:
			k.Stop()
		}
	})
	return k
}

// ranKeeper — Keeper отдельным процессом: его можно снять и остановить так, как это делает ОС.
type ranKeeper struct {
	cmd    *exec.Cmd
	exited chan struct{} // закрыт: процесс вышел, код — в cmd.ProcessState
}

// run — Keeper отдельным процессом на папке стенда: команда run этого тестового файла. Возврат — когда он на связи с флотом и Host
// работает: запись procs/host.json держатель пишет раньше, чем Keeper называет Host работающим.
func (s *stand) run() *ranKeeper {
	s.t.Helper()
	s.until("флот дочитал прежнее соединение", func() bool { return !s.f.online() })
	hellos := s.f.hellosN()
	cmd := exec.Command(self(), "run")
	cmd.Env = append(os.Environ(), "SB_HOME="+s.home)
	if err := cmd.Start(); err != nil {
		s.t.Fatal(err)
	}
	r := &ranKeeper{cmd: cmd, exited: make(chan struct{})}
	go func() { cmd.Wait(); close(r.exited) }()
	s.t.Cleanup(func() { cmd.Process.Kill(); <-r.exited })
	s.until("Keeper на связи, Host запущен", func() bool { return s.f.hellosN() > hellos && s.f.saidHas("env") })
	// Host сказал своё слово раньше, чем Keeper подключился к его держателю: готовность — ответ Keeper о состоянии
	for {
		res, _ := s.f.ask(map[string]any{"type": "keeper.state", "id": "ready"})["result"].(map[string]any)
		if h, _ := res["host"].(map[string]any); h["state"] == "running" {
			return r
		}
	}
}

// stranger — чужой процесс на порту прежнего держателя: слушает TCP, постучавшему не отвечает и закрывает соединение.
type stranger struct {
	ln   net.Listener
	port int64
}

// alive — чужой слушатель принимает соединения.
func (x *stranger) alive() bool {
	c, err := net.Dial("tcp", x.ln.Addr().String())
	if err != nil {
		return false
	}
	c.Close()
	return true
}

// reboot — рычаг «перезагрузка машины»: Keeper снят без остановки, держатели и их процессы — без прощания; записи procs/ остаются
// такими, какими их оставила прежняя загрузка: метка загрузки в каждой — прежняя (prevBoot). На порту записи Host слушает чужой процесс.
func (s *stand) reboot(k *ranKeeper) *stranger {
	s.t.Helper()
	k.cmd.Process.Kill()
	waitChan(s.t, "Keeper снят", k.exited)
	killHolders(s.home)
	h, ok := heldOf(s.home, "host")
	if !ok {
		s.t.Fatal("перезагрузка: запись procs/host.json не осталась")
	}
	names, _ := filepath.Glob(filepath.Join(s.home, "procs", "*.json"))
	for _, name := range names {
		var rec map[string]any
		b, _ := os.ReadFile(name)
		if json.Unmarshal(b, &rec) != nil {
			s.t.Fatalf("перезагрузка: запись %s не разобрана", name)
		}
		rec["boot"] = prevBoot
		b, _ = json.Marshal(rec)
		os.WriteFile(name, b, 0o600)
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", h.Port))
	if err != nil {
		s.t.Fatalf("перезагрузка: порт записи Host не занять: %v", err)
	}
	s.t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	return &stranger{ln: ln, port: h.Port}
}

// prevBoot — метка прежней загрузки ОС в записях после рычага reboot: нынешней она не равна.
const prevBoot = "prev-boot"

// heldFile — запись о процессе procs/<id>.json глазами стенда: структура договора.
type heldFile = wire.WireProcRecord

func heldFiles(home string) []heldFile {
	var out []heldFile
	names, _ := filepath.Glob(filepath.Join(home, "procs", "*.json"))
	for _, n := range names {
		var h heldFile
		if b, err := os.ReadFile(n); err == nil && json.Unmarshal(b, &h) == nil {
			out = append(out, h)
		}
	}
	return out
}

func heldOf(home, id string) (heldFile, bool) {
	for _, h := range heldFiles(home) {
		if h.Id == id {
			return h, true
		}
	}
	return heldFile{}, false
}

// killHolders — убрать за стендом: держатели и их процессы; возврат — когда вышли: ОС отпускает файлы папки.
func killHolders(home string) {
	for _, h := range heldFiles(home) {
		for _, pid := range []int64{h.Pid, h.Holder} {
			if p, err := os.FindProcess(int(pid)); err == nil {
				p.Kill()
			}
			waitGone(pid)
		}
	}
}

// tap — строки журнала Keeper стенда: в память и звонок.
func (s *stand) tap(b []byte) {
	s.mu.Lock()
	for _, l := range bytes.Split(b, []byte("\n")) {
		var m map[string]any
		if json.Unmarshal(l, &m) == nil && m != nil {
			s.lines = append(s.lines, m)
		}
	}
	s.mu.Unlock()
	s.f.b.ring()
}

// n — строк журнала Keeper с этим msg и полями kv (имя, значение).
func (s *stand) n(msg string, kv ...any) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := 0
next:
	for _, l := range s.lines {
		if l["msg"] != msg {
			continue
		}
		for i := 0; i+1 < len(kv); i += 2 {
			if fmt.Sprint(l[kv[i].(string)]) != fmt.Sprint(kv[i+1]) {
				continue next
			}
		}
		c++
	}
	return c
}

// line — есть строка журнала Keeper с этим msg, в которой есть sub.
func (s *stand) line(msg, sub string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, l := range s.lines {
		if l["msg"] == msg && strings.Contains(fmt.Sprint(l), sub) {
			return true
		}
	}
	return false
}

// until — ждать события стенда: строки журнала Keeper, запроса или соединения флоту, слова процесса.
func (s *stand) until(what string, cond func() bool) {
	s.t.Helper()
	s.f.b.until(s.t, what, cond)
}

// planned — кадр plan.changed и строка plan этого вопроса (по trace): актор взял план — всё, что он брал до него, исполнено, а план, который
// ждал, заменён этим. Барьер актора: зовётся, когда других вопросов о плане в пути нет; план флота — тот, что уже исполнен. Keeper вышел —
// барьера не будет: ожидание кончается строкой keeper_exit.
func (s *stand) planned() {
	s.t.Helper()
	n, exits := s.f.asksN(), s.n("keeper_exit")
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("вопрос о плане", func() bool { return s.f.asksN() > n })
	s.f.mu.Lock()
	trace := s.f.asks[n]["trace"]
	s.f.mu.Unlock()
	s.until(fmt.Sprintf("план вопроса %v взят", trace), func() bool { return s.n("plan", "trace", trace) > 0 || s.n("keeper_exit") > exits })
}

type stateView struct {
	Build int
	OS    string
	Host  struct {
		Build int
		State string
		Why   string
		Since int64
		Pid   int64
	}
	Plan  int
	Parts []partView
}

// partView — состояние части словами договора.
type partView struct {
	Name, State, Why string
	Build            int
	Pid, Since       int64
}

// hostPart — часть host ответа о состоянии.
func hostPart(k keeperHandle) partView {
	for _, p := range stateOf(k).Parts {
		if p.Name == "host" {
			return p
		}
	}
	return partView{}
}

// partIs — часть host в этом состоянии.
func partIs(k keeperHandle, state string) func() bool {
	return func() bool { return hostPart(k).State == state }
}

func stateOf(k keeperHandle) stateView {
	var v stateView
	json.Unmarshal(k.StateJSON(), &v)
	return v
}

func running(k keeperHandle, build int) func() bool {
	return func() bool { v := stateOf(k); return v.Host.State == "running" && v.Host.Build == build }
}

// records — строки журнала машины. Строка, которая не разбирается как JSON, не пропускается: она идёт записью с одним полем broken —
// кто сверяет форму строк, на ней падает.
func records(home string) []map[string]any {
	var out []map[string]any
	names, _ := filepath.Glob(filepath.Join(home, "journal", "*.jsonl"))
	for _, n := range names {
		b, _ := os.ReadFile(n)
		for _, l := range strings.Split(string(b), "\n") {
			if l == "" {
				continue
			}
			var m map[string]any
			if json.Unmarshal([]byte(l), &m) != nil || m == nil {
				m = map[string]any{"broken": l}
			}
			out = append(out, m)
		}
	}
	return out
}

func journalText(home string) string {
	b, _ := json.Marshal(records(home))
	return string(b)
}

// partsOf — parts.json Keeper: что он помнит о запущенных частях.
func partsOf(home string) map[string]struct {
	Build            int
	Pid, Start, Seen int64
	Boot, State      string
	Raised           bool
} {
	var m map[string]struct {
		Build            int
		Pid, Start, Seen int64
		Boot, State      string
		Raised           bool
	}
	b, _ := os.ReadFile(filepath.Join(home, "parts.json"))
	json.Unmarshal(b, &m)
	return m
}

func hostEnv(home string) map[string]string {
	var m map[string]string
	b, _ := os.ReadFile(filepath.Join(home, "host", "data", "env.json"))
	json.Unmarshal(b, &m)
	return m
}

/* ===== Хозяин держателя по договору: кадры — пакет hold (сверен с эталонными байтами договора), буквы и формы — пакет wire ===== */

// ownerConn — хозяин стенда: got — номер последней полученной единицы вывода, in — последней посланной строки ввода; quiet — не
// подтверждать полученное.
type ownerConn struct {
	t     *testing.T
	c     net.Conn
	got   int64
	in    int64
	quiet bool
	seqs  []int64 // номера полученных единиц по порядку приёма
}

// putFrame — кадр без номера.
func putFrame(w io.Writer, t byte, data []byte) error { return hold.WriteFrame(w, t, data) }

// putUnit — кадр с номером.
func putUnit(w io.Writer, t byte, seq int64, data []byte) error {
	_, err := w.Write(hold.AppendFrame(nil, t, seq, data))
	return err
}

type (
	heldGreet = wire.WireHoldGreet
	heldExit  = wire.WireHoldExit
)

// knock — соединение с держателем и кадр ключа с этим номером протокола; ответ читает тот, кто стучал.
func knock(t *testing.T, h heldFile, proto int) net.Conn {
	t.Helper()
	c, err := dialHolder(h)
	if err != nil {
		t.Fatal(err)
	}
	c.SetDeadline(testDeadline(t))
	key, _ := json.Marshal(wire.WireHoldKey{Proto: int64(proto), Key: h.Key})
	putFrame(c, wire.WireHoldFrameKey, key)
	return c
}

// attachHeld — подключиться хозяином по записи держателя: ключ с номером протокола, затем приветствие; соединение живёт не дольше срока теста.
func attachHeld(t *testing.T, h heldFile) (*ownerConn, heldGreet) {
	t.Helper()
	c := knock(t, h, 2)
	typ, b, err := hold.ReadFrame(c)
	if err != nil || typ != wire.WireHoldFrameGreet {
		t.Fatalf("держатель не поздоровался: %c %s %v", typ, b, err)
	}
	var g heldGreet
	json.Unmarshal(b, &g)
	return &ownerConn{t: t, c: c, got: g.Acked, in: g.In}, g
}

// read — вывод до строки until, кадра выхода, отказа или обрыва; каждая единица — следующая по номеру и подтверждается, если хозяин не quiet.
func (o *ownerConn) read(until string) (out string, exit *heldExit) {
	o.t.Helper()
	var parts []string
	for {
		typ, b, err := hold.ReadFrame(o.c)
		if err != nil {
			return strings.Join(parts, ""), nil
		}
		var seq int64
		switch typ {
		case wire.WireHoldFrameOutput:
			var text []byte
			seq, text, _ = hold.Unit(b)
			parts = append(parts, string(text))
		case wire.WireHoldFrameExit:
			exit = &heldExit{}
			json.Unmarshal(b, exit)
			seq = exit.Seq
		default:
			continue
		}
		if seq != o.got+1 {
			o.t.Fatalf("единица вывода %d после %d", seq, o.got)
		}
		o.got = seq
		o.seqs = append(o.seqs, seq)
		if !o.quiet {
			o.ack(seq)
		}
		if exit != nil {
			return strings.Join(parts, ""), exit
		}
		if until != "" && strings.Contains(parts[len(parts)-1], until) {
			return strings.Join(parts, ""), nil
		}
	}
}

// refused — слово отказа держателя на этом соединении.
func refused(t *testing.T, c net.Conn) string {
	t.Helper()
	for {
		typ, b, err := hold.ReadFrame(c)
		if err != nil {
			t.Fatalf("отказа нет: %v", err)
		}
		if typ == wire.WireHoldFrameRefuse {
			return string(b)
		}
	}
}

func (o *ownerConn) ack(seq int64) { putUnit(o.c, wire.WireHoldFrameAck, seq, nil) }

// settle — барьер и конец хозяина: кадр, на который держатель отвечает отказом, — всё посланное до него держатель уже взял.
func (o *ownerConn) settle() {
	o.t.Helper()
	o.ack(1 << 40)
	if word := refused(o.t, o.c); word != wire.WireHoldWordBadSeq {
		o.t.Fatalf("барьер хозяина: %q", word)
	}
}

// input — следующая по номеру строка ввода.
func (o *ownerConn) input(line string) {
	o.in++
	putUnit(o.c, wire.WireHoldFrameInput, o.in, []byte(line))
}

// holdApp — держатель с fakeApp под хозяином owner в папке home; env — ещё окружение. Держателя запускает стенд: возврат — его строка о себе
// и канал его выхода.
func holdApp(t *testing.T, home, id, owner string, env ...string) (heldFile, <-chan struct{}) {
	t.Helper()
	h, exited, errText := holdWith(t, home, []string{"--id", id, "--owner", owner}, env...)
	if h.Port == 0 {
		t.Fatalf("держатель не написал о себе: %s", errText())
	}
	return h, exited
}

// holdWith — держатель с fakeApp и своими флагами; строки о себе нет — запись пустая, слова держателя — в его stderr.
func holdWith(t *testing.T, home string, flags []string, env ...string) (heldFile, <-chan struct{}, func() string) {
	t.Helper()
	cmd := exec.Command(self(), append(append([]string{"hold"}, flags...), "--", self(), "app", "--pass", testKey)...)
	cmd.Env = append(append(os.Environ(), "SB_HOME="+home, "SB_FLEET=home", "SB_MACHINE=win"), env...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		t.Fatal(err)
	}
	l, _ := bufio.NewReader(out).ReadString('\n')
	exited := make(chan struct{})
	go func() { cmd.Wait(); close(exited) }()
	var h heldFile
	json.Unmarshal([]byte(l), &h)
	return h, exited, func() string { <-exited; return stderr.String() }
}

func dialHolder(h heldFile) (net.Conn, error) {
	return net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", h.Port))
}
