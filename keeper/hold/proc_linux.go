package hold

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// Boot — метка загрузки ОС: непрозрачная строка, сравнивается на равенство. Считает её только этот код: Host получает её от Keeper.
func Boot() string {
	b, _ := os.ReadFile("/proc/sys/kernel/random/boot_id")
	return strings.TrimSpace(string(b))
}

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

// WaitGone — процесс вышел за срок d или такого номера нет. false без ошибки — не вышел за срок; ошибка — ОС не ответила, жив ли он.
func WaitGone(pid int, d time.Duration) (bool, error) {
	fd, err := unix.PidfdOpen(pid, 0)
	if err == unix.ESRCH {
		return true, nil
	}
	if err != nil {
		return false, fmt.Errorf("pidfd_open(pid %d): %w (код ОС %d)", pid, err, uintptr(err.(syscall.Errno)))
	}
	defer unix.Close(fd)
	limit := time.Now().Add(d)
	for {
		n, err := unix.Poll([]unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}, int(max(time.Until(limit), 0).Milliseconds()))
		if err != unix.EINTR {
			return n > 0, nil
		}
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
