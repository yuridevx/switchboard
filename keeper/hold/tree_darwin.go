package hold

import (
	"os"
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// Tree — группа ОС программы на macOS: группа процессов программы. Своей группы службы у macOS нет: программа, которая сама вышла из
// группы процессов (своя сессия), из-под снятия уходит. Держатель умер — программа живёт: её снимает следующий хозяин по записи.
type Tree struct {
	pgid int
}

// groupEnv — переменная группы службы: на macOS её никто не называет.
const groupEnv = "SB_CGROUP"

// Settle — держатель уже в своей сессии (Detached): уходить ему неоткуда.
func Settle(string) error { return nil }

// NewTree — группа для ещё не запущенной программы: она появится с её запуском.
func NewTree(string, string, bool) (*Tree, error) { return &Tree{}, nil }

// Start — программа — глава своей группы процессов; возврат — её номер и ожидание выхода: код или имя сигнала.
func (t *Tree) Start(p Program) (int, func() (int, string), error) {
	path, err := exec.LookPath(p.Argv[0])
	if err != nil {
		return 0, nil, err
	}
	proc, err := os.StartProcess(path, p.Argv, &os.ProcAttr{Dir: p.Dir, Env: p.Env, Files: []*os.File{p.Stdin, p.Stdout, p.Stderr}, Sys: &syscall.SysProcAttr{Setpgid: true}})
	if err != nil {
		return 0, nil, err
	}
	t.pgid = proc.Pid
	return proc.Pid, func() (int, string) { return exited(proc) }, nil
}

// Kill — снять группу целиком действием системы.
func (t *Tree) Kill() {
	if t.pgid > 0 {
		syscall.Kill(-t.pgid, syscall.SIGKILL)
	}
}

// empty — ждать от системы выхода каждого процесса группы не дольше d; возврат — сколько процессов осталось.
func (t *Tree) empty(d time.Duration) int {
	limit := time.Now().Add(d)
	for _, pid := range t.members() {
		WaitGone(pid, max(time.Until(limit), 0))
	}
	return len(t.members())
}

// reap — обычный выход программы: снята её группа процессов — она и есть вся группа ОС.
func (t *Tree) reap() int {
	t.Kill()
	return t.empty(emptyWait)
}

// members — живые процессы группы: вышедший и ещё не убранный родителем не считается.
func (t *Tree) members() (pids []int) {
	if t.pgid <= 0 {
		return nil
	}
	const zombie = 5 // SZOMB: sys/proc.h
	ps, _ := unix.SysctlKinfoProcSlice("kern.proc.pgrp", t.pgid)
	for _, p := range ps {
		if p.Proc.P_stat != zombie {
			pids = append(pids, int(p.Proc.P_pid))
		}
	}
	return pids
}

func (t *Tree) close() {}
