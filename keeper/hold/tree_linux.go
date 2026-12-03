package hold

import (
	"os"
	"os/exec"
	"syscall"

	"golang.org/x/sys/unix"
)

// Tree — процесс держателя и его потомки: своя группа процессов; держатель умер — процесс получает SIGKILL. Кто ушёл в свою сессию
// (держатели сессий Host), тот вне группы.
type Tree struct{ pgid int }

// NewTree — дерево для ещё не запущенной команды.
func NewTree(cmd *exec.Cmd, _ bool) *Tree {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGKILL}
	return &Tree{}
}

func (t *Tree) Adopt(p *os.Process) { t.pgid = p.Pid }

func (t *Tree) Kill() {
	if t.pgid > 0 {
		syscall.Kill(-t.pgid, syscall.SIGKILL)
	}
}

// Reap — процесс вышел: потомки в его группе тоже.
func (t *Tree) Reap() { t.Kill() }

func signalOf(s *os.ProcessState) string {
	if ws, ok := s.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		return unix.SignalName(ws.Signal())
	}
	return ""
}

// Detached — держатель живёт без того, кто его запустил: своя сессия.
func Detached(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
