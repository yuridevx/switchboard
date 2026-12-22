package main

// Keeper ведёт любую часть плана одной цепочкой (тикет pmx6r0757-228): часть, которой в плане больше нет, остановлена и забыта; сбой одной
// части не роняет другую и не даёт назвать ревизию исполненной; после своего перезапуска Keeper продолжает с обеими; папку прежней сборки
// части убирает чистка, папку данных — нет. Вторая часть — поддельный посредник стенда (роль proxy).
import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"switchboard/keeper/wire"
)

// Часть убрана из плана: её процесс остановлен, записи о ней нет ни у Keeper, ни в ответе о состоянии; Host — тот же процесс, ревизия
// плана без части исполнена.
func TestPartLeftOutOfPlanIsStoppedAndForgotten(t *testing.T) {
	s, k, _ := proxyStand(t)
	proxy, host := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	p := s.f.hostPlan(1, "ok", nil)
	s.f.setPlan(p)
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("ревизия плана без посредника исполнена", func() bool { return stateOf(k).Rev == p["rev"].(int) })
	gone(t, "посредник, которого нет в плане", proxy.Pid)
	_, saved := partsOf(s.home)[wire.WireMachinePartProxy]
	_, held := heldOf(s.home, wire.WireMachinePartProxy)
	if now := partOf(k, wire.WireMachinePartProxy); now.Name != "" || saved || held {
		t.Fatalf("часть, которой нет в плане: в состоянии %+v, запись Keeper %v, запись держателя %v", now, saved, held)
	}
	if h := hostPart(k); h.Pid != host.Pid || h.State != "ready" {
		t.Fatalf("Host тронут снятием посредника: был pid %d, стал %+v", host.Pid, h)
	}
}

// Посредник не встаёт (порт занят чужим): Host готов, часть proxy — failed после одного перезапуска, причина — слова самой части; ревизия
// плана не названа исполненной, чужой слушатель цел.
func TestFailedPartLeavesHostReadyAndRevisionUnnamed(t *testing.T) {
	alien, port := freePort(t)
	s := newStand(t)
	p := proxyPlan(s.f, 1, 1, port)
	s.f.setPlan(p)
	k := s.start()
	s.until("посредник не встал", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "failed" })
	s.until("Host готов", partIs(k, "ready"))
	s.planned() // барьер: план флота исполнен
	s.until("строка proxy.failed у флота", func() bool { return s.f.ledgerHas("proxy.failed", fmt.Sprintf("порт %d занят", port)) })
	if st := stateOf(k); st.Rev == p["rev"].(int) || s.n("proxy_start") != 2 {
		t.Fatalf("сбой посредника: ревизия %d (план %v), запусков посредника %d: %s", st.Rev, p["rev"], s.n("proxy_start"), journalText(s.home))
	}
	if x := partOf(k, wire.WireMachinePartProxy); !strings.Contains(x.Why, fmt.Sprintf("порт %d занят", port)) || x.Pid != 0 || s.f.saidN("proxy ") != 0 {
		t.Fatalf("причина сбоя посредника — не слова самой части, или занятый порт взят: %+v", x)
	}
	c, err := net.Dial("tcp", alien.Addr().String())
	if err != nil {
		t.Fatalf("чужой слушатель на порту посредника тронут: %v", err)
	}
	c.Close()
}

// Часть упала посреди исполнения плана: Host вышел, пока посредник ещё не сказал «готов». Keeper поднимает Host одним перезапуском — и
// ревизия плана названа исполненной по его «готов», без нового вопроса о плане: выкладка не ждёт здоровую машину.
func TestPartFallenDuringPlanStillNamesRevision(t *testing.T) {
	ln, port := freePort(t)
	ln.Close()
	s := newStand(t)
	release := s.f.gate("proxy ")
	p := proxyPlan(s.f, 1, 1, port)
	s.f.setPlan(p)
	k := s.start()
	s.until("Host готов, посредник взял порт и ещё не «готов»", func() bool { return partIs(k, "ready")() && s.f.saidN("proxy ") == 1 })
	host, asks := hostPart(k), s.f.asksN()
	killPid(host.Pid)
	s.until("Keeper увидел выход Host", func() bool { return hostPart(k).Pid != host.Pid })
	release()
	s.until("ревизия плана исполнена", func() bool { return stateOf(k).Rev == p["rev"].(int) })
	if h, x := hostPart(k), partOf(k, wire.WireMachinePartProxy); h.State != "ready" || h.Pid == host.Pid || x.State != "ready" || s.f.asksN() != asks {
		t.Fatalf("после падения посреди плана: Host %+v (был pid %d), посредник %+v, новых вопросов о плане %d", h, host.Pid, x, s.f.asksN()-asks)
	}
}

// План называет часть именем, которое не годится в имя папки: план не исполнен — на диске ничего, процессов нет, причина — строкой
// журнала машины и флота.
func TestPlanWithBadPartNameIsRefused(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.withPart(s.f.hostPlan(1, "ok", nil), "../x", 1, "ok"))
	k := s.start()
	s.until("отказ плану", func() bool {
		return s.n("plan_bad") == 1 && s.f.ledgerHas("keeper.failed", "негодным именем")
	})
	if h := hostPart(k); h.Pid != 0 || len(stateOf(k).Parts) != 2 || isFile(filepath.Join(s.home, "host", "1")) || isFile(filepath.Join(s.home, "plan.json")) || s.f.saidN("env") != 0 {
		t.Fatalf("план с негодным именем части тронул машину: Host %+v: %s", h, journalText(s.home))
	}
}

// Отказанный план прежнего не трогает: пока посредник плана A ещё не сказал «готов», флот называет план B с негодным именем части. B
// отказан — планом Keeper он не стал: «готов» посредника называет исполненной ревизию A, чистки по B нет, сборки A на месте.
func TestRefusedPlanLeavesRunningPlanAlone(t *testing.T) {
	ln, port := freePort(t)
	ln.Close()
	s := newStand(t)
	release := s.f.gate("proxy ")
	a := proxyPlan(s.f, 1, 1, port)
	s.f.setPlan(a)
	tn := fast
	tn.ready = 300 * time.Millisecond // предел ожидания «готов»: план A пройден, пока посредник молчит
	k := s.startWith(tn)
	s.until("план A пройден: Host готов, посредник ещё не «готов», чистка была", func() bool {
		return partIs(k, "ready")() && s.f.saidN("proxy ") == 1 && s.n("cleanup") == 1
	})
	s.f.setPlan(s.f.withPart(proxyPlan(s.f, 1, 1, port), "../x", 1, "ok"))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("отказ плану B", func() bool { return s.n("plan_bad") == 1 })
	release()
	s.until("ревизия плана A исполнена", func() bool { return stateOf(k).Rev == a["rev"].(int) })
	if !isFile(filepath.Join(s.home, "proxy", "1", "src", "main.ts")) || !isFile(filepath.Join(s.home, "host", "1", "src", "main.ts")) || s.n("cleanup") != 1 || s.n("plan") != 1 {
		t.Fatalf("отказанный план тронул машину: чисток %d, исполнений плана %d: %s", s.n("cleanup"), s.n("plan"), journalText(s.home))
	}
}

// Перезапуск Keeper: обе части приняты у своих держателей — процессы те же, обе готовы, ревизия исполненного плана названа снова.
func TestKeeperRestartAdoptsEveryPart(t *testing.T) {
	s, k, port := proxyStand(t)
	proxy, host := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	call, _ := callProxy(t, port)
	rev := stateOf(k).Rev
	k.Stop()
	k = s.start()
	s.until("новый Keeper назвал ревизию исполненной", func() bool { return stateOf(k).Rev == rev && rev != 0 })
	if p, h := partOf(k, wire.WireMachinePartProxy), hostPart(k); p.Pid != proxy.Pid || h.Pid != host.Pid || p.State != "ready" || h.State != "ready" || !call.alive() {
		t.Fatalf("после перезапуска Keeper: посредник %+v (был pid %d), Host %+v (был pid %d)", p, proxy.Pid, h, host.Pid)
	}
}

// Смена сборки посредника: папку прежней сборки убирает чистка в конце исполнения плана, папка данных части и сборка Host на месте.
// Чужую папку с числом в имени — без метки сборки Keeper — чистка не трогает.
func TestPruneRemovesOldBuildOfAnyPart(t *testing.T) {
	s, k, port := proxyStand(t)
	dir := func(parts ...string) string { return filepath.Join(append([]string{s.home}, parts...)...) }
	if !isFile(dir("proxy", "1", "src", "main.ts")) || !isFile(dir("proxy", "data")) {
		t.Fatalf("сборка и данные посредника не в папке части: %s", journalText(s.home))
	}
	os.WriteFile(dir("proxy", "data", "secret"), []byte("корень"), 0o600)
	os.MkdirAll(dir("backups", "2026"), 0o700)
	os.WriteFile(dir("backups", "2026", "note"), []byte("чужое"), 0o600)
	os.WriteFile(dir("backups", "2026", "build.sha256"), []byte("копия сборки"), 0o600) // метка сборки чужую папку Keeper не отдаёт
	s.f.setPlan(proxyPlan(s.f, 1, 2, port))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("посредник сборки 2 готов", func() bool {
		p := partOf(k, wire.WireMachinePartProxy)
		return p.Build == 2 && p.State == "ready"
	})
	s.planned() // барьер: план исполнен вместе с чисткой
	if !isFile(dir("backups", "2026", "note")) {
		t.Fatalf("чистка удалила чужую папку с числом в имени: %s", journalText(s.home))
	}
	if isFile(dir("proxy", "1")) || !isFile(dir("proxy", "2", "src", "main.ts")) || !isFile(dir("proxy", "data", "secret")) || !isFile(dir("host", "1", "src", "main.ts")) {
		t.Fatalf("после смены посредника: папки частей не те: %s", journalText(s.home))
	}
}

// Упавший посредник поднимается запросом part.restart — тем же путём, что Host: без нового плана и без перезапуска Keeper; Host при
// этом не трогается. Источник: устав — «второе падение — failed, дальше решает агент»; договор part.restart — «упавшую — поднять».
func TestPartRestartRaisesFailedProxy(t *testing.T) {
	ln, port := freePort(t)
	s := newStand(t)
	s.f.setPlan(proxyPlan(s.f, 1, 1, port))
	k := s.start()
	s.until("посредник не встал", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "failed" })
	s.until("Host готов", partIs(k, "ready"))
	s.planned() // барьер: план флота исполнен
	host, me, starts := hostPart(k), stateOf(k).Parts[0], s.n("proxy_start")
	ln.Close() // причина сбоя устранена: порт свободен
	if r := s.f.ask(map[string]any{"type": "part.restart", "part": "proxy", "id": "q1"}); r["ok"] != true {
		t.Fatalf("ответ: %v", r)
	}
	s.until("посредник готов", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "ready" })
	s.until("proxy.restarted в журнале флота", func() bool { return s.f.ledgerHas("proxy.restarted", "перезапущен") })
	if h, m := hostPart(k), stateOf(k).Parts[0]; h.Pid != host.Pid || m.Pid != me.Pid || s.n("proxy_start") != starts+1 || s.n("host_start") != 1 {
		t.Fatalf("после запроса: Host %+v (был pid %d), Keeper pid %d (был %d), запусков посредника %d (было %d), Host %d", h, host.Pid, m.Pid, me.Pid, s.n("proxy_start"), starts, s.n("host_start"))
	}
}

// Отказы part.restart — словом: себя Keeper запросом не перезапускает, запрос без части — тоже bad_input; части, которой нет в плане
// машины, — not_found. Ни один отказ ничего не запускает.
func TestPartRestartRefusals(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host работает", running(k, 1))
	for i, c := range []struct{ part, word string }{{"keeper", "bad_input"}, {"", "bad_input"}, {"proxy", "not_found"}} {
		r := s.f.ask(map[string]any{"type": "part.restart", "part": c.part, "id": fmt.Sprintf("q%d", i)})
		if r["ok"] != false || r["error"] != c.word || r["why"] == "" {
			t.Fatalf("part «%s»: ждали %s, ответ %v", c.part, c.word, r)
		}
	}
	if s.n("host_start") != 1 || s.n("host_restart") != 0 {
		t.Fatalf("отказ что-то запустил: запусков Host %d, перезапусков %d", s.n("host_start"), s.n("host_restart"))
	}
}
