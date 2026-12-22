package main

// Чистка «кто называет — тот держит» для папок сборок, поле parts в вопросе о плане и отложенное из шага «Keeper читает части».
import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func buildDir(home string, build string) string { return filepath.Join(home, "host", build) }

// Папку сборки держит запись о живом процессе, которая называет файл внутри неё; никто не называет — папка убрана той же сменой.
func TestBuildFolderStaysWhileLiveRecordNamesFileInside(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", map[string]string{"node_modules/claude": "claude"}))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, exited := sessionNaming(t, s.home, filepath.Join(buildDir(s.home, "1"), "node_modules", "claude"))
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.done()
	if !running(k, 2)() || !isFile(buildDir(s.home, "1")) || !alive(h.Pid) {
		t.Fatal("папка сборки, файл которой называет запись о живом процессе, удалена: " + journalText(s.home))
	}
	o, _ := attachHeld(t, h)
	writeFrame(o.c, 'c', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("процесс сессии не отдал выход")
	}
	o.c.Close()
	waitChan(t, "держатель сессии вышел", exited)
	s.done()
	if isFile(buildDir(s.home, "1")) || !isFile(buildDir(s.home, "2")) || s.n("cleanup", "builds", 2, "programs", 2, "removed", 1, "held", 3) == 0 {
		t.Fatal("папка сборки, которую никто не называет, осталась — или убрана папка сборки плана: " + journalText(s.home))
	}
}

// Запись о живом процессе сессии называет одного держателя: её писал запуск Host, который программу сессии ещё не называл, — чью папку
// держит процесс, неизвестно, не удаляется ничего; причина — строкой журнала.
//
// Прежняя форма: запись сессии без её программы. Уйдёт вместе с кодом перехода.
func TestSessionRecordNamingOnlyHolderKeepsEverything(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := holdApp(t, s.home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.done()
	if !running(k, 2)() || !isFile(buildDir(s.home, "1")) || !alive(h.Pid) || !s.line("cleanup_held", "не называет программу сессии") {
		t.Fatal("при записи сессии без программы сессии папка прежней сборки удалена: " + journalText(s.home))
	}
}

// Keeper называет в вопросе о плане, что читает части.
func TestPlanQuestionSaysKeeperReadsParts(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	s.f.mu.Lock()
	ask := s.f.asks[0]
	s.f.mu.Unlock()
	if ask["parts"] != true {
		t.Fatalf("вопрос о плане без поля parts: %v", ask)
	}
}

// «Готов» после предела: ревизия плана названа исполненной в тот же момент, нового исполнения плана для этого не нужно.
func TestLateReadyNamesRevision(t *testing.T) {
	s := newStand(t)
	release := s.f.gate("late")
	me, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(3, s.f.keeperPart("k1", 0, me), s.f.hostPart("h1", 1, "late")))
	tn := fast
	tn.ready = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("failed без «готов»", func() bool { return hostPart(k).State == "failed" && s.f.saidHas("late") })
	if rev := stateOf(k).Rev; rev != 0 {
		t.Fatalf("ревизия названа до «готов»: %d", rev)
	}
	asks := s.f.asksN()
	release()
	s.until("ready после позднего «готов»", partIs(k, "ready"))
	if rev := stateOf(k).Rev; rev != 3 || s.f.asksN() != asks {
		t.Fatalf("после позднего «готов» ревизия %d, вопросов о плане %d → %d", rev, asks, s.f.asksN())
	}
}

// План с частями с диска, связи с флотом нет, архива и программы на диске нет: ссылку спросить не у кого — это не сбой, Keeper ждёт план флота.
func TestPartsPlanFromDiskWithoutFleetWaits(t *testing.T) {
	s := newStand(t)
	plan := `{"build":5,"host":{"sha256":"aa"},"keeper":{"sha256":"` + selfSha() + `"},"rev":2,"parts":[` +
		`{"name":"keeper","print":"k1","build":0,"file":"k","sha256":"` + selfSha() + `","size":1,"needs":[]},` +
		`{"name":"host","print":"h5","build":5,"file":"h","sha256":"aa","size":1,"needs":[]}]}`
	os.WriteFile(filepath.Join(s.home, "plan.json"), []byte(plan), 0o600)
	s.conf("http://127.0.0.1:1") // флота нет
	k := s.start()
	s.until("план с диска разобран", func() bool { return s.n("plan_waits", "build", 5) > 0 || s.n("host_failed") > 0 })
	k.Stop()
	if v := stateOf(k); v.Host.State != "stopped" || v.Rev != 0 || s.n("host_failed")+s.n("keeper_failed")+s.n("ledger") != 0 {
		t.Fatalf("план с частями без связи записан сбоем: состояние %+v: %s", v.Host, journalText(s.home))
	}
}

// Ревизия и отпечаток своего кода живут в памяти Keeper: после перезапуска на плане, файл Keeper которого не встаёт, он не называет ни
// ревизии, ни отпечатка — называется только исполненное этим запуском.
func TestRevisionAndPrintAreOnlyOfThisRun(t *testing.T) {
	s := newStand(t)
	was := []byte("прежний файл")
	_, tn := keeperFile(t, was)
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k1", 0, was), s.f.hostPart("h1", 1, "ok")))
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	s.done()
	next, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(2, s.f.keeperPart("k2", 2, next), s.f.hostPart("h1", 1, "ok")))
	t.Setenv("KEEPER_TEST_VERSION", "7") // новый файл назовёт не ту сборку: проверка не пройдёт
	s.done()
	if kp := partOf(k, "keeper"); stateOf(k).Rev != 1 || kp.Print != "k1" {
		t.Fatalf("до перезапуска: ревизия %d, часть keeper %+v", stateOf(k).Rev, kp)
	}
	k.Stop()
	asks := s.f.asksN()
	k2 := s.startWith(tn)
	s.until("новый Keeper видит Host и спросил план", func() bool { return running(k2, 1)() && s.f.asksN() > asks })
	s.done()
	if kp := partOf(k2, "keeper"); stateOf(k2).Rev != 0 || kp.Print != "" || !strings.Contains(kp.Why, "check_failed") {
		t.Fatalf("после перезапуска на том же отказе: ревизия %d, часть keeper %+v", stateOf(k2).Rev, kp)
	}
}

// Файл Keeper плана не встал, а Host не работает: остальные части этот Keeper не трогает — Host не поднят, и это названо прямо в
// журнале машины и в журнале флота.
func TestHostDownIsNamedWhenKeeperFileOfPlanFails(t *testing.T) {
	s := newStand(t)
	_, tn := keeperFile(t, []byte("прежний файл"))
	next, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k2", 2, next), s.f.hostPart("h1", 1, "ok")))
	t.Setenv("KEEPER_TEST_VERSION", "7")
	k := s.startWith(tn)
	s.until("host.failed в журнале флота", func() bool {
		return s.f.ledgerHas("host.failed", "Host не поднят: файл Keeper плана не встал")
	})
	if _, ok := heldOf(s.home, "host"); ok || s.n("host_start") != 0 || !s.line("host_down", "check_failed") || stateOf(k).Rev != 0 {
		t.Fatal("Host тронут Keeper, файл которого не встал: " + journalText(s.home))
	}
}

// Файл Keeper прежнего плана не встал; новый план своего файла Keeper не называет — исход прежнего к нему не относится: Host встал,
// ревизия нового плана названа исполненной.
func TestFailedKeeperFileOfEarlierPlanDoesNotHoldNextRevision(t *testing.T) {
	s := newStand(t)
	was := []byte("прежний файл")
	_, tn := keeperFile(t, was)
	next, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k2", 2, next), s.f.hostPart("h1", 1, "ok")))
	t.Setenv("KEEPER_TEST_VERSION", "7") // новый файл назовёт не ту сборку: проверка не пройдёт
	k := s.startWith(tn)
	s.until("keeper.failed в журнале флота", func() bool { return s.f.ledgerHas("keeper.failed", "check_failed") })
	host := s.f.hostPart("h1", 1, "ok")
	p := s.f.partsPlan(2, s.f.keeperPart("k1", 0, was), host)
	p["parts"] = []any{host}
	s.f.setPlan(p)
	s.done()
	if kp := partOf(k, "keeper"); stateOf(k).Rev != 2 || kp.Why != "" || !running(k, 1)() {
		t.Fatalf("план без части keeper: ревизия %d, часть keeper %+v: %s", stateOf(k).Rev, kp, journalText(s.home))
	}
}
