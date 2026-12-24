package main

// Функции Keeper, у которых не было теста через его входы: ответ о состоянии на каждом шаге части, негодный архив сборки, папка флота без
// плана и без адреса, выход части без хозяина, пределы скриптов.
import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// hostWords — слова ответа keeper.state о Host: прежнее поле host и состояние части.
func (s *stand) hostWords() string {
	s.t.Helper()
	res := s.f.ask(map[string]any{"type": "keeper.state", "id": testID()})["result"].(map[string]any)
	for _, p := range res["parts"].([]any) {
		if m := p.(map[string]any); m["name"] == "host" {
			return fmt.Sprintf("%v %v", res["host"].(map[string]any)["state"], m["state"])
		}
	}
	s.t.Fatalf("в ответе о состоянии нет части host: %v", res)
	return ""
}

// Состояние части — слово договора на каждом шаге цепочки, прежнее поле host — слово, выведенное из него: его читают страницы и выкладка.
func TestStateWordsOnEveryStep(t *testing.T) {
	s := newStand(t)
	file, ready := s.f.holdFile("host-1.tgz"), s.f.gate("late")
	k := s.start()
	want := func(step, words string) {
		t.Helper()
		if got := s.hostWords(); got != words {
			t.Fatalf("%s: в ответе «%s», ждали «%s»", step, got, words)
		}
	}
	s.until("плана нет", func() bool { return s.n("plan_none") > 0 })
	want("плана нет", "stopped none")
	s.f.setPlan(s.f.hostPlan(1, "late", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Keeper пришёл за архивом", func() bool { return s.f.got("host-1.tgz") == 1 })
	want("сборка качается", "updating installing")
	file()
	s.until("Host запущен и молчит", func() bool { return s.f.saidHas("late") && hostPart(k).State != "installing" })
	want("запущен, «готов» не сказал", "updating started")
	ready()
	s.until("Host готов", partIs(k, "ready"))
	want("готов", "running ready")
	s.f.setPlan(s.f.hostPlan(2, "deaf", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Host сборки 2 готов", running(k, 2))
	s.f.setPlan(s.f.hostPlan(3, "crash", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("глухой Host останавливается", partIs(k, "stopping"))
	want("прежний останавливается", "updating stopping")
	h, _ := heldOf(s.home, "host")
	killPid(h.Pid)
	s.until("Host сборки 3 упал дважды", func() bool { return s.n("host_failed") > 0 })
	want("упал дважды", "failed failed")
}

// Архив сборки с путём наружу или с символьной ссылкой не ставится: причина — в журнале флота, вне папки сборки ничего, папки сборки нет.
func TestArchiveWithAlienEntriesIsRefused(t *testing.T) {
	link := func() []byte {
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		tw := tar.NewWriter(zw)
		tw.WriteHeader(&tar.Header{Name: "src/main.ts", Linkname: "/etc/passwd", Typeflag: tar.TypeSymlink})
		tw.Close()
		zw.Close()
		return buf.Bytes()
	}()
	for name, c := range map[string]struct {
		archive []byte
		word    string
	}{
		"путь наружу":       {tgz(map[string]string{"../evil.txt": "x", "src/main.ts": "ok\n"}), "путь вне папки"},
		"символьная ссылка": {link, "только файлы и папки"},
	} {
		t.Run(name, func(t *testing.T) {
			s := newStand(t)
			p := s.f.hostPlan(1, "ok", nil)
			for k, v := range s.f.put(c.archive) {
				planPart(p, "host")[k] = v
			}
			s.f.setPlan(p)
			k := s.start()
			s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", c.word) })
			es, _ := os.ReadDir(filepath.Join(s.home, "host"))
			if len(es) != 0 || hostPart(k).State != "failed" || s.n("host_start") != 0 {
				t.Fatalf("после негодного архива в папке части: %v, состояние %+v", es, stateOf(k))
			}
		})
	}
}

// plan.json не читается: причина — строкой журнала, Keeper стартует и исполняет план флота.
func TestBrokenPlanFileWaitsForFleetPlan(t *testing.T) {
	s := newStand(t)
	os.WriteFile(filepath.Join(s.home, "plan.json"), []byte("{"), 0o600)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host плана флота работает", running(k, 1))
	if !s.line("plan", "plan.json не прочитан") {
		t.Fatal("о негодном plan.json строки нет: " + journalText(s.home))
	}
}

// Адреса флота или пропуска в папке нет: Keeper к флоту не стучится, причина — строкой журнала, сохранённый план исполнен.
func TestWithoutPassOrAddressRunsSavedPlan(t *testing.T) {
	for name, spoil := range map[string]func(s *stand){
		"нет пропуска": func(s *stand) { os.Remove(filepath.Join(s.home, "machine.key")) },
		"нет адреса":   func(s *stand) { s.conf("") },
	} {
		t.Run(name, func(t *testing.T) {
			s := newStand(t)
			s.f.setPlan(s.f.hostPlan(1, "ok", nil))
			k := s.start()
			s.until("Host сборки 1 работает", running(k, 1))
			k.Stop()
			killHolders(s.home)
			knocks, asks := s.f.hellosN(), s.f.asksN()
			spoil(s)
			k = s.start()
			s.until("Host сборки 1 поднят с диска", func() bool { return s.n("host_start") == 2 && running(k, 1)() })
			s.until("связь остановлена", func() bool { return s.n("link_stopped") > 0 })
			if s.f.hellosN() != knocks || s.f.asksN() != asks || !s.line("link_stopped", "нет адреса флота") {
				t.Fatalf("без пропуска или адреса: подключений %d, вопросов %d: %s", s.f.hellosN()-knocks, s.f.asksN()-asks, journalText(s.home))
			}
		})
	}
}

// Host вышел, пока Keeper не было, и прежний Keeper записал курсор за выходом, а подтвердить не успел: новый Keeper подтверждает выход —
// держатель уходит — и поднимает Host заново.
func TestExitSavedButNotAckedIsConfirmedAndHostRaised(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	k.Stop()
	h, _ := heldOf(s.home, "host")
	killPid(h.Pid)
	o, _ := attachHeld(t, h)
	o.quiet = true
	_, exit := o.read("")
	o.c.Close()
	if exit == nil {
		t.Fatal("держатель не отдал выход Host")
	}
	s.savedParts(func(parts map[string]map[string]any) { parts["host"]["seen"] = exit.Seq })
	k = s.start()
	s.until("Host поднят заново", func() bool { return s.n("host_start") == 2 && running(k, 1)() })
	gone(t, "держатель вышедшего Host", h.Holder)
	if now, _ := heldOf(s.home, "host"); now.Holder == h.Holder || s.n("host_failed") != 0 {
		t.Fatalf("после выхода без подтверждения: запись %+v, сбоев %d", now, s.n("host_failed"))
	}
}

// Скрипт без названной оболочки идёт в bash, в Windows — в PowerShell; «~» — папка пользователя; незнакомая оболочка — отказ no_shell со списком тех, что есть.
func TestShellDefaultsAndUnknownShell(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"script": "echo hi", "cwd": "~", "wait": 600}))
	if r["state"] != "done" || strings.TrimSpace(fmt.Sprint(r["out"])) != "hi" {
		t.Fatalf("запуск без названной оболочки (%s): %v", runtime.GOOS, r)
	}
	no, own := s.shellAsk("shell.run", person, map[string]any{"shell": "zsh9", "script": "true"}), "bash"
	if onWindows {
		own = "powershell"
	}
	refusedWith(t, no, "no_shell")
	if _, have, _ := strings.Cut(fmt.Sprint(no["why"]), "есть: "); !strings.Contains(have, own) {
		t.Fatalf("отказ не назвал оболочки машины: %v", no["why"])
	}
}

// Пределы ответа: от вывода — последние 200 000 знаков, файл больше 256 КиБ — именем и размером без содержимого. Конец запуска, которого
// человек не ждал, сообщением не уходит: сообщение — только сессии.
func TestShellLimitsOfAnswer(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "wait": 600,
		"script": "printf начало\nhead -c 250000 /dev/zero | tr '\\0' x\nhead -c 300000 /dev/zero > \"$SB_OUT/big\"\nprintf ok > \"$SB_OUT/small\"\n"}))
	if out := fmt.Sprint(r["out"]); r["state"] != "done" || len(out) != 200_000 || strings.Trim(out, "x") != "" {
		t.Fatalf("вывод больше предела: состояние %v, знаков %d", r["state"], len(out))
	}
	files := map[string]string{}
	for _, f := range r["files"].([]any) {
		m := f.(map[string]any)
		files[fmt.Sprint(m["name"])] = fmt.Sprintf("%v %v", m["size"], m["base64"])
	}
	if len(files) != 2 || files["big"] != "300000 <nil>" || files["small"] != "2 b2s=" {
		t.Fatalf("файлы в ответе: %v", files)
	}
	r = ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": "true"}))
	s.until("запуск кончился", func() bool { return s.n("run_end", "run", r["run"]) == 1 })
	s.f.ask(map[string]any{"type": "keeper.state", "id": testID()})
	s.f.mu.Lock()
	defer s.f.mu.Unlock()
	if len(s.f.notices) != 0 {
		t.Fatalf("о запуске человека ушли сообщения: %v", s.f.notices)
	}
}
