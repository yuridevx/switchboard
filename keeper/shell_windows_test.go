package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// Шаг скрипта lend: этот тестовый файл отдаёт свой вывод процессу pid вне задания запуска (DuplicateHandle), говорит стенду «lent <описатель>»
// и выходит.
func init() {
	if os.Getenv("KEEPER_TEST_CHILD") != "1" || len(os.Args) < 3 || os.Args[1] != "lend" {
		return
	}
	pid, _ := strconv.Atoi(os.Args[2])
	to, err := windows.OpenProcess(windows.PROCESS_DUP_HANDLE, false, uint32(pid))
	if err != nil {
		fmt.Fprintln(os.Stderr, "lend:", err)
		os.Exit(1)
	}
	var h windows.Handle
	if err := windows.DuplicateHandle(windows.CurrentProcess(), windows.Handle(os.Stdout.Fd()), to, &h, 0, false, windows.DUPLICATE_SAME_ACCESS); err != nil {
		fmt.Fprintln(os.Stderr, "lend:", err)
		os.Exit(1)
	}
	say(os.Getenv("KEEPER_TEST_SAID"), fmt.Sprintf("lent %d", h))
	os.Exit(0)
}

// Вывод запуска держит процесс вне его задания: оболочка вышла, задание пусто, а труба открыта. Запуск не остаётся running навсегда —
// журнал называет запуск ждущим вывода, shell.kill кончает его (тем же путём кончает предел жизни), строка конца называет вывод недочитанным.
func TestShellKillEndsRunWhoseOutputIsHeldOutsideJob(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": fmt.Sprintf("%s lend %d\n", me(), os.Getpid())}))
	s.until("вывод запуска отдан процессу теста", func() bool { return s.f.saidWith("lent ") })
	defer func() { // описатель трубы у теста: закрыт — Keeper дочитывает вывод
		s.f.mu.Lock()
		defer s.f.mu.Unlock()
		for _, w := range s.f.said {
			if h, ok := strings.CutPrefix(w, "lent "); ok {
				n, _ := strconv.Atoi(h)
				windows.CloseHandle(windows.Handle(n))
			}
		}
	}()
	// оболочка вышла, вывод не кончился: запуск ждёт его без срока, и журнал это называет
	s.until("строка журнала о запуске, который ждёт конца вывода", func() bool { return s.n("run_out_wait", "run", r["run"]) == 1 })
	k := ran(t, s.shellAsk("shell.kill", person, map[string]any{"run": r["run"]}))
	if k["state"] != runKilled {
		t.Fatalf("снятый запуск: %v", k)
	}
	if s.n("run_end", "state", runKilled, "drained", false) != 1 {
		t.Fatalf("строк run_end killed с drained=false: %d", s.n("run_end", "state", runKilled, "drained", false))
	}
}
