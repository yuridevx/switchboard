//go:build !windows

package main

import (
	"os"
	"os/exec"
	"syscall"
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

// end — оболочка вышла: фоновые дети скрипта живут дальше, снятая группа уже получила сигнал.
func (p *proc) end(killed bool) {}

// shellPath — где оболочка: по PATH; нет — пусто.
func shellPath(name string) string {
	path, _ := exec.LookPath(name)
	return path
}
