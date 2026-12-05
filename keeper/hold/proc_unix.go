//go:build linux || darwin

package hold

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"syscall"

	"golang.org/x/sys/unix"
)

// Alive — у ОС есть процесс с этим номером. Ошибка — ОС не ответила: это не «жив» и не «вышел».
func Alive(pid int) (bool, error) {
	if pid <= 0 {
		return false, nil
	}
	switch err := syscall.Kill(pid, 0); err {
	case nil, syscall.EPERM: // чужой процесс — тоже процесс
		return true, nil
	case syscall.ESRCH:
		return false, nil
	default:
		return false, fmt.Errorf("kill(pid %d, 0): %w (код ОС %d)", pid, err, uintptr(err.(syscall.Errno)))
	}
}

// Terminate — попросить процесс остановиться средствами ОС: держатель по этому сигналу закрывает ввод своего процесса.
func Terminate(pid int) { syscall.Kill(pid, syscall.SIGTERM) }

// Kill — снять процесс средствами ОС.
func Kill(pid int) { syscall.Kill(pid, syscall.SIGKILL) }

// lockFile — исключительный замок ОС на файле; занят — errLocked. Замок живёт, пока файл открыт; потомкам он не достаётся.
func lockFile(path string) (io.Closer, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, unix.EWOULDBLOCK) {
			return nil, errLocked
		}
		return nil, err
	}
	return f, nil
}

// exited — ждать выхода запущенной программы: код или имя сигнала, которым она снята.
func exited(proc *os.Process) (int, string) {
	s, err := proc.Wait()
	if err != nil {
		return -1, ""
	}
	if ws, ok := s.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		return -1, unix.SignalName(ws.Signal())
	}
	return s.ExitCode(), ""
}

// Detached — держатель живёт без того, кто его запустил: своя сессия.
func Detached(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
