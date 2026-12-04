package main

// Keeper ведёт любую часть плана одной цепочкой (тикет pmx6r0757-228): часть, которой в плане больше нет, остановлена и забыта; сбой одной
// части не роняет другую и не даёт назвать ревизию исполненной; после своего перезапуска Keeper продолжает с обеими; папку прежней сборки
// части убирает чистка, папку данных — нет. Вторая часть — поддельный посредник стенда (роль proxy).
import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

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

// Посредник не встаёт (порт занят чужим): Host готов, часть proxy — failed после одного перезапуска, ревизия плана не названа
// исполненной, строки «часть пропущена» нет.
func TestFailedPartLeavesHostReadyAndRevisionUnnamed(t *testing.T) {
	_, port := freePort(t)
	s := newStand(t)
	p := proxyPlan(s.f, 1, 1, port)
	s.f.setPlan(p)
	k := s.start()
	s.until("посредник не встал", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "failed" })
	s.until("Host готов", partIs(k, "ready"))
	s.planned() // барьер: план флота исполнен
	if st := stateOf(k); st.Rev == p["rev"].(int) || s.n("part_skipped") != 0 || s.n("proxy_start") != 2 || !s.f.ledgerHas("proxy.failed", fmt.Sprintf("порт %d занят", port)) {
		t.Fatalf("сбой посредника: ревизия %d (план %v), запусков посредника %d: %s", st.Rev, p["rev"], s.n("proxy_start"), journalText(s.home))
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
func TestPruneRemovesOldBuildOfAnyPart(t *testing.T) {
	s, k, port := proxyStand(t)
	dir := func(parts ...string) string { return filepath.Join(append([]string{s.home}, parts...)...) }
	if !fileExists(dir("proxy", "1", "src", "main.ts")) || !fileExists(dir("proxy", "data")) {
		t.Fatalf("сборка и данные посредника не в папке части: %s", journalText(s.home))
	}
	os.WriteFile(dir("proxy", "data", "secret"), []byte("корень"), 0o600)
	s.f.setPlan(proxyPlan(s.f, 1, 2, port))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("посредник сборки 2 готов", func() bool {
		p := partOf(k, wire.WireMachinePartProxy)
		return p.Build == 2 && p.State == "ready"
	})
	s.planned() // барьер: план исполнен вместе с чисткой
	if fileExists(dir("proxy", "1")) || !fileExists(dir("proxy", "2", "src", "main.ts")) || !fileExists(dir("proxy", "data", "secret")) || !fileExists(dir("host", "1", "src", "main.ts")) {
		t.Fatalf("после смены посредника: папки частей не те: %s", journalText(s.home))
	}
}
