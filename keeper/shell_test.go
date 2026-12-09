package main

// Скрипты на стенде Keeper: запросы shell.* приходят кадром по соединению с поддельным флотом, скрипты исполняет настоящий bash. Шаг скрипта —
// этот тестовый файл в роли said (сказал стенду слово и вышел; рычаг fleet.gate держит его в этой точке) или kid (живёт, пока не снимут).
import (
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// shellStand — стенд с Keeper на связи; процессы скриптов говорят стенду по адресу флота.
func shellStand(t *testing.T) (*stand, keeperHandle) {
	s := newStand(t)
	t.Setenv("KEEPER_TEST_SAID", s.f.srv.URL+"/said")
	k := s.start()
	s.until("Keeper на связи", s.f.online)
	return s, k
}

// me — этот тестовый файл словом скрипта bash.
func me() string { return `"` + filepath.ToSlash(self()) + `"` }

// shellAsk — запрос скриптов от from и ответ Keeper.
func (s *stand) shellAsk(typ, from string, in map[string]any) map[string]any {
	in["type"], in["id"], in["from"], in["to"] = typ, "q"+newID(), from, "@win"
	return s.f.ask(in)
}

// ran — ответ-снимок запуска; отказ — сбой теста.
func ran(t *testing.T, r map[string]any) map[string]any {
	t.Helper()
	res, _ := r["result"].(map[string]any)
	if r["ok"] != true || res == nil {
		t.Fatalf("запрос скриптов отказан: %v", r)
	}
	return res
}

// refusedWith — ответ — отказ этим словом.
func refusedWith(t *testing.T, r map[string]any, word string) {
	t.Helper()
	if r["ok"] != false || r["error"] != word {
		t.Fatalf("ждал отказ %s, ответ: %v", word, r)
	}
}

const person, session = "~a@b.c", "site@laptop"

// Запуск с ожиданием: ответ несёт код выхода, вывод вместе и раздельно, ввод скрипта дошёл, файл из $SB_OUT вернулся, скрипт шёл в названной папке.
func TestShellRunWaitsAndReturnsCodeOutputAndFiles(t *testing.T) {
	s, _ := shellStand(t)
	cwd := t.TempDir()
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "cwd": cwd, "stdin": "ввод", "wait": 600,
		"script": "echo out\ncat\necho err >&2\nprintf data > \"$SB_OUT/a.txt\"\necho x > here.txt\nexit 3\n"}))
	if r["state"] != runFailed || r["code"] != float64(3) || r["stdout"] != "out\nввод" || r["stderr"] != "err\n" {
		t.Fatalf("снимок запуска: %v", r)
	}
	// общий вывод — оба потока по порядку прихода: порядок между потоками задаёт ОС
	if out := fmt.Sprint(r["out"]); !strings.Contains(out, "out\n") || !strings.Contains(out, "ввод") || !strings.Contains(out, "err\n") {
		t.Fatalf("общий вывод: %q", out)
	}
	files, _ := r["files"].([]any)
	if f, _ := files[0].(map[string]any); len(files) != 1 || f["name"] != "a.txt" || f["size"] != float64(4) || f["base64"] != base64.StdEncoding.EncodeToString([]byte("data")) {
		t.Fatalf("файлы из $SB_OUT: %v", r["files"])
	}
	if _, err := os.Stat(filepath.Join(cwd, "here.txt")); err != nil {
		t.Fatalf("скрипт шёл не в названной папке: %v", err)
	}
	// код 0 — значимый ноль: он в ответе есть
	r = ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": "exit 0", "wait": 600}))
	if code, has := r["code"]; r["state"] != runDone || !has || code != float64(0) {
		t.Fatalf("запуск с кодом 0: %v", r)
	}
	// запуск кончен и отдан ответом — сообщения сессии нет; shell.wait после конца отдаёт тот же итог
	if again := ran(t, s.shellAsk("shell.wait", person, map[string]any{"run": r["run"]})); again["state"] != runDone || again["ended"] != r["ended"] {
		t.Fatalf("shell.wait после конца: %v", again)
	}
}

// Фон: запуск без ожидания отвечает сразу номером; shell.wait ждёт конца и отдаёт итог; сессии, которая конца не дождалась, уходит сообщение.
func TestShellBackgroundRunWaitAndNotice(t *testing.T) {
	s, _ := shellStand(t)
	step := s.f.gate("step")
	r := ran(t, s.shellAsk("shell.run", session, map[string]any{"shell": "bash", "script": me() + " said step\necho after\n"}))
	if r["state"] != runRunning || r["run"] == "" || r["ended"] != nil {
		t.Fatalf("запуск в фоне: %v", r)
	}
	s.until("скрипт дошёл до шага", func() bool { return s.f.saidWith("step") })
	s.f.push(map[string]any{"type": "shell.wait", "id": "w1", "from": session, "run": r["run"], "wait": 600})
	step()
	w := ran(t, <-s.f.replies)
	if w["state"] != runDone || w["stdout"] != "after\n" || w["code"] != float64(0) {
		t.Fatalf("shell.wait: %v", w)
	}
	// второй запуск сессия не ждёт: о его конце ей приходит сообщение
	r = ran(t, s.shellAsk("shell.run", session, map[string]any{"shell": "bash", "script": "exit 2"}))
	s.until("сообщение сессии о конце запуска", func() bool {
		s.f.mu.Lock()
		defer s.f.mu.Unlock()
		for _, n := range s.f.notices {
			if n["to"] == session && n["kind"] == "news" && strings.Contains(fmt.Sprint(n["text"]), fmt.Sprintf("Запуск %v на win кончился: failed, код 2", r["run"])) {
				return true
			}
		}
		return false
	})
}

// shell.kill гасит дерево: оболочка, её потомок и внук вышли, состояние — killed, кода нет.
func TestShellKillKillsTree(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": me() + " kid 2 false\n"}))
	s.until("потомок и внук скрипта запущены", func() bool { return len(s.f.kids()) == 2 })
	k := ran(t, s.shellAsk("shell.kill", person, map[string]any{"run": r["run"]}))
	if _, has := k["code"]; k["state"] != runKilled || has {
		t.Fatalf("снятый запуск: %v", k)
	}
	for _, pid := range s.f.kids() {
		gone(t, "процесс дерева скрипта", pid)
	}
}

// Предел запроса: скрипт, который сам не кончается, снят — состояние timeout, ждущий получил итог.
func TestShellTimeoutStopsRun(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": me() + " kid 1 false\n", "timeout": 0.3, "wait": 600}))
	if r["state"] != runTimeout || r["ended"] == nil {
		t.Fatalf("запуск с пределом: %v", r)
	}
	for _, pid := range s.f.kids() {
		gone(t, "потомок скрипта", pid)
	}
}

// Отказы словом: оболочки на машине нет, папки нет, запуска нет.
func TestShellRefusals(t *testing.T) {
	s, _ := shellStand(t)
	refusedWith(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": "true", "cwd": filepath.Join(t.TempDir(), "нет")}), "bad_dir")
	refusedWith(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": "true", "cwd": "рядом"}), "bad_dir")
	refusedWith(t, s.shellAsk("shell.wait", person, map[string]any{"run": "x0"}), "no_run")
	refusedWith(t, s.shellAsk("shell.kill", person, map[string]any{"run": "x0"}), "no_run")
	t.Setenv("PATH", t.TempDir()) // Node на этой машине нет
	refusedWith(t, s.shellAsk("shell.run", person, map[string]any{"shell": "node", "script": "1"}), "no_shell")
}

// shell.info называет ОС, папку пользователя и оболочки машины с путём.
func TestShellInfoNamesShells(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.info", person, map[string]any{}))
	home, _ := os.UserHomeDir()
	found, _ := r["found"].([]any)
	var bash map[string]any
	for _, f := range found {
		if m, _ := f.(map[string]any); m["shell"] == "bash" {
			bash = m
		}
	}
	if r["os"] != osName() || r["home"] != home || bash == nil || bash["path"] == "" || !strings.Contains(fmt.Sprint(r["shells"]), "bash") {
		t.Fatalf("сведения о машине: %v", r)
	}
}

// Остановка Keeper гасит идущий запуск: дерево вышло, запуск кончен состоянием killed, сессии ушло сообщение.
func TestKeeperStopKillsRuns(t *testing.T) {
	s, k := shellStand(t)
	ran(t, s.shellAsk("shell.run", session, map[string]any{"shell": "bash", "script": me() + " kid 1 false\n"}))
	s.until("потомок скрипта запущен", func() bool { return len(s.f.kids()) == 1 })
	k.Stop()
	gone(t, "потомок скрипта", s.f.kids()[0])
	s.f.mu.Lock()
	notices := fmt.Sprint(s.f.notices)
	s.f.mu.Unlock()
	if s.n("run_end", "state", runKilled) != 1 || !strings.Contains(notices, "кончился: killed") {
		t.Fatalf("запуск после остановки Keeper: строк run_end killed %d, сообщения %s", s.n("run_end", "state", runKilled), notices)
	}
}

// Запуски разом на занятом процессоре: вывод каждого доходит целиком, и строка конца запуска называет его дочитанным. Скрипты проверок идут
// пачкой рядом с чужой работой; Keeper дочитывает вывод позже выхода оболочки, и запуск с кодом 0 без вывода уводит проверку по ложному
// следу. Замер на раннере Windows до правки: 242 запуска из 2880 кончились раньше, чем Keeper дочитал вывод, 11 из них — без единого байта.
func TestShellConcurrentRunsKeepOutput(t *testing.T) {
	s, _ := shellStand(t)
	for range runtime.NumCPU() {
		burn := exec.Command(self(), "burn")
		if err := burn.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { burn.Process.Kill(); burn.Wait() })
	}
	const rounds, batch = 6, 12
	defer func() {
		if t.Failed() {
			t.Logf("строк run_end %d из %d: drained=true %d, drained=false %d", s.n("run_end"), rounds*batch, s.n("run_end", "drained", true), s.n("run_end", "drained", false))
		}
	}()
	for round := range rounds {
		want := map[string]bool{}
		for i := range batch {
			word := fmt.Sprintf("слово-%d-%d", round, i)
			want[word] = true
			m := map[string]any{"shell": "node", "wait": 600, "script": fmt.Sprintf("process.stdout.write(%q)", word)}
			m["type"], m["id"], m["from"], m["to"] = "shell.run", "q"+newID(), person, "@win"
			s.f.push(m)
		}
		for range batch {
			var r map[string]any
			select {
			case r = <-s.f.replies:
			case <-testLimit(t):
				t.Fatal("keeper не ответил на shell.run")
			}
			res := ran(t, r)
			out := fmt.Sprint(res["out"])
			if res["state"] != runDone || !want[out] || res["stdout"] != out {
				t.Fatalf("круг %d: запуск %v кончился %v с выводом %q (stdout %q) — ждал одно из слов круга", round, res["run"], res["state"], out, res["stdout"])
			}
			delete(want, out)
		}
	}
	// у запуска без фоновых детей вывод дочитан всегда: строка run_end пишется до ответа, ждать её не нужно
	if n := s.n("run_end", "drained", true); n != rounds*batch {
		t.Fatalf("строк run_end с drained=true %d из %d", n, rounds*batch)
	}
}

// Фоновый потомок скрипта держит его вывод: запуск кончается с выходом оболочки, её вывод в ответе есть, потомок жив.
func TestShellRunEndsWhileBackgroundChildHoldsOutput(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "wait": 600, "script": me() + " kid 1 false &\necho after\n"}))
	if r["state"] != runDone || r["stdout"] != "after\n" {
		t.Fatalf("запуск с фоновым потомком: %v", r)
	}
	s.until("фоновый потомок назвал себя", func() bool { return len(s.f.kids()) == 1 })
	kid, _ := os.FindProcess(s.f.kids()[0])
	if err := kid.Kill(); err != nil {
		t.Fatalf("фоновый потомок не пережил конец запуска: %v", err)
	}
	gone(t, "фоновый потомок", s.f.kids()[0])
	if s.n("run_end", "drained", false) != 1 {
		t.Fatalf("строка run_end запуска с фоновым потомком: drained=false %d", s.n("run_end", "drained", false))
	}
}

// Вывод дочитан и срок ожидания вышел разом — запуск назван дочитанным: строка журнала не говорит о потерянном хвосте, которого нет.
func TestOutDrainedPrefersDrainedWhenBothReady(t *testing.T) {
	drained, cut, limit := make(chan struct{}), make(chan struct{}), make(chan time.Time)
	close(drained)
	close(cut)
	close(limit)
	for i := range 200 {
		if !outDrained(drained, cut, limit) {
			t.Fatalf("проход %d: вывод дочитан, а назван недочитанным", i)
		}
	}
	if outDrained(make(chan struct{}), cut, nil) || outDrained(make(chan struct{}), nil, limit) {
		t.Fatal("вывод не дочитан, а назван дочитанным")
	}
}

// Срок дочитки вывода заводится после конца оболочки: конец на Windows сам ждёт до outDrain, и срок, заведённый до него, вышел бы раньше
// дочитки. Вывод дочитан за срок — запуск не назван ждущим вывода; не дочитан, а держать его некому — назван и ждёт до снятия.
func TestOutEndStartsLimitAfterEnd(t *testing.T) {
	ended, waits := false, 0
	end := func(free bool) func() bool { return func() bool { ended = true; return free } }
	limit := func() <-chan time.Time {
		if !ended {
			t.Fatal("срок дочитки заведён до конца оболочки")
		}
		return nil // срок не выходит: ожидание кончает только сам вывод
	}
	wait := func() { waits++ }
	drained, cut, late := make(chan struct{}), make(chan struct{}), make(chan time.Time)
	close(drained)
	close(cut)
	close(late)
	if !outEnd(end(true), limit, drained, nil, wait) || waits != 0 {
		t.Fatalf("вывод дочитан за срок: строк ожидания %d", waits)
	}
	ended = false
	expired := func() <-chan time.Time { limit(); return late }
	if outEnd(end(true), expired, make(chan struct{}), cut, wait) || waits != 1 {
		t.Fatalf("вывод не дочитан, держать некому: строк ожидания %d", waits)
	}
	if outEnd(end(false), expired, make(chan struct{}), nil, wait) || waits != 1 {
		t.Fatalf("вывод держат фоновые дети: строк ожидания %d", waits)
	}
}
