package main

import (
	"testing"

	"switchboard/keeper/hold"
)

// Перезагрузка машины (чьё: код): запись о Host осталась от прежней загрузки, на её порту слушает чужой процесс. Новый Keeper не принимает
// его за Host: запускает Host заново, чужой слушатель цел.
func TestRebootStartsHostAnewNextToStranger(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	before := s.run()
	old, _ := heldOf(s.home, "host")
	alien := s.reboot(before)
	if rec, _ := heldOf(s.home, "host"); rec.Boot != prevBoot || rec.Boot == hold.Boot() || rec.Pid != old.Pid {
		t.Fatalf("запись Host после перезагрузки — не с меткой прежней загрузки: %+v", rec)
	}
	asks := s.f.asksN()
	k := s.start()
	s.until("Host запущен заново", func() bool { h, ok := heldOf(s.home, "host"); return ok && h.Pid != old.Pid && running(k, 1)() })
	s.until("план спрошен", func() bool { return s.f.asksN() > asks })
	s.planned() // барьер: сохранённый план и план флота исполнены
	now, _ := heldOf(s.home, "host")
	if v := stateOf(k); v.Host.State != "running" || now.Pid == old.Pid || !alive(now.Pid) || !alive(now.Holder) {
		t.Fatalf("Host после перезагрузки: %+v, запись %+v, был pid %d", v.Host, now, old.Pid)
	}
	if now.Port == alien.port {
		t.Fatalf("запись Host указывает на порт чужого слушателя: %d", now.Port)
	}
	if !alien.alive() {
		t.Fatal("чужой слушатель не пережил запуск Keeper")
	}
}
