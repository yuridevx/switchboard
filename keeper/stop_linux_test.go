package main

import (
	"syscall"
	"testing"
)

// stop — рычаг «стоп службы сигналом»: Keeper получает SIGTERM, как от диспетчера служб Linux; возврат — код его выхода.
func (r *ranKeeper) stop(t *testing.T) int {
	t.Helper()
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	waitChan(t, "Keeper вышел по сигналу", r.exited)
	return r.cmd.ProcessState.ExitCode()
}

// Остановка службы сигналом (чьё: код): Keeper выходит с кодом 0, Host и его держатель живут; следующий Keeper принимает живой Host и
// второй раз его не запускает.
func TestStopBySignalLeavesHostAndNextKeeperAdopts(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	r := s.run()
	h, _ := heldOf(s.home, "host")
	if code := r.stop(t); code != 0 {
		t.Fatalf("код выхода Keeper по сигналу %d, ждали 0", code)
	}
	if !alive(h.Pid) || !alive(h.Holder) {
		t.Fatal("остановка Keeper сигналом сняла Host")
	}
	asks := s.f.asksN()
	k := s.start()
	s.until("новый Keeper видит Host", running(k, 1))
	s.until("план спрошен", func() bool { return s.f.asksN() > asks })
	s.planned() // барьер: сохранённый план и план флота исполнены
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) || !running(k, 1)() {
		t.Fatalf("Host перезапущен: был pid %d, стал %d; состояние %+v", h.Pid, now.Pid, stateOf(k).Host)
	}
}

// Host сняли сигналом мимо Keeper (источник: тикет бэклога «Keeper не поднимает Host после SIGTERM»): штатная остановка — только та,
// которую начал сам Keeper. Сигнал самому Host и сигнал его держателю (выход с пометкой остановки ОС, код 0) — падение: один перезапуск.
// Остановка, которую начал Keeper (перезапуск по запросу), падением не считается: запуск один, второго за ним нет.
func TestHostTermedPastKeeperIsRaised(t *testing.T) {
	for _, to := range []string{"host", "holder"} {
		t.Run(to, func(t *testing.T) {
			s := newStand(t)
			s.f.setPlan(s.f.hostPlan(1, "ok", nil))
			k := s.start()
			s.until("Host работает", running(k, 1))
			h, _ := heldOf(s.home, "host")
			pid := h.Pid
			if to == "holder" {
				pid = h.Holder
			}
			if err := syscall.Kill(int(pid), syscall.SIGTERM); err != nil {
				t.Fatal(err)
			}
			s.until("Host поднят снова", func() bool { return s.n("host_start") == 2 && running(k, 1)() })
			if now, _ := heldOf(s.home, "host"); now.Pid == h.Pid || !alive(now.Pid) || s.n("host_failed") > 0 {
				t.Fatalf("после сигнала: был pid %d, стал %d; строк host_failed %d", h.Pid, now.Pid, s.n("host_failed"))
			}
			if r := s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q1"}); r["ok"] != true {
				t.Fatalf("ответ: %v", r)
			}
			s.until("Host перезапущен по запросу", func() bool { return s.n("host_restart") > 0 && running(k, 1)() })
			s.planned() // барьер: актор взял всё, что ждало
			if s.n("host_start") != 3 || s.n("host_failed") > 0 {
				t.Fatalf("остановка самим Keeper сочтена падением: запусков %d, строк host_failed %d", s.n("host_start"), s.n("host_failed"))
			}
		})
	}
}
