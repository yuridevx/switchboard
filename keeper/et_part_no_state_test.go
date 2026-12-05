package main

// Эталон «запись части без состояния» (поток 7, шаг 2 потока 2): Host под держателем по договору, а запись Keeper о части писал Keeper,
// который «готов» не читал, — Host принят как «готова» один раз. Запись «запущена» при подключении — Keeper ждёт «готов» дальше.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPartWithoutStateIsAcceptedOnce(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	h, _ := heldOf(s.home, "host")
	k.Stop()
	// запись, какой её писал Keeper до этого шага: без состояния
	file := filepath.Join(s.home, "parts.json")
	var parts map[string]map[string]any
	b, _ := os.ReadFile(file)
	json.Unmarshal(b, &parts)
	delete(parts["host"], "state")
	b, _ = json.Marshal(parts)
	os.WriteFile(file, b, 0o600)
	k = s.start()
	s.until("Host принят как готовый", partIs(k, "ready"))
	if p := partsOf(s.home)["host"]; p.State != "ready" || p.Pid != h.Pid {
		t.Fatalf("состояние не записано в запись части: %+v", p)
	}
	s.until("план спрошен", func() bool { return s.f.asksN() == 2 })
	s.planned() // барьер: сохранённый план и план флота исполнены
	k.Stop()
	k = s.start()
	s.until("Host восстановлен по записи", partIs(k, "ready"))
	s.until("план спрошен", func() bool { return s.f.asksN() == 4 })
	s.planned()
	now, _ := heldOf(s.home, "host")
	if now.Pid != h.Pid || !alive(h.Pid) || hostPart(k).Pid != h.Pid || s.n("host_start") != 1 || s.n("adopt_ready") != 1 {
		t.Fatalf("Host перезапущен или принят не один раз: был pid %d, стал %d, запусков %d, приёмов %d", h.Pid, now.Pid, s.n("host_start"), s.n("adopt_ready"))
	}
}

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
