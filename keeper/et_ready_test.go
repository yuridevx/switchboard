package main

// Эталон «смена с „готов“» (поток 7, шаг 2 потока 2): проверка новой сборки до остановки прежней; падения считаются с запуска по плану или
// запросу, и «готов» счёт не сбрасывает; не «готов» за предел — сбой без снятия процесса. Утверждается наблюдаемое: ответ Keeper о
// состоянии, номера процессов, запросы флоту.
import (
	"strings"
	"testing"
	"time"
)

// Новая сборка не прошла проверку до запуска: прежний Host работает — процесс тот же, состояние ready; причина — у несостоявшейся сборки
// в журнале флота и в ответе о состоянии.
func TestBadCheckKeepsOldHost(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	old, _ := heldOf(s.home, "host")
	s.f.setPlan(s.f.hostPlan(2, "badcheck", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("сбой проверки в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "check_failed") })
	s.planned() // барьер: план сборки 2 исполнен до конца
	now, _ := heldOf(s.home, "host")
	v := stateOf(k)
	p := hostPart(k)
	if now.Pid != old.Pid || !alive(old.Pid) || p.State != "ready" || p.Build != 1 || p.Pid != old.Pid || v.Host.State != "running" || v.Plan != 2 ||
		!strings.Contains(p.Why, "Host 2") || hostEnv(s.home)["SB_BUILD"] != "1" {
		t.Fatalf("после негодной сборки: был pid %d, стал %d; состояние %+v", old.Pid, now.Pid, v)
	}
}

// Host сказал «готов» и упал — один перезапуск; поднятый после падения сказал «готов» и упал снова — failed, третьего запуска нет. Счёт
// начинается заново с запуска по запросу: «готов» его не сбрасывает.
func TestReadyDoesNotResetFallCount(t *testing.T) {
	s := newStand(t)
	var fall [4]func()
	for i := range fall {
		fall[i] = s.f.gate("fall " + string(rune('1'+i)))
	}
	s.f.setPlan(s.f.hostPlan(1, "fall", nil))
	k := s.start()
	up := func(n string) {
		t.Helper()
		s.until("запуск "+n+" сказал «готов»", func() bool { return s.f.saidHas("fall "+n) && hostPart(k).State == "ready" })
	}
	up("1")
	first := hostPart(k).Pid
	fall[0]()
	up("2")
	if p := hostPart(k); p.Pid == first || s.n("host_start") != 2 {
		t.Fatalf("после первого падения: pid был %d, стал %d, запусков %d", first, p.Pid, s.n("host_start"))
	}
	fall[1]()
	s.until("failed после второго падения", partIs(k, "failed"))
	s.until("сбой в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "второе падение") })
	s.planned() // барьер: актор взял всё, что ждало
	if s.n("host_start") != 2 || s.f.saidHas("fall 3") || stateOf(k).Host.State != "failed" {
		t.Fatalf("третий запуск после второго падения: запусков %d, состояние %+v", s.n("host_start"), stateOf(k))
	}
	// запуск по запросу — счёт заново: падение даёт один перезапуск, следующее — failed
	s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q1"})
	up("3")
	fall[2]()
	up("4")
	if s.n("host_start") != 4 {
		t.Fatalf("после запроса и падения запусков %d, ждали 4", s.n("host_start"))
	}
	fall[3]()
	s.until("failed после падения поднятого", func() bool { return hostPart(k).State == "failed" && s.n("host_failed") == 2 })
	if s.n("host_start") != 4 {
		t.Fatalf("запусков %d, ждали 4", s.n("host_start"))
	}
}

// Keeper сменился между падениями: признак «поднят после падения» лежит в записи Keeper о части — второе падение всё равно failed.
func TestFallCountSurvivesKeeperChange(t *testing.T) {
	s := newStand(t)
	one, two := s.f.gate("fall 1"), s.f.gate("fall 2")
	s.f.setPlan(s.f.hostPlan(1, "fall", nil))
	k := s.start()
	s.until("Host готов", func() bool { return s.f.saidHas("fall 1") && hostPart(k).State == "ready" })
	one()
	s.until("поднятый после падения готов", func() bool { return s.f.saidHas("fall 2") && hostPart(k).State == "ready" })
	raised := hostPart(k).Pid
	k.Stop()
	k2 := s.start()
	s.until("новый Keeper восстановил ready, план спрошен", func() bool { return hostPart(k2).State == "ready" && s.f.asksN() == 2 })
	if p := hostPart(k2); p.Pid != raised || s.n("host_start") != 2 {
		t.Fatalf("смена Keeper тронула Host: pid был %d, стал %d, запусков %d", raised, p.Pid, s.n("host_start"))
	}
	two()
	s.until("failed после второго падения", partIs(k2, "failed"))
	s.planned() // барьер: актор взял всё, что ждало
	if s.n("host_start") != 2 || s.f.saidHas("fall 3") {
		t.Fatalf("третий запуск после смены Keeper: запусков %d", s.n("host_start"))
	}
}

// Не «готов» за предел: failed и запись в журнале флота, процесс Keeper не убивает. Предел — вход теста.
func TestNoReadyInLimitFailsAndProcessLives(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "mute", nil))
	tn := fast
	tn.ready = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("failed без «готов»", partIs(k, "failed"))
	s.until("сбой в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "готов") })
	h, ok := heldOf(s.home, "host")
	if p := hostPart(k); !ok || !alive(h.Pid) || !alive(h.Holder) || p.Pid != h.Pid || p.Build != 1 || stateOf(k).Host.State != "failed" || s.n("host_start") != 1 {
		t.Fatalf("после предела: запись %+v, состояние %+v, запусков %d", h, stateOf(k), s.n("host_start"))
	}
}

// «Готов» после предела переводит в ready: процесс тот же.
func TestLateReadyBecomesReady(t *testing.T) {
	s := newStand(t)
	release := s.f.gate("late")
	s.f.setPlan(s.f.hostPlan(1, "late", nil))
	tn := fast
	tn.ready = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("failed без «готов»", func() bool { return hostPart(k).State == "failed" && s.f.saidHas("late") })
	h, _ := heldOf(s.home, "host")
	release()
	s.until("ready после позднего «готов»", partIs(k, "ready"))
	if p := hostPart(k); p.Pid != h.Pid || !alive(h.Pid) || p.Why != "" || stateOf(k).Host.State != "running" || s.n("host_start") != 1 {
		t.Fatalf("после позднего «готов»: состояние %+v, запусков %d", stateOf(k), s.n("host_start"))
	}
}
