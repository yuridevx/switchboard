package main

import (
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// alive — процесс с этим номером жив; вышедший и ещё не убранный родителем — мёртв.
func pidAlive(pid int) bool {
	const zombie = 5 // SZOMB: sys/proc.h
	p, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	return err == nil && int(p.Proc.P_pid) == pid && p.Proc.P_stat != zombie
}

// waitGone — дождаться выхода процесса, и не своего потомка: событие ядра «процесс вышел».
func pidGone(pid int) {
	for {
		if gone, err := waitPid(pid, time.Hour); gone || err != nil {
			return
		}
	}
}

// pidGoneSince — вышел процесс pid, живший в миг at; номера здесь идут по кругу, и за время теста чужому он не достаётся.
func pidGoneSince(pid int, _ time.Time) { pidGone(pid) }

// ownSession — процесс уходит в свою сессию ОС: вне группы процессов родителя.
func ownSession(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

// standGroup — на macOS группу ОС держателю называть не нужно: группа программы — её группа процессов.
func standGroup() (string, func()) { return "", func() {} }
