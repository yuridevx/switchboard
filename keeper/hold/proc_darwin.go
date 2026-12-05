package hold

import (
	"fmt"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// Boot — метка загрузки ОС: непрозрачная строка, сравнивается на равенство. Считает её только этот код: Host получает её от Keeper.
func Boot() string {
	s, _ := unix.Sysctl("kern.bootsessionuuid")
	return s
}

// WaitGone — процесс вышел за срок d или такого номера нет. false без ошибки — не вышел за срок; ошибка — ОС не ответила, жив ли он.
func WaitGone(pid int, d time.Duration) (bool, error) {
	kq, err := unix.Kqueue()
	if err != nil {
		return false, fmt.Errorf("kqueue: %w", err)
	}
	defer unix.Close(kq)
	// событие ядра «процесс вышел»: подписка и ожидание — одним вызовом
	watch := []unix.Kevent_t{{Ident: uint64(pid), Filter: unix.EVFILT_PROC, Flags: unix.EV_ADD | unix.EV_ONESHOT, Fflags: unix.NOTE_EXIT}}
	got := make([]unix.Kevent_t, 1)
	limit := time.Now().Add(d)
	for {
		ts := unix.NsecToTimespec(max(time.Until(limit), 0).Nanoseconds())
		n, err := unix.Kevent(kq, watch, got, &ts)
		if err == unix.EINTR {
			watch = nil // подписка уже стоит
			continue
		}
		if err == nil && n > 0 && got[0].Flags&unix.EV_ERROR != 0 {
			err = syscall.Errno(got[0].Data)
		}
		if err == unix.ESRCH {
			return true, nil
		}
		if err != nil {
			return false, fmt.Errorf("kevent(pid %d): %w (код ОС %d)", pid, err, uintptr(err.(syscall.Errno)))
		}
		return n > 0, nil
	}
}
