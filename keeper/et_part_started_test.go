package main

// Эталон «запись части „запущена“» (поток 7, шаг 2 потока 2): Keeper сменился, пока Host ещё не сказал «готов», — новый ждёт «готов» дальше.
import (
	"testing"
)

// Запись части «запущена» при подключении: новый Keeper ждёт «готов» дальше — неподтверждённый вывод держатель отдаёт новому хозяину — и
// Host не перезапускает.
func TestStartedPartWaitsForReadyAfterKeeperChange(t *testing.T) {
	s := newStand(t)
	release := s.f.gate("late")
	s.f.setPlan(s.f.hostPlan(1, "late", nil))
	k := s.start()
	s.until("Host запущен и молчит", func() bool { return hostPart(k).State == "started" && s.f.saidHas("late") })
	h, _ := heldOf(s.home, "host")
	k.Stop()
	if p := partsOf(s.home)["host"]; p.State != "started" {
		t.Fatalf("запись части до «готов»: %+v", p)
	}
	k = s.start()
	s.until("новый Keeper подключился к держателю Host", func() bool { return hostPart(k).Pid == h.Pid })
	if p := hostPart(k); p.State != "started" || stateOf(k).Host.State != "updating" {
		t.Fatalf("после подключения: %+v", stateOf(k))
	}
	release()
	s.until("ready после «готов»", partIs(k, "ready"))
	now, _ := heldOf(s.home, "host")
	if now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 || partsOf(s.home)["host"].State != "ready" {
		t.Fatalf("Host перезапущен: был pid %d, стал %d, запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
}
