package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// lastLine — номер последней строки журнала Keeper стенда с этим msg; -1 — такой нет.
func (s *stand) lastLine(msg string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	at := -1
	for i, l := range s.lines {
		if l["msg"] == msg {
			at = i
		}
	}
	return at
}

// done — барьер актора: план флота взят ещё раз — всё, что Keeper брал до этого, исполнено до конца, ревизия названа.
func (s *stand) done() {
	s.t.Helper()
	s.planned()
	s.planned()
}

// keeperFile — файл, который Keeper стенда считает своим: его он сверяет с планом и подменяет.
func keeperFile(t *testing.T, body []byte) (string, tuning) {
	target := filepath.Join(t.TempDir(), binName("keeper"))
	os.WriteFile(target, body, 0o755)
	tn := fast
	tn.self = func() (string, error) { return target, nil }
	return target, tn
}

// План с частями, изменился только отпечаток Keeper: Keeper подменил себя, процесс Host тот же; новый Keeper называет свой отпечаток и
// исполненную ревизию.
func TestOnlyKeeperPrintChangedHostStays(t *testing.T) {
	s := newStand(t)
	was := []byte("прежний файл")
	_, tn := keeperFile(t, was)
	host := s.f.hostPart("h1", 1, "ok")
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k1", 0, was), host))
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	s.done()
	if kp, hp := partOf(k, "keeper"), hostPart(k); stateOf(k).Rev != 1 || kp.Print != "k1" || kp.State != "ready" || hp.Print != "h1" || hp.Build != 1 {
		t.Fatalf("части в ответе о состоянии: keeper %+v, host %+v", kp, hp)
	}
	h, _ := heldOf(s.home, "host")

	next, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(2, s.f.keeperPart("k2", 2, next), host))
	t.Setenv("KEEPER_TEST_VERSION", "2")
	s.f.push(map[string]any{"type": "plan.changed"})
	waitChan(t, "Keeper вышел после подмены", k.Done())
	asks := s.f.asksN()
	k2 := s.startWith(tn)
	s.until("новый Keeper видит Host и спросил план", func() bool { return running(k2, 1)() && s.f.asksN() > asks })
	s.done()
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || now.Start != h.Start || s.n("host_start") != 1 || s.n("host_stop") != 0 {
		t.Fatalf("правка Keeper тронула Host: был pid %d, стал %d; запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
	if kp, hp := partOf(k2, "keeper"), hostPart(k2); stateOf(k2).Rev != 2 || kp.Print != "k2" || hp.Print != "h1" || hp.State != "ready" {
		t.Fatalf("части после подмены: keeper %+v, host %+v", kp, hp)
	}
}

// План с частями: первым Keeper применяет себя — до подмены Host не скачан и не запущен; новый Keeper доводит Host по тому же плану с
// диска — ответ флота о плане ещё в пути; ссылку на архив новый Keeper просит по отпечатку.
func TestKeeperAppliesItselfFirst(t *testing.T) {
	s := newStand(t)
	_, tn := keeperFile(t, []byte("прежний файл"))
	next, _ := os.ReadFile(self())
	host := s.f.hostPart("h1", 1, "ok")
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k2", 2, next), host))
	t.Setenv("KEEPER_TEST_VERSION", "2")
	k := s.startWith(tn)
	waitChan(t, "Keeper вышел после подмены", k.Done())
	if _, ok := heldOf(s.home, "host"); ok || s.n("host_start") != 0 || s.f.linked(host["sha256"]) != 0 {
		t.Fatal("Host тронут раньше, чем Keeper применил себя: " + journalText(s.home))
	}
	var saved struct {
		Rev   int
		Parts []struct{ Name, Print string }
		Host  struct{ URL string }
	}
	b, _ := os.ReadFile(filepath.Join(s.home, "plan.json"))
	if json.Unmarshal(b, &saved) != nil || saved.Rev != 1 || len(saved.Parts) != 2 || saved.Host.URL != "" {
		t.Fatalf("plan.json — план целиком и без ссылок: %s", b)
	}

	release := s.f.holdPlan()
	asks := s.f.asksN()
	k2 := s.startWith(tn)
	s.until("новый Keeper довёл Host по плану с диска и спросил план", func() bool { return running(k2, 1)() && s.f.asksN() > asks })
	if s.n("plan", "trace", nil) != 1 || s.n("plan") != 2 {
		t.Fatal("Host доведён не планом с диска: " + journalText(s.home))
	}
	release()
	s.done()
	if stateOf(k2).Rev != 1 || s.f.linked(host["sha256"]) != 1 || hostPart(k2).Print != "h1" || partOf(k2, "keeper").Print != "k2" || s.n("keeper_exit") != 1 {
		t.Fatalf("после подмены: ссылок на архив Host %d, состояние %s", s.f.linked(host["sha256"]), k2.StateJSON())
	}
}

// План с частями, у Host тот же код и новая версия Node: проверка новым Node — раньше остановки, затем смена Host; архив кода не качается
// второй раз. Host получает готовые пути программ, держатель называет программы части в записи о процессе.
func TestOnlyNodeVersionChangedHostRestartsOnNewNode(t *testing.T) {
	s := newStand(t)
	me, _ := os.ReadFile(self())
	keeper := s.f.keeperPart("k1", 0, me)
	claude, agy, codex := s.f.program("claude", "2.3.1"), s.f.program("agy", "1.0.2"), s.f.program("codex", "0.1.7")
	node1, node2 := s.f.program("node", "24.1.0"), s.f.program("node", "24.2.0")
	s.f.setPlan(s.f.partsPlan(1, keeper, s.f.hostPart("h1", 1, "ok", node1, claude, agy, codex), node1, claude, agy, codex))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	at := func(name, version string) string {
		return filepath.Join(s.home, "programs", name, version, binName(name))
	}
	env := hostEnv(s.home)
	if !strings.HasSuffix(env["node"], at("node", "24.1.0")[len(s.home):]) || env["SB_CLAUDE"] != at("claude", "2.3.1") || env["SB_AGY"] != at("agy", "1.0.2") || env["SB_CODEX"] != at("codex", "0.1.7") || env["SB_BUILD"] != "1" || env["SB_BOOT"] == "" {
		t.Fatalf("окружение Host: %v", env)
	}
	h, _ := heldOf(s.home, "host")

	first := s.f.hostPart("h1", 1, "ok", node1, claude, agy, codex)
	host := s.f.hostPart("h1", 1, "ok", node2, claude, agy, codex)
	if first["sha256"] != host["sha256"] {
		t.Fatal("тот же код Host дал другой архив: вход теста не тот")
	}
	s.f.setPlan(s.f.partsPlan(2, keeper, host, node2, claude, agy, codex))
	s.done()
	now, _ := heldOf(s.home, "host")
	if now.Pid == h.Pid || s.n("host_start") != 2 || stateOf(k).Rev != 2 || !running(k, 1)() {
		t.Fatalf("новая версия Node не сменила Host: pid %d → %d", h.Pid, now.Pid)
	}
	if !strings.HasSuffix(hostEnv(s.home)["node"], at("node", "24.2.0")[len(s.home):]) {
		t.Fatalf("Host запущен не новым Node: %s", hostEnv(s.home)["node"])
	}
	if !s.f.saidWith("checked ") || !func() bool {
		s.f.mu.Lock()
		defer s.f.mu.Unlock()
		last := ""
		for _, w := range s.f.said {
			if strings.HasPrefix(w, "checked ") {
				last = w
			}
		}
		return strings.HasSuffix(last, at("node", "24.2.0")[len(s.home):])
	}() || s.lastLine("host_check") > s.lastLine("host_stop") {
		t.Fatalf("проверка новым Node — раньше остановки прежнего Host: проверка строкой %d, остановка %d", s.lastLine("host_check"), s.lastLine("host_stop"))
	}
	if s.f.got(host["sha256"].(string)) != 1 || s.f.linked(host["sha256"]) != 1 {
		t.Fatalf("тот же код Host скачан %d раз, ссылку просили %d раз", s.f.got(host["sha256"].(string)), s.f.linked(host["sha256"]))
	}
	named := map[string]string{}
	for _, p := range now.Programs {
		named[p.Name] = p.Version + " " + p.Path
	}
	if named["node"] != "24.2.0 "+at("node", "24.2.0") || named["claude"] != "2.3.1 "+at("claude", "2.3.1") {
		t.Fatalf("программы в записи о процессе Host: %v", named)
	}
}

// Программа с чужим содержимым: отпечаток не сошёлся — папки версии нет, на диске ничего не осталось, часть не тронута; причина — в
// состоянии и в журнале флота.
func TestAlienProgramLeavesPartAndNoVersionDir(t *testing.T) {
	s := newStand(t)
	me, _ := os.ReadFile(self())
	keeper := s.f.keeperPart("k1", 0, me)
	claude := s.f.program("claude", "2.3.1")
	s.f.setPlan(s.f.partsPlan(1, keeper, s.f.hostPart("h1", 1, "ok", claude), claude))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := heldOf(s.home, "host")

	alien := s.f.program("claude", "2.4.0")
	s.f.locked(func() { s.f.files[alien["sha256"].(string)] = tgz(map[string]string{binName("claude"): "чужое"}) })
	s.f.setPlan(s.f.partsPlan(2, keeper, s.f.hostPart("h1", 1, "ok", alien), alien))
	s.planned()
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "sha256") })
	var left []string
	es, _ := os.ReadDir(filepath.Join(s.home, "programs", "claude"))
	for _, e := range es {
		left = append(left, e.Name())
	}
	if len(left) != 1 || left[0] != "2.3.1" {
		t.Fatalf("в папке программы после чужого содержимого: %v", left)
	}
	now, _ := heldOf(s.home, "host")
	if p := hostPart(k); now.Pid != h.Pid || !alive(h.Pid) || p.State != "ready" || !strings.Contains(p.Why, "sha256") || s.n("host_stop") != 0 {
		t.Fatalf("часть тронута: pid %d → %d, состояние %+v", h.Pid, now.Pid, p)
	}
	s.done()
	if rev := stateOf(k).Rev; rev != 1 {
		t.Fatalf("ревизия плана, который не встал, названа исполненной: %d", rev)
	}
}

// Программа части не скачалась, Host ещё не работал: архив кода на диске, программы нет — тот же план ставит часть снова.
func TestSamePlanRetriesProgramThatDidNotLand(t *testing.T) {
	s := newStand(t)
	me, _ := os.ReadFile(self())
	node := s.f.program("node", "24.1.0")
	s.f.locked(func() { s.f.fileCode[node["sha256"].(string)] = 503 })
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k1", 0, me), s.f.hostPart("h1", 1, "ok", node), node))
	k := s.start()
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "download_failed") })
	s.done()
	if stateOf(k).Rev != 0 || s.n("host_start") != 0 {
		t.Fatalf("программа не скачалась, а Host запущен %d раз, ревизия %d", s.n("host_start"), stateOf(k).Rev)
	}
	s.f.locked(func() { delete(s.f.fileCode, node["sha256"].(string)) })
	s.done()
	if !running(k, 1)() || stateOf(k).Rev != 1 || s.n("host_start") != 1 {
		t.Fatalf("тот же план не поставил часть снова: %s", k.StateJSON())
	}
}

// Host новой ревизии запущен, но «готов» не сказал: ревизия не названа исполненной — ни сразу, ни когда тот же план пришёл снова.
func TestRevNotNamedWhileHostNotReady(t *testing.T) {
	s := newStand(t)
	me, _ := os.ReadFile(self())
	keeper := s.f.keeperPart("k1", 0, me)
	s.f.setPlan(s.f.partsPlan(1, keeper, s.f.hostPart("h1", 1, "ok")))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	s.done()
	s.f.setPlan(s.f.partsPlan(2, keeper, s.f.hostPart("h2", 2, "crash")))
	s.planned()
	s.until("Host сборки 2 не встал", func() bool { return hostPart(k).State == "failed" })
	s.done()
	if rev := stateOf(k).Rev; rev != 1 {
		t.Fatalf("ревизия плана, Host которого не готов, названа исполненной: %d (%s)", rev, k.StateJSON())
	}
}

// Файл Keeper из плана не встал: остальные части этот Keeper не трогает — Host прежний, ревизия не названа исполненной; свой отпечаток
// Keeper называет прежний, рядом — причина.
func TestFailedSelfUpdateLeavesOtherParts(t *testing.T) {
	s := newStand(t)
	was := []byte("прежний файл")
	_, tn := keeperFile(t, was)
	s.f.setPlan(s.f.partsPlan(1, s.f.keeperPart("k1", 0, was), s.f.hostPart("h1", 1, "ok")))
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	s.done()
	h, _ := heldOf(s.home, "host")

	next, _ := os.ReadFile(self())
	s.f.setPlan(s.f.partsPlan(2, s.f.keeperPart("k2", 2, next), s.f.hostPart("h2", 2, "ok")))
	t.Setenv("KEEPER_TEST_VERSION", "7") // новый файл назовёт не ту сборку: проверка не пройдёт
	s.planned()
	s.until("keeper.failed в журнале флота", func() bool { return s.f.ledgerHas("keeper.failed", "check_failed") })
	s.done()
	now, _ := heldOf(s.home, "host")
	kp, hp := partOf(k, "keeper"), hostPart(k)
	if now.Pid != h.Pid || hp.Print != "h1" || s.n("host_start") != 1 || s.n("host_stop") != 0 {
		t.Fatalf("Host тронут Keeper, который себя не подменил: pid %d → %d, часть %+v", h.Pid, now.Pid, hp)
	}
	if stateOf(k).Rev != 1 || kp.Print != "k1" || !strings.Contains(kp.Why, "check_failed") {
		t.Fatalf("после отказа подмены: ревизия %d, часть keeper %+v", stateOf(k).Rev, kp)
	}
}
