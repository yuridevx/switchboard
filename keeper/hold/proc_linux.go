package hold

import (
	"fmt"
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

// WaitGone — процесс вышел за срок d или такого номера нет. false без ошибки — не вышел за срок; ошибка — ОС не ответила, жив ли он.
func WaitGone(pid int, d time.Duration) (bool, error) {
	fd, err := unix.PidfdOpen(pid, 0)
	// EINVAL — номер ещё занят, а процесса под ним уже нет: ОС его как раз убирает
	if err == unix.ESRCH || err == unix.EINVAL {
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
