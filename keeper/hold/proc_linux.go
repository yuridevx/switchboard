package hold

import (
	"errors"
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

// Alive — у ОС есть процесс с этим номером.
func Alive(pid int) bool { return pid > 0 && syscall.Kill(pid, 0) != syscall.ESRCH }

// WaitGone — процесс вышел за срок d.
func WaitGone(pid int, d time.Duration) bool {
	fd, err := unix.PidfdOpen(pid, 0)
	if err != nil {
		return err == unix.ESRCH
	}
	defer unix.Close(fd)
	limit := time.Now().Add(d)
	for {
		n, err := unix.Poll([]unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}, int(max(time.Until(limit), 0).Milliseconds()))
		if err != unix.EINTR {
			return n > 0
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
