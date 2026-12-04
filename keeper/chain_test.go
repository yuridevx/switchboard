package main

// Эталоны цепочки смены Host (шаг 2 потока 2): проверка новой раньше остановки прежней; скачивание потоком — предел на простой, несошедшийся
// файл на диске не остаётся; новый Host — только после подтверждённого выхода прежнего (карточка keeper-keeper-1); состояние части — одно
// слово из закрытого списка (keeper-keeper-3). Тест ждёт события стенда; срок, который проверяется, задаёт сам.
import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// at — номер первой строки журнала Keeper с этим msg и полями kv; -1 — такой нет.
func (s *stand) at(msg string, kv ...any) int {
	s.mu.Lock()
	defer s.mu.Unlock()
next:
	for i, l := range s.lines {
		if l["msg"] != msg {
			continue
		}
		for j := 0; j+1 < len(kv); j += 2 {
			if l[kv[j].(string)] != nil && toText(l[kv[j].(string)]) == toText(kv[j+1]) {
				continue
			}
			continue next
		}
		return i
	}
	return -1
}

func toText(v any) string { b, _ := json.Marshal(v); return string(b) }

// Смена сборки: строка проверки новой — раньше строки остановки прежней; проверка шла с окружением запуска.
func TestNewBuildIsCheckedBeforeOldStops(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Host сборки 2 готов", running(k, 2))
	check, stop, start := s.at("host_check", "build", 2), s.at("host_stop", "build", 1), s.at("host_start", "build", 2)
	if check < 0 || stop < 0 || !(check < stop && stop < start) {
		t.Fatalf("порядок цепочки: проверка %d, остановка %d, запуск %d", check, stop, start)
	}
}

// Проверка новой сборки не ответила за предел: прежний Host — тот же процесс — работает дальше. Предел — вход теста.
func TestSilentCheckKeepsOldHost(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	old, _ := heldOf(s.home, "host")
	k.Stop()
	// короткий предел проверки — у Keeper, который годную сборку 1 уже не проверяет: он подключается к её Host
	tn := fast
	tn.check = 300 * time.Millisecond
	k = s.startWith(tn)
	s.until("новый Keeper видит Host, план спрошен", func() bool { return hostPart(k).State == "ready" && s.f.asksN() == 2 })
	s.planned() // барьер: сохранённый план и план флота исполнены
	s.f.setPlan(s.f.hostPlan(2, "mutecheck", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("сбой проверки в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "не ответила") })
	if p := hostPart(k); p.State != "ready" || p.Pid != old.Pid || !alive(old.Pid) || s.n("host_stop") != 0 {
		t.Fatalf("прежний Host тронут: %+v", stateOf(k))
	}
}

// Отпечаток архива не сошёлся: на диске не осталось ни архива, ни папки сборки.
func TestHashMismatchLeavesNothingOnDisk(t *testing.T) {
	s := newStand(t)
	p := s.f.hostPlan(2, "ok", nil)
	s.f.spoil(planPart(p, "host"))
	s.f.setPlan(p)
	k := s.start()
	s.until("сбой в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "sha256") })
	es, _ := os.ReadDir(filepath.Join(s.home, "host"))
	if len(es) != 0 || hostPart(k).State != "failed" {
		t.Fatalf("после несошедшегося отпечатка на диске: %v, состояние %+v", es, stateOf(k))
	}
}

// Поток скачивания стоит дольше предела простоя: сбой словом, на диске ничего. Предел — вход теста.
func TestStalledDownloadFailsByIdleLimit(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.holdFile("host-2.tgz")
	tn := fast
	tn.download = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("сбой в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "поток стоял") })
	es, _ := os.ReadDir(filepath.Join(s.home, "host"))
	if len(es) != 0 || hostPart(k).State != "failed" || s.n("host_start") != 0 {
		t.Fatalf("после простоя потока на диске: %v, состояние %+v", es, stateOf(k))
	}
}

// Второй хозяин вытеснил Keeper у держателя Host: связь оборвалась без кадра выхода, процесс Host жив — failed со словом, второго Host
// нет; запрос перезапуска в этом состоянии тоже отказывает словом.
func TestEvictedKeeperDoesNotStartSecondHost(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	tn := fast
	tn.stop = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	h, _ := heldOf(s.home, "host")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	s.until("failed: выход не подтверждён", func() bool { return s.n("host_failed") == 1 })
	if p := hostPart(k); p.State != "failed" || !strings.Contains(p.Why, "выход Host не подтверждён") || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("после вытеснения: %+v, запусков %d", stateOf(k), s.n("host_start"))
	}
	s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q1"})
	s.until("запрос перезапуска отказал", func() bool { return s.n("host_failed") == 2 })
	now, _ := heldOf(s.home, "host")
	if p := hostPart(k); p.State != "failed" || !strings.Contains(p.Why, "выход Host не подтверждён") || now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("после запроса перезапуска: %+v, запусков %d", stateOf(k), s.n("host_start"))
	}
}

// То же во время смены сборки, после «закрой ввод»: прежний Host не вышел, а связь с его держателем оборвалась — новый не запущен.
func TestEvictedDuringSwapDoesNotStartSecondHost(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "deaf", nil))
	tn := fast
	tn.stop = 3 * time.Second
	k := s.startWith(tn)
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	h, _ := heldOf(s.home, "host")
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("прежний Host останавливается", partIs(k, "stopping"))
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	s.until("failed: выход не подтверждён", partIs(k, "failed"))
	if p := hostPart(k); !strings.Contains(p.Why, "выход Host не подтверждён") || p.Build != 1 || !alive(h.Pid) || s.n("host_start") != 1 || s.n("stop_late") != 0 {
		t.Fatalf("после вытеснения при смене: %+v, запусков %d", stateOf(k), s.n("host_start"))
	}
	// Host жив, а Keeper его держателя не ведёт: чистка в конце плана не удаляет ничего
	s.until("чистка названа", func() bool { return s.line("cleanup_held", "сборки Keeper не знает") })
	if !fileExists(filepath.Join(s.home, "host", "1")) || s.n("cleanup") != 1 { // одна чистка — первого плана
		t.Fatal("чистка прошла при живом Host, которого Keeper не ведёт: " + journalText(s.home))
	}
}

// Держателя нет, а процесс под номером Host из его записи жив: выход не подтверждён — failed, второго Host нет, процесс не тронут.
func TestLiveHostWithoutHolderIsNotReplaced(t *testing.T) {
	s := newStand(t)
	tn := fast
	tn.stop = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("плана нет", func() bool { return s.n("plan_none") > 0 })
	live := exec.Command(self(), "kid", "1", "false")
	dead := exec.Command(self(), "version")
	if live.Start() != nil || dead.Run() != nil {
		t.Fatal("процессы стенда не запущены")
	}
	t.Cleanup(func() { live.Process.Kill(); live.Wait() })
	rec := wire.WireProcRecord{Id: "host", Owner: "keeper", Proto: wire.WireHoldProto, Holder: int64(dead.Process.Pid), Pid: int64(live.Process.Pid),
		Start: 1796300000000, Boot: hold.Boot(), Port: 1, Key: "00", Programs: []wire.WireProcRecordProgramsItem{}}
	fakeRecord(t, s.home, "host.json", rec)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("failed: выход не подтверждён", partIs(k, "failed"))
	if p := hostPart(k); !strings.Contains(p.Why, "выход Host не подтверждён") || !alive(live.Process.Pid) || s.n("host_start") != 0 || s.f.saidHas("env") {
		t.Fatalf("при живом процессе без держателя: %+v, запусков %d", stateOf(k), s.n("host_start"))
	}
}

// Штатный перезапуск: выход Host подтверждён, а его держатель ещё не убрал свою запись — Keeper ждёт выхода держателя, сбоя нет, Host один.
func TestLeavingHolderIsAwaitedNotFailed(t *testing.T) {
	s := newStand(t)
	t.Setenv("KEEPER_TEST_SAID", s.f.srv.URL+"/said")
	t.Setenv("KEEPER_TEST_PROBE", "leave")
	release := s.f.gate("leave")
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	old, _ := heldOf(s.home, "host")
	s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q1"})
	s.until("держатель прежнего Host уходит", func() bool { return s.f.saidWith("leave") })
	gone(t, "прежний Host", old.Pid)
	if now, _ := heldOf(s.home, "host"); now.Holder != old.Holder || hostPart(k).State != "stopping" || s.n("host_start") != 1 {
		t.Fatalf("Keeper не ждёт уходящего держателя: запись %+v, состояние %+v", now, stateOf(k))
	}
	release()
	s.until("Host запущен заново", func() bool { return s.n("host_restart") > 0 })
	now, _ := heldOf(s.home, "host")
	if !running(k, 1)() || now.Holder == old.Holder || s.n("host_start") != 2 || s.n("host_failed") != 0 {
		t.Fatalf("после ухода держателя: запись %+v, запусков %d, сбоев %d", now, s.n("host_start"), s.n("host_failed"))
	}
}

// osSilent — рычаг «ОС не отвечает, вышел ли процесс»: на вопрос о процессе, который назвал тест, Keeper получает отказ ОС со словом и
// кодом; asked — сколько раз он о нём спросил. Об остальных процессах отвечает ОС. Молчит ОС об одном процессе — названном последним:
// номер вышедшего процесса Windows отдаёт новому, и прежний номер в списке заглушил бы вопрос о живом держателе следующих кругов.
func osSilent(t *testing.T) (silent func(pid int64), asked func() int) {
	var mu sync.Mutex
	mute, n, real := 0, 0, osGone
	osGone = func(pid int, d time.Duration) (bool, error) {
		mu.Lock()
		quiet := pid == mute
		if quiet {
			n++
		}
		mu.Unlock()
		if !quiet {
			return real(pid, d)
		}
		return false, fmt.Errorf("OpenProcess(pid %d): Access is denied. (код ОС 5)", pid)
	}
	t.Cleanup(func() { osGone = real })
	return func(pid int64) { mu.Lock(); mute = int(pid); mu.Unlock() }, func() int { mu.Lock(); defer mu.Unlock(); return n }
}

// Часть остановлена, кадр выхода получен, запись её держателя ещё на диске: выход подтверждён держателем — об этом процессе ОС не
// спрашивают, и её отказ ответить запуску не мешает. Двадцать перезапусков подряд — двадцать запусков, сбоев нет.
func TestExitFrameConfirmsExitWithoutAskingOS(t *testing.T) {
	s := newStand(t)
	t.Setenv("KEEPER_TEST_SAID", s.f.srv.URL+"/said")
	t.Setenv("KEEPER_TEST_PROBE", "leave")
	silent, asked := osSilent(t)
	leaving := func() (n int) {
		s.f.locked(func() {
			for _, w := range s.f.said {
				if strings.HasPrefix(w, "leave") {
					n++
				}
			}
		})
		return n
	}
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	const rounds = 20
	for i := 1; i <= rounds; i++ {
		old, _ := heldOf(s.home, "host")
		silent(old.Pid)
		release := s.f.gate("leave")
		s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": fmt.Sprintf("q%d", i)})
		s.until("держатель прежнего Host отдал выход и стоит перед уборкой записи", func() bool { return leaving() == i })
		if now, _ := heldOf(s.home, "host"); now.Holder != old.Holder {
			t.Fatalf("круг %d: записи уходящего держателя нет на диске: %+v", i, now)
		}
		release()
		s.until("Host запущен заново", func() bool {
			if s.n("host_failed") != 0 { // сбой перезапуска — событие: до срока пакета его не ждём
				t.Fatalf("круг %d: перезапуск не прошёл: %s", i, journalText(s.home))
			}
			return s.n("host_start") == i+1 && running(k, 1)()
		})
	}
	if s.n("host_failed") != 0 || asked() != 0 {
		t.Fatalf("после %d перезапусков: сбоев %d, вопросов ОС о вышедшем процессе %d: %s", rounds, s.n("host_failed"), asked(), journalText(s.home))
	}
}

// Кадра выхода нет, а ОС не отвечает, вышел ли процесс записи: это не «жив» и не «вышел» — failed со словом и кодом ошибки ОС, второго
// процесса части нет.
func TestSilentOSIsRefusedWithItsWord(t *testing.T) {
	s := newStand(t)
	silent, asked := osSilent(t)
	k := s.start()
	s.until("плана нет", func() bool { return s.n("plan_none") > 0 })
	dead := exec.Command(self(), "version")
	if dead.Run() != nil {
		t.Fatal("процесс стенда не запущен")
	}
	rec := wire.WireProcRecord{Id: "host", Owner: "keeper", Proto: wire.WireHoldProto, Holder: int64(dead.Process.Pid), Pid: int64(dead.Process.Pid),
		Start: 1796300000000, Boot: hold.Boot(), Port: 1, Key: "00", Programs: []wire.WireProcRecordProgramsItem{}}
	silent(rec.Pid)
	fakeRecord(t, s.home, "host.json", rec)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("failed: выход не подтверждён", partIs(k, "failed"))
	if p := hostPart(k); !strings.Contains(p.Why, "ОС не ответила, вышел ли он") || !strings.Contains(p.Why, "код ОС 5") || asked() != 1 || s.n("host_start") != 0 {
		t.Fatalf("при молчании ОС: %+v, вопросов %d, запусков %d", stateOf(k), asked(), s.n("host_start"))
	}
}

// Состояние части — закрытый список слов договора; слово прежнего поля host выводится из него одной таблицей.
func TestPartStateWordTable(t *testing.T) {
	want := map[string]string{
		wire.WireMachinePartStateNone: "stopped", wire.WireMachinePartStateInstalling: "updating", wire.WireMachinePartStateStarted: "updating",
		wire.WireMachinePartStateReady: "running", wire.WireMachinePartStateStopping: "updating", wire.WireMachinePartStateFailed: "failed",
	}
	if len(hostWord) != len(want) || len(moves) != len(want) {
		t.Fatalf("состояний в таблицах: слов %d, переходов %d, в договоре %d", len(hostWord), len(moves), len(want))
	}
	for state, word := range want {
		if hostWord[state] != word {
			t.Fatalf("состояние %s: слово host %q, ждали %q", state, hostWord[state], word)
		}
		for _, to := range moves[state] {
			if _, ok := want[to]; !ok || to == state {
				t.Fatalf("переход %s → %s: не слово договора", state, to)
			}
		}
		k := &Keeper{parts: map[string]*part{"host": {name: "host", state: state}}}
		if s := k.State(); s.Host.State != word || len(s.Parts) != 2 || s.Parts[1].State != state || s.Parts[1].Name != "host" || s.Parts[0].Name != "keeper" {
			t.Fatalf("ответ о состоянии %s: %+v", state, s)
		}
	}
}

// Команда check нового файла Keeper читает папку флота: годная — ok и номер сборки; запись о частях не читается — отказ с именем файла.
func TestCheckReadsFleetFolder(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	k.Stop()
	if r := checkHome(s.home); !r.Ok || r.Build != buildNumber() {
		t.Fatalf("годная папка флота: %+v", r)
	}
	os.WriteFile(filepath.Join(s.home, "parts.json"), []byte(`{"host":[1]}`), 0o600)
	if r := checkHome(s.home); r.Ok || !strings.Contains(r.Why, "parts.json") {
		t.Fatalf("негодная запись о частях: %+v", r)
	}
}
