package main

// Эталон «перезагрузка: Keeper» (поток 7, шаг 2 потока 2): запись о Host с меткой прежней загрузки пропущена и убрана, Host запущен
// заново; посторонний процесс под прежним номером и чужой слушатель на прежнем порту не тронуты.
import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"switchboard/keeper/hold"
)

func TestRebootSkipsRecordOfPreviousBoot(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	before := s.run()
	old, _ := heldOf(s.home, "host")
	alien := s.reboot(before)
	// после перезагрузки номера процессов из записи заняты посторонним процессом, метка загрузки в записи — прежняя
	other := exec.Command(self(), "kid", "1", "false")
	if err := other.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { other.Process.Kill(); other.Wait() })
	file := filepath.Join(s.home, "procs", "host.json")
	var rec map[string]any
	b, _ := os.ReadFile(file)
	json.Unmarshal(b, &rec)
	rec["boot"], rec["pid"], rec["holder"] = "prev-boot", other.Process.Pid, other.Process.Pid
	b, _ = json.Marshal(rec)
	os.WriteFile(file, b, 0o600)
	asks := s.f.asksN()
	k := s.start()
	s.until("Host запущен заново и готов", func() bool {
		h, ok := heldOf(s.home, "host")
		return ok && h.Start != old.Start && partIs(k, "ready")()
	})
	s.until("план спрошен", func() bool { return s.f.asksN() > asks })
	s.planned() // барьер: сохранённый план и план флота исполнены
	now, _ := heldOf(s.home, "host")
	if now.Boot != hold.Boot() || now.Pid == int64(other.Process.Pid) || !alive(now.Pid) || !alive(now.Holder) || hostPart(k).Pid != now.Pid || s.n("host_start") != 1 {
		t.Fatalf("Host после перезагрузки: запись %+v, состояние %+v", now, stateOf(k))
	}
	if !alive(other.Process.Pid) {
		t.Fatal("посторонний процесс под номером из записи прежней загрузки снят")
	}
	if now.Port == alien.port || !alien.alive() {
		t.Fatalf("чужой слушатель на прежнем порту %d тронут: запись Host на порту %d", alien.port, now.Port)
	}
	if locks, _ := filepath.Glob(filepath.Join(s.home, "procs", "host.*.lock")); len(locks) != 1 {
		t.Fatalf("замок записи прежней загрузки не убран: %v", locks)
	}
}
