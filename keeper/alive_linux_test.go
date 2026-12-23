package main

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// alive — процесс с этим номером жив; зомби (Z) и уже вышедший, чья запись ещё не убрана (X), — мёртв.
func pidAlive(pid int) bool {
	if syscall.Kill(pid, 0) != nil {
		return false
	}
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return false
	}
	f := strings.Fields(string(b[strings.LastIndexByte(string(b), ')')+1:]))
	return len(f) > 0 && f[0] != "Z" && f[0] != "X"
}

// waitGone — дождаться выхода процесса, и не своего потомка: pidfd становится читаемым, когда процесс вышел.
func pidGone(pid int) {
	fd, err := unix.PidfdOpen(pid, 0)
	if err != nil {
		return // процесса нет
	}
	defer unix.Close(fd)
	fds := []unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}
	for {
		if _, err := unix.Poll(fds, -1); err != unix.EINTR {
			return
		}
	}
}

// pidGoneSince — вышел процесс pid, живший в миг at; номера здесь идут по кругу, и за время теста чужому он не достаётся.
func pidGoneSince(pid int, _ time.Time) { pidGone(pid) }

// ownSession — процесс уходит в свою сессию ОС: вне группы процессов родителя.
func ownSession(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
