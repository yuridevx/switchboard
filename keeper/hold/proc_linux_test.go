package hold

import (
	"os/exec"
	"sync"
	"testing"
	"time"
)

// Процесс, который ОС как раз убирает, вышел: номер ещё занят, а процесса под ним уже нет — pidfd_open отвечает на такой номер EINVAL.
// Окно — доли микросекунды: о процессе спрашивают без остановки, пока другой забирает его выход.
func TestProcessBeingReapedIsGone(t *testing.T) {
	for round := range 200 {
		cmd := exec.Command("true")
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		reaped, fault := make(chan struct{}), make(chan error, 4)
		var asking sync.WaitGroup
		for range cap(fault) {
			asking.Go(func() {
				for {
					if _, err := WaitGone(cmd.Process.Pid, time.Second); err != nil {
						fault <- err
						return
					}
					select {
					case <-reaped:
						return
					default:
					}
				}
			})
		}
		cmd.Wait()
		close(reaped)
		asking.Wait()
		if len(fault) > 0 {
			t.Fatalf("круг %d: %v", round, <-fault)
		}
	}
}
