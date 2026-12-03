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
