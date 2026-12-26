package main

// Стенд Keeper: настоящие keeper и держатели на временной папке, поддельный флот (POST /call, вебсокет /m/<флот>/<машина>, ссылки на файлы
// сборки). Host, держатель, npm и новый файл keeper — этот же тестовый файл в другой роли. Формы договора — план, запись о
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
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	neturl "net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"switchboard/keeper/wire"
)

const testKey = "home:k8f3a2:0123456789abcdef0123"

// sessID — постоянный номер сессии: под ним держатель сессии пишет запись о процессе.
const sessID = "s-6f1c2a9e-0b7d-4c3a-9e2f-5d8a1b4c7e90"

func TestMain(m *testing.M) {
	if os.Getenv("KEEPER_TEST_CHILD") == "1" && len(os.Args) > 1 {
		// программа holder плана стенда — этот тестовый файл под её именем: аргументы — как у программы держателя
		me, _ := os.Executable()
		if filepath.Base(me) == binName("holder") {
			if d, err := time.ParseDuration(os.Getenv("KEEPER_TEST_OWNER_WAIT")); err == nil {
				setOwnerWait(d)
			}
			if d, err := time.ParseDuration(os.Getenv("KEEPER_TEST_WRITE_WAIT")); err == nil {
				setWriteWait(d)
			}
			nameHolder()
			holderProbes()
			os.Exit(runHolder(os.Args[1:]))
		}
		switch a := os.Args[1]; {
		case os.Getenv("KEEPER_TEST_REAL") == "1":
			// настоящий файл Keeper: команда идёт как есть; потомкам — Host и держателю — эта роль не достаётся
			os.Unsetenv("KEEPER_TEST_REAL")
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
		case a == "said":
			// шаг скрипта: говорит стенду слово и выходит, получив ответ (рычаг fleet.gate держит ответ)
			say(os.Getenv("KEEPER_TEST_SAID"), os.Args[2])
			return
		case a == "burn":
			// занимает процессор, пока не снимут
			for {
			}
		case a == "kid":
			depth, _ := strconv.Atoi(os.Args[2])
			fakeKid(depth, os.Args[3] == "true")
			return
		case strings.HasSuffix(a, "main.ts"):
			fakeHost(a)
			return
		}
	}
	os.Setenv("KEEPER_TEST_CHILD", "1")
	names, err := os.MkdirTemp("", "sb-holders-")
	if err != nil {
		panic(err)
	}
	os.Setenv(holdersEnv, names)
	os.Unsetenv("SB_HOME")
	// группа ОС стенда: под ней держатели тестов ведут свои группы — и те, что запускает тест, и те, что запускает Keeper стенда
	group, drop := standGroup()
	os.Setenv("SB_CGROUP", group)
	fast.group = group
	code := m.Run()
	drop()
	os.RemoveAll(filepath.Dir(holderFile()))
	os.RemoveAll(names)
	os.Exit(code)
}

// fakeApp — процесс под держателем: строка о старте, эхо каждой строки ввода, ввод закрыт — «bye» и выход 0. Что он сделал, говорит стенду по
// адресу KEEPER_TEST_SAID. Режимы — KEEPER_TEST_APP, через запятую:
//
//	kin   — запускает потомка, тот — внука; оба в его группе ОС и живут, пока их не снимут; каждый говорит стенду «child <pid>»;
//	child — то же, но потомок и внук уходят каждый в свою сессию ОС (ownSession);
//	pipe  — запускает потомка вне своей группы ОС, который держит его вывод и говорит стенду «child <pid>»;
//	flood — после строки о старте пишет KEEPER_TEST_FLOOD байт вывода (по умолчанию 8 МиБ) строками с номерами подряд и говорит «flooded»:
//	        запись вернулась, значит, вывод принят трубой и держателем;
//	deaf  — после закрытия ввода не выходит: снимает его только «убей»;
//	mute  — ввод не читает вовсе и сам не выходит: снимает его только «убей»;
//	tail  — после закрытия ввода пишет хвост без перевода строки и выходит;
//	quit  — выходит сам сразу после строки о старте, ввода не ждёт;
//	env   — пишет имена своих переменных в файл KEEPER_TEST_ENV, по одному в строке, и выходит сам;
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
	if mode["env"] {
		names := ""
		for _, kv := range os.Environ() {
			name, _, _ := strings.Cut(kv, "=")
			names += name + "\n"
		}
		os.WriteFile(os.Getenv("KEEPER_TEST_ENV"), []byte(names), 0o600)
		return
	}
	fmt.Printf("app start pid %d\n", os.Getpid())
	if mode["quit"] {
		return
	}
	if mode["kin"] || mode["child"] {
		spawnKid(2, mode["child"])
	}
	if mode["pipe"] {
		kid := exec.Command(self(), "kid", "1", "true")
		kid.Stdout = os.Stdout
		kid.Env = append(os.Environ(), "KEEPER_TEST_LEAVE=1")
		ownSession(kid)
		if err := kid.Start(); err != nil {
			fmt.Fprintln(os.Stderr, "потомок: "+err.Error())
			os.Exit(1)
		}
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
	setProbe(func(point string, seq int64) {
		if points[point] {
			say(said, fmt.Sprintf("%s %d", point, seq))
		}
	})
}

// floodLine — длина строки потока вывода fakeApp вместе с переводом строки.
const floodLine = 1024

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
	if os.Getenv("KEEPER_TEST_LEAVE") != "" {
		leaveGroup() // уходит из группы ОС родителя, как держатель сессии: снятие группы его не берёт
	}
	say(os.Getenv("KEEPER_TEST_SAID"), fmt.Sprintf("child %d", os.Getpid()))
	if depth > 1 {
		spawnKid(depth-1, own)
	}
	// ждёт вечно своей трубы: пустой select среда Go без других горутин (адреса стенда нет) считает тупиком и завершает процесс
	r, w, _ := os.Pipe()
	defer w.Close()
	r.Read(make([]byte, 1))
}

// fakeHost — Host сборки: поведение — в тексте его main.ts. ok — говорит «готов» строкой договора и живёт до закрытия ввода; crash —
// падает сразу, «готов» не сказав; fall — говорит «готов», говорит стенду «fall <номер запуска>» и, получив
// ответ, падает (рычаг fleet.gate держит ответ); mute — жив, «готов» не говорит; late — говорит стенду «late» и «готов» — только получив
// ответ; session — как ok, запускает держателя сессии; deaf — конец ввода не слушает; heir — как deaf, и его потомок вне его группы ОС
// держит его вывод: Host убит, а труба вывода открыта — держатель не отдаёт выход, пока её дочитывает; more — как ok, но говорит стенду
// «more» и, получив ответ, пишет вторую строку вывода. Что сделал, говорит стенду по адресу флота: env — окружение записано, session —
// держатель сессии запущен, child <pid> — потомок роли heir.
// «proxy <порт> [адрес стенда]» — поддельный посредник (fakeProxy): порт и адрес для своих слов ему даёт стенд текстом роли, мимо Keeper.
// С аргументом --check — проверка сборки до запуска: строка JSON и код; badcheck — не годна, mutecheck — не отвечает; на диск не пишет.
// Запущенный программой node плана с частями говорит стенду «checked <свой файл>».
func fakeHost(mainTs string) {
	b, _ := os.ReadFile(mainTs)
	mode := strings.TrimSpace(string(b))
	said := os.Getenv("SB_BASE") + "/said"
	if len(os.Args) > 2 && os.Args[2] == "--check" {
		// проверка программой плана: каким файлом она идёт, говорит стенду
		if me, _ := os.Executable(); filepath.Base(me) == binName("node") {
			say(said, "checked "+me)
		}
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
	for _, n := range []string{"PATH", "SB_HOME", "SB_FLEET", "SB_MACHINE", "SB_BASE", "SB_BUILD", "SB_DATA", "SB_HOLDER", "SB_BOOT", "SB_CLAUDE", "SB_AGY", "SB_CODEX", "SB_CGROUP"} {
		env[n] = os.Getenv(n)
	}
	wd, _ := os.Getwd()
	env["cwd"], env["main"] = wd, mainTs
	env["node"], _ = os.Executable()
	eb, _ := json.Marshal(env)
	os.WriteFile(filepath.Join(data, "env.json"), eb, 0o644)
	say(said, "env")
	// первая строка вывода: «готов» договора, а у ролей, которые его не говорят или говорят позже, — строка о старте
	ready := func() {
		fmt.Printf("{\"type\":\"ready\",\"part\":\"host\",\"build\":%s,\"pid\":%d}\n", os.Getenv("SB_BUILD"), os.Getpid())
	}
	start := func() { fmt.Printf("host %s start pid %d\n", os.Getenv("SB_BUILD"), os.Getpid()) }
	switch {
	case mode == "crash", mode == "mute", mode == "late":
		start()
	default:
		ready()
	}
	switch mode {
	case "crash":
		fmt.Fprintln(os.Stderr, "упал нарочно")
		os.Exit(1)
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
		if !isFile(filepath.Join(os.Getenv("SB_HOME"), "procs", sessID+".json")) {
			me, _ := os.Executable()
			// как Host: программа держателя из SB_HOLDER, готовность — его строка о себе; держатель переживает того, кто его запустил
			h := exec.Command(os.Getenv("SB_HOLDER"), "--id", sessID, "--owner", "host", "--program", "claude,1,"+me, "--", me, "app")
			var errs bytes.Buffer
			h.Stderr = &errs // свой: унаследованный stderr Host держатель сессии держал бы открытым и после выхода Host
			ownSession(h)
			out, _ := h.StdoutPipe()
			if err := h.Start(); err != nil {
				fmt.Fprintln(os.Stderr, "держатель сессии: "+err.Error())
				os.Exit(1)
			}
			if l, _ := bufio.NewReader(out).ReadString('\n'); l == "" {
				h.Wait()
				fmt.Fprintln(os.Stderr, "держатель сессии: "+errs.String())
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
		kid.Env = append(os.Environ(), "KEEPER_TEST_SAID="+said, "KEEPER_TEST_LEAVE=1")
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
// fleet.gate держит его: порт уже взят, «готов» ещё не сказан), — «готов» строкой договора с частью proxy; соединению отвечает строкой
// «proxy <pid>» и дальше — эхом каждой его строки: открытый вызов жив, пока жив посредник. Ввод закрыт — выход 0. Порт занят — «готов» не
// сказан, причина — последней строкой stderr, выход 1. В папку данных не пишет.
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
	plan  any               // ответ builds.plan; nil — null
	revs  int               // ревизия последнего плана стенда
	names map[string]string // отпечаток архива Host → имя, которым его называет тест
	files map[string][]byte
	// что видел флот
	asks    []map[string]any
	auth    []string
	ledger  []map[string]any
	notices []map[string]any // сообщения сессиям запросом notice
	hellos  []map[string]any
	conns   []*linkView // соединения по порядку hello
	said    []string    // слова процессов стенда
	gets    []string    // имена файлов сборки, за которыми приходили, по порядку
	links   []string    // отпечатки, по которым просили ссылку, по порядку
	conn    *websocket.Conn
	replies chan map[string]any
	// как отвечает
	closeWith  string        // закрыть новое соединение этим словом вместо hello.ok
	dialCode   int           // на следующее подключение — этот код ответа вместо соединения, один раз
	helloHold  chan struct{} // придержать hello.ok следующего соединения, пока канал не закрыт
	knocks     int           // сколько раз к флоту подключались, считая отказанные
	welcomed   int           // сколько hello.ok флот отправил
	pongs      int           // сколько ping подтвердить pong; дальше вместо pong — кадр: соединение есть, но сеть его не подтверждает. -1 — все
	planRefuse string
	planHold   chan struct{}            // придержать ответ на следующий вопрос о плане, пока канал не закрыт
	fileCode   map[string]int           // на путь этого файла сборки — код ответа вместо файла; lostFile — обрыв без ответа
	fileHold   map[string]chan struct{} // придержать файл сборки, пока канал не закрыт
	redeem     func(f map[string]any) map[string]any
	revokes    []map[string]any         // отзывы пропусков, как пришли: тело запроса и его заголовок пропуска в auth
	revoke     map[string]any           // чем флот отвечает на отзыв; нет — принимает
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

// lostFile — «код» файла, за которым сеть не дошла: соединение рвётся без ответа.
const lostFile = -1

func newFleet(t *testing.T) *fleet {
	f := &fleet{t: t, b: newBell(), files: map[string][]byte{}, names: map[string]string{}, fileCode: map[string]int{}, fileHold: map[string]chan struct{}{}, gates: map[string]chan struct{}{}, replies: make(chan map[string]any, 16), pongs: -1}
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
		if as := f.names[name]; as != "" { // архив Host сборки тест называет по номеру: host-<сборка>.tgz
			name = as
		}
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
		if code == lostFile {
			panic(http.ErrAbortHandler) // соединение оборвано без ответа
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
		in["welcomed"] = f.welcomed // сколько соединений флот принял к этому вопросу
		f.asks = append(f.asks, in)
		hold, f.planHold = f.planHold, nil
		if f.planRefuse != "" {
			out["ok"], out["error"] = false, f.planRefuse
		} else {
			out["result"] = f.plan
		}
	case "builds.link":
		// файл плана с частями лежит у флота под именем своего отпечатка
		name, _ := in["sha256"].(string)
		f.links = append(f.links, name)
		if _, ok := f.files[name]; ok {
			out["result"] = map[string]any{"url": f.srv.URL + "/files/" + name + "?X-Amz-Signature=5ecc0de5ecc0de"} // подпись ссылки — секрет
		} else {
			out["ok"], out["error"] = false, "not_found"
		}
	case "ledger.add":
		f.ledger = append(f.ledger, in)
		out["result"] = map[string]any{}
	case "notice":
		f.notices = append(f.notices, in)
		out["result"] = map[string]any{}
	case "redeem":
		if f.redeem != nil {
			for k, v := range f.redeem(in) {
				out[k] = v
			}
		}
	case "revoke":
		f.revokes = append(f.revokes, map[string]any{"body": in, "auth": r.Header.Get("authorization")})
		for k, v := range f.revoke {
			out[k] = v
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

// holdHello — придержать hello.ok следующего соединения: Keeper представился, а флот его ещё не принял.
func (f *fleet) holdHello() (release func()) {
	ch := make(chan struct{})
	f.locked(func() { f.helloHold = ch })
	var once sync.Once
	release = func() { once.Do(func() { close(ch) }) }
	f.t.Cleanup(release)
	return release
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
	f.mu.Lock()
	f.knocks++
	code := f.dialCode
	f.dialCode = 0
	f.mu.Unlock()
	if code != 0 {
		http.Error(w, "", code) // отказ кодом, без слова
		f.b.ring()
		return
	}
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(wire.WireFrameMax) // предел договора: ответ о запуске несёт до 200 000 знаков вывода и файлы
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
	var hold chan struct{}
	hold, f.helloHold = f.helloHold, nil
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
	if hold != nil {
		select {
		case <-hold:
		case <-r.Context().Done():
			return
		}
	}
	var word string
	f.locked(func() { word = f.closeWith })
	if word != "" {
		c.Close(websocket.StatusPolicyViolation, word)
		return
	}
	// соединение принято: hello.ok — и только теперь оно у флота есть
	f.locked(func() { f.welcomed++ }) // счёт — до кадра: вопрос о плане приходит уже после него
	c.Write(context.Background(), websocket.MessageText, []byte(`{"type":"hello.ok","addr":"@laptop"}`))
	f.locked(func() { f.conn = c })
	f.b.ring()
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
	for _, name := range slices.Sorted(maps.Keys(files)) { // по имени: те же файлы — тот же архив и тот же отпечаток
		text := files[name]
		tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(text)), Typeflag: tar.TypeReg})
		tw.Write([]byte(text))
	}
	tw.Close()
	zw.Close()
	return buf.Bytes()
}

// hostPlan — план со сборкой Host: поведение Host — mode; extra — ещё файлы архива. План с частями: файл Keeper — тот, что уже стоит,
// отпечаток кода Host — от его архива, программа node — этот тестовый файл; ревизия растёт с каждым планом флота стенда.
func (f *fleet) hostPlan(build int, mode string, extra map[string]string) map[string]any {
	files := map[string]string{"src/main.ts": mode + "\n", "build": strconv.Itoa(build)}
	for n, t := range extra {
		files[n] = t
	}
	host := f.put(tgz(files))
	f.locked(func() { f.names[host["sha256"].(string)] = fmt.Sprintf("host-%d.tgz", build) })
	host["name"], host["print"], host["build"] = "host", fmt.Sprintf("h%d-%s", build, host["sha256"].(string)[:8]), build
	host["needs"] = []any{map[string]any{"name": "holder", "version": "1"}, map[string]any{"name": "node", "version": "1"}}
	me, _ := os.ReadFile(self())
	var rev int
	f.locked(func() { f.revs++; rev = f.revs })
	return f.partsPlan(rev, f.keeperPart("k", 0, me), host)
}

// standPrograms — программы стенда, без которых часть host не запустить: node и holder версии 1, файл каждой — этот тестовый файл.
// Архив собирается один раз.
var standPrograms = map[string]func() []byte{"node": standArchive("node"), "holder": standArchive("holder")}

func standArchive(name string) func() []byte {
	return sync.OnceValue(func() []byte {
		b, _ := os.ReadFile(self())
		return tgz(map[string]string{binName(name): string(b), "version": "1"})
	})
}

func (f *fleet) setPlan(p any) { f.locked(func() { f.plan = p }) }

// put — файл плана с частями у флота: лежит под именем своего отпечатка, ссылку на него даёт builds.link. Возврат — поля файла в плане.
func (f *fleet) put(b []byte) map[string]any {
	f.locked(func() { f.files[sha(b)] = b })
	return map[string]any{"file": sha(b), "sha256": sha(b), "size": len(b)}
}

// keeperPart — часть keeper плана: файл Keeper как есть.
func (f *fleet) keeperPart(print string, build int, file []byte) map[string]any {
	p := f.put(file)
	p["name"], p["print"], p["build"], p["needs"] = "keeper", print, build, []any{}
	return p
}

// hostPart — часть host плана: архив сборки с поведением mode и программы, которые ей нужны.
func (f *fleet) hostPart(print string, build int, mode string, programs ...map[string]any) map[string]any {
	p := f.put(tgz(map[string]string{"src/main.ts": mode + "\n", "print": print}))
	needs, named := []any{}, map[any]bool{}
	for _, g := range programs {
		needs = append(needs, map[string]any{"name": g["name"], "version": g["version"]})
		named[g["name"]] = true
	}
	for _, name := range []string{"holder", "node"} { // без них часть запускать нечем: тест не назвал — нужна программа стенда
		if !named[name] {
			needs = append(needs, map[string]any{"name": name, "version": "1"})
		}
	}
	p["name"], p["print"], p["build"], p["needs"] = "host", print, build, needs
	return p
}

// program — программа плана: архив с файлом <имя>[.exe]; у node и holder файл — этот тестовый файл: ими идут проверка и запуск Host.
func (f *fleet) program(name, version string) map[string]any {
	body := name + " " + version
	if standPrograms[name] != nil {
		b, _ := os.ReadFile(self())
		body = string(b)
	}
	p := f.put(tgz(map[string]string{binName(name): body, "version": version}))
	p["name"], p["version"] = name, version
	return p
}

// spoil — у флота под отпечатком этого файла плана лежит другое содержимое: скачанное с планом не сойдётся.
func (f *fleet) spoil(file map[string]any) {
	f.locked(func() { f.files[file["sha256"].(string)] = []byte("другое содержимое") })
}

// planPart — часть плана с частями по имени: тест правит её поля.
func planPart(p map[string]any, name string) map[string]any {
	for _, x := range p["parts"].([]any) {
		if part := x.(map[string]any); part["name"] == name {
			return part
		}
	}
	return nil
}

// withKeeper — тот же план с другим файлом Keeper: его сборка — сборка плана.
func (f *fleet) withKeeper(p map[string]any, file []byte) map[string]any {
	parts := p["parts"].([]any)
	parts[0] = f.keeperPart("k-"+sha(file)[:8], p["build"].(int), file)
	return p
}

// partsPlan — план: номер — сборки части host, ревизия, части keeper и host, программы.
func (f *fleet) partsPlan(rev int, keeper, host map[string]any, programs ...map[string]any) map[string]any {
	// программа стенда — в плане, когда её называет часть host: тест своей программы части не дал
	for _, n := range host["needs"].([]any) {
		if need := n.(map[string]any); standPrograms[need["name"].(string)] != nil && need["version"] == "1" {
			g := f.put(standPrograms[need["name"].(string)]())
			g["name"], g["version"] = need["name"], "1"
			programs = append(programs, g)
		}
	}
	return map[string]any{"build": host["build"], "rev": rev, "parts": []any{keeper, host}, "programs": programs}
}

// withPart — тот же план с ещё одной частью: архив её сборки с src/main.ts роли mode лежит у флота; отпечаток кода — от сборки и роли,
// программы — те же программы стенда, что у Host. Часть с этим именем в плане уже есть — заменяется.
func (f *fleet) withPart(p map[string]any, name string, build int, mode string) map[string]any {
	part := f.put(tgz(map[string]string{"src/main.ts": mode + "\n", "build": strconv.Itoa(build)}))
	part["name"], part["print"], part["build"] = name, fmt.Sprintf("%s%d-%s", name, build, sha([]byte(mode))[:8]), build
	part["needs"] = []any{map[string]any{"name": "holder", "version": "1"}, map[string]any{"name": "node", "version": "1"}}
	parts := slices.DeleteFunc(p["parts"].([]any), func(x any) bool { return x.(map[string]any)["name"] == name })
	p["parts"] = append(parts, part)
	return p
}

// linked — сколько раз просили ссылку по этому отпечатку.
func (f *fleet) linked(sha any) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, l := range f.links {
		if l == sha {
			n++
		}
	}
	return n
}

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
func selfSha() string { return shaFile(self()) }

func shaFile(path string) string { b, _ := os.ReadFile(path); return sha(b) }
func isFile(path string) bool    { return stat(path) != nil }

// stat — файл или папка на диске; нет — nil.
func stat(path string) os.FileInfo { s, _ := os.Stat(path); return s }

// binName — имя файла программы этой ОС.
func binName(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// killPid — процесс снят средствами ОС, без прощания.
func killPid[P pidNum](pid P) {
	if p, err := os.FindProcess(int(pid)); err == nil {
		p.Kill()
	}
}

// newStand — папка флота на машине win: пропуск, keeper.json с адресом поддельного флота; Node — тестовый файл.
func newStand(t *testing.T) *stand {
	s := &stand{t: t, home: t.TempDir(), f: newFleet(t)}
	os.WriteFile(filepath.Join(s.home, "machine.key"), []byte(testKey+"\n"), 0o600)
	s.conf(s.f.srv.URL)
	t.Cleanup(func() { killHolders(s.home) })
	return s
}

func (s *stand) conf(base string) {
	b, _ := json.Marshal(map[string]any{"base": base, "machine": "win"})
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
// работает: запись procs/host.json держатель пишет раньше, чем Keeper называет Host работающим. prep — что ещё сказать ОС о процессе.
func (s *stand) run(prep ...func(*exec.Cmd)) *ranKeeper {
	s.t.Helper()
	s.until("флот дочитал прежнее соединение", func() bool { return !s.f.online() })
	hellos := s.f.hellosN()
	cmd := exec.Command(self(), "run")
	cmd.Env = append(os.Environ(), "SB_HOME="+s.home)
	for _, f := range prep {
		f(cmd)
	}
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
		if hostRow(res)["state"] == "ready" {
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
// такими, какими их оставила прежняя загрузка: метка загрузки в каждой — прежняя (prevBoot). На порту записи Host слушает чужой процесс:
// чужой слушатель берёт свободный порт у ОС, и запись Host называет его — прежний порт держателя после его снятия ОС могла отдать другому.
func (s *stand) reboot(k *ranKeeper) *stranger {
	s.t.Helper()
	k.cmd.Process.Kill()
	waitChan(s.t, "Keeper снят", k.exited)
	killHolders(s.home)
	if _, ok := heldOf(s.home, "host"); !ok {
		s.t.Fatal("перезагрузка: запись procs/host.json не осталась")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		s.t.Fatalf("перезагрузка: чужой слушатель не встал: %v", err)
	}
	s.t.Cleanup(func() { ln.Close() })
	port := int64(ln.Addr().(*net.TCPAddr).Port)
	names, _ := filepath.Glob(filepath.Join(s.home, "procs", "*.json"))
	for _, name := range names {
		var rec map[string]any
		b, _ := os.ReadFile(name)
		if json.Unmarshal(b, &rec) != nil {
			s.t.Fatalf("перезагрузка: запись %s не разобрана", name)
		}
		rec["boot"] = prevBoot
		if rec["id"] == "host" {
			rec["port"] = port
		}
		b, _ = json.Marshal(rec)
		os.WriteFile(name, b, 0o600)
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	return &stranger{ln: ln, port: port}
}

// fakeRecord — рычаг «запись-заготовка»: файл procs/<name>, написанный тестом, а не держателем. Номера процессов в ней — не процессы
// стенда, поэтому файл убирается раньше уборки стенда: она снимает процессы записей и ждёт их выхода.
func fakeRecord(t *testing.T, home, name string, v any) string {
	t.Helper()
	file := filepath.Join(home, "procs", name)
	os.MkdirAll(filepath.Dir(file), 0o700)
	b, _ := json.Marshal(v)
	if err := os.WriteFile(file, b, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Remove(file) })
	return file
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

// holdersEnv — папка прогона, где каждый держатель стенда называет себя: файл — его pid, в нём папка флота и час запуска.
const holdersEnv = "KEEPER_TEST_HOLDERS"

// nameHolder — держатель называет себя до первого файла в папке флота. Своей записи в procs/ для уборки мало: он стирает её раньше, чем
// дописал журнал и вышел.
func nameHolder() {
	b, _ := json.Marshal(namedHolder{Home: os.Getenv("SB_HOME"), At: time.Now()})
	os.WriteFile(filepath.Join(os.Getenv(holdersEnv), strconv.Itoa(os.Getpid())), b, 0o600)
}

type namedHolder struct {
	Home string
	At   time.Time
}

// killHolders — убрать за стендом: держатели и их процессы; возврат — когда вышли: ОС отпускает файлы папки. Держатель, чья программа уже
// вышла, записи не имеет — его выхода уборка ждёт по его имени. Уборка трогает только
// своё — записи, которые писал держатель стенда в эту загрузку: запись-заготовку тест кладёт рычагом fakeRecord, тот убирает её раньше;
// запись прежней загрузки (рычаг reboot) пропускается — её процессы стенд уже снял, их номера ОС могла отдать чужим процессам.
func killHolders(home string) {
	for _, h := range heldFiles(home) {
		if h.Boot != "" && h.Boot != bootMark() {
			continue
		}
		for _, pid := range []int64{h.Pid, h.Holder} {
			killPid(pid)
			waitGone(pid)
		}
	}
	names, _ := os.ReadDir(os.Getenv(holdersEnv))
	for _, n := range names {
		var h namedHolder
		b, _ := os.ReadFile(filepath.Join(os.Getenv(holdersEnv), n.Name()))
		if pid, err := strconv.Atoi(n.Name()); err == nil && json.Unmarshal(b, &h) == nil && h.Home == home {
			pidGoneSince(pid, h.At)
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
	Rev   int
	Parts []partView
}

// partView — состояние части словами договора.
type partView struct {
	Name, State, Why, Print string
	Build                   int
	Pid, Since              int64
}

// hostPart — часть host ответа о состоянии.
func hostPart(k keeperHandle) partView { return partOf(k, "host") }

// partOf — часть ответа о состоянии по имени.
func partOf(k keeperHandle, name string) partView { return partIn(stateOf(k), name) }

func partIn(v stateView, name string) partView {
	for _, p := range v.Parts {
		if p.Name == name {
			return p
		}
	}
	return partView{}
}

// hostIn — часть host снятого ответа о состоянии.
func hostIn(v stateView) partView { return partIn(v, "host") }

// hostRow — часть host в ответе keeper.state, каким он пришёл по связи; части нет — пусто.
func hostRow(res map[string]any) map[string]any {
	parts, _ := res["parts"].([]any)
	for _, p := range parts {
		if m := p.(map[string]any); m["name"] == "host" {
			return m
		}
	}
	return nil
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
	return func() bool { v := stateOf(k); return hostIn(v).State == "ready" && hostIn(v).Build == build }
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

// savedParts — рычаг «parts.json — такой»: тест правит записи частей, пока Keeper не работает.
func (s *stand) savedParts(edit func(parts map[string]map[string]any)) {
	s.t.Helper()
	file := filepath.Join(s.home, "parts.json")
	var parts map[string]map[string]any
	b, _ := os.ReadFile(file)
	if json.Unmarshal(b, &parts) != nil || parts["host"] == nil {
		s.t.Fatalf("parts.json: %s", b)
	}
	edit(parts)
	b, _ = json.Marshal(parts)
	os.WriteFile(file, b, 0o600)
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
	writeFrame(c, wire.WireHoldFrameKey, key)
	return c
}

// attachHeld — подключиться хозяином по записи держателя: ключ с номером протокола, затем приветствие; соединение живёт не дольше срока теста.
func attachHeld(t *testing.T, h heldFile) (*ownerConn, heldGreet) {
	t.Helper()
	c := knock(t, h, 2)
	typ, b, err := readFrame(c)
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
		typ, b, err := readFrame(o.c)
		if err != nil {
			return strings.Join(parts, ""), nil
		}
		var seq int64
		switch typ {
		case wire.WireHoldFrameOutput:
			var text []byte
			seq, text, _ = frameUnit(b)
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
		typ, b, err := readFrame(c)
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

// holderFile — программа держателя стенда: этот тестовый файл под именем программы holder, в своей папке; копия одна на прогон.
var holderFile = sync.OnceValue(func() string {
	dir, err := os.MkdirTemp("", "sb-holder-")
	if err != nil {
		panic(err)
	}
	p := filepath.Join(dir, binName("holder"))
	b, err := os.ReadFile(self())
	if err == nil {
		err = os.WriteFile(p, b, 0o755)
	}
	if err != nil {
		panic(err)
	}
	return p
})

// holdWith — держатель с fakeApp и своими флагами; строки о себе нет — запись пустая, слова держателя — в его stderr.
func holdWith(t *testing.T, home string, flags []string, env ...string) (heldFile, <-chan struct{}, func() string) {
	t.Helper()
	cmd := exec.Command(holderFile(), append(flags, "--", self(), "app", "--pass", testKey)...)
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

// heldWire — провод между Keeper и держателем части: Keeper идёт к держателю через стенд, и подтверждения Keeper видны и придержаны снаружи.
type heldWire struct {
	s    *stand
	mu   sync.Mutex
	acks []int64       // подтверждения Keeper по порядку
	hold chan struct{} // подтверждения придержаны, пока канал не закрыт
}

// tapHolder — рычаг «провод»: запись о держателе части называет порт стенда. Зовётся, пока Keeper не работает: следующий подключится по ней.
func (s *stand) tapHolder(id string) *heldWire {
	s.t.Helper()
	h, ok := heldOf(s.home, id)
	if !ok {
		s.t.Fatalf("записи %s нет: подключать провод не к чему", id)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(func() { ln.Close() })
	file := filepath.Join(s.home, "procs", id+".json")
	var rec map[string]any
	b, _ := os.ReadFile(file)
	json.Unmarshal(b, &rec)
	rec["port"] = ln.Addr().(*net.TCPAddr).Port
	b, _ = json.Marshal(rec)
	os.WriteFile(file, b, 0o600)
	w := &heldWire{s: s}
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		to, err := dialHolder(h)
		if err != nil {
			c.Close()
			return
		}
		go func() { io.Copy(c, to); c.Close() }()
		defer to.Close()
		for {
			typ, b, err := readFrame(c)
			if err != nil {
				return
			}
			if typ == wire.WireHoldFrameAck {
				seq, _, _ := frameUnit(b)
				w.mu.Lock()
				w.acks = append(w.acks, seq)
				hold := w.hold
				w.mu.Unlock()
				s.f.b.ring()
				if hold != nil {
					<-hold
				}
			}
			writeFrame(to, typ, b)
		}
	}()
	return w
}

// acked — Keeper подтвердил единицу с этим номером.
func (w *heldWire) acked(seq int64) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Contains(w.acks, seq)
}

// holdAcks — подтверждения Keeper до держателя не доходят, пока тест не отпустит.
func (w *heldWire) holdAcks() (release func()) {
	ch := make(chan struct{})
	w.mu.Lock()
	w.hold = ch
	w.mu.Unlock()
	var once sync.Once
	release = func() { once.Do(func() { w.mu.Lock(); w.hold = nil; w.mu.Unlock(); close(ch) }) }
	w.s.t.Cleanup(release)
	return release
}

func dialHolder(h heldFile) (net.Conn, error) {
	return net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", h.Port))
}
