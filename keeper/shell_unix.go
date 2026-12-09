//go:build !windows

package main

import (
	"os"
	"os/exec"
	"syscall"

	"golang.org/x/sys/unix"
)

// proc — оболочка запуска в своей группе процессов: снятие гасит группу целиком.
type proc struct {
	pid int
	cmd *exec.Cmd
}

func startProc(argv []string, dir string, env []string, stdin, stdout, stderr *os.File) (*proc, error) {
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir, cmd.Env, cmd.Stdin, cmd.Stdout, cmd.Stderr = dir, env, stdin, stdout, stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return &proc{pid: cmd.Process.Pid, cmd: cmd}, nil
}

// wait — код выхода оболочки; сняла система сигналом — -1.
func (p *proc) wait() int {
	p.cmd.Wait()
	return p.cmd.ProcessState.ExitCode()
}

// kill — вся группа процессов запуска.
func (p *proc) kill() { syscall.Kill(-p.pid, syscall.SIGKILL) }

// end — оболочка вышла: фоновые дети скрипта живут дальше, снятая группа уже получила сигнал. Возврат — вывод запуска больше никто не
// держит: у каждой трубы вывода не осталось пишущих концов.
func (p *proc) end(killed bool, pipes []*os.File) bool {
	for _, f := range pipes {
		if !hungUp(f) {
			return false
		}
	}
	return true
}

// poll — вопрос системе о трубе.
var poll = unix.Poll

// hungUp — у трубы не осталось пишущих концов: так говорит система (POLLHUP), либо труба уже дочитана и закрыта.
func hungUp(f *os.File) bool {
	c, err := f.SyscallConn()
	if err != nil {
		return true
	}
	hup := false
	err = c.Control(func(fd uintptr) {
		fds := []unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}
		_, err := poll(fds, 0)
		for err == unix.EINTR { // вызов прерван сигналом: ответа ещё нет
			_, err = poll(fds, 0)
		}
		hup = err == nil && fds[0].Revents&unix.POLLHUP != 0
	})
	return err != nil || hup
}

// shellPath — где оболочка: по PATH; нет — пусто.
func shellPath(name string) string {
	path, _ := exec.LookPath(name)
	return path
}
