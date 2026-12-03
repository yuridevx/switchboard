package hold

import (
	"errors"
	"io"
	"os"
	"strconv"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// timeOfDay — ответ NtQuerySystemInformation(SystemTimeOfDayInformation).
type timeOfDay struct {
	BootTime, CurrentTime, TimeZoneBias int64
	TimeZoneID, Reserved                uint32
	BootTimeBias, SleepTimeBias         uint64
}

// Boot — метка загрузки ОС: непрозрачная строка, сравнивается на равенство. Время загрузки системы, как его хранит ядро, без поправки на
// переводы часов (ядро сдвигает время загрузки и копит сдвиг рядом): число одно на всю загрузку, а не «сейчас минус тики».
func Boot() string {
	var t timeOfDay
	if err := windows.NtQuerySystemInformation(windows.SystemTimeOfDayInformation, unsafe.Pointer(&t), uint32(unsafe.Sizeof(t)), nil); err != nil {
		return ""
	}
	return strconv.FormatInt(t.BootTime-int64(t.BootTimeBias), 10)
}

// Alive — у ОС есть процесс с этим номером, и он не вышел.
func Alive(pid int) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	ev, _ := windows.WaitForSingleObject(h, 0)
	return ev == uint32(windows.WAIT_TIMEOUT) // иначе вышел: номер держит чей-то открытый описатель
}

// WaitGone — процесс вышел за срок d.
func WaitGone(pid int, d time.Duration) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return errors.Is(err, windows.ERROR_INVALID_PARAMETER) // такого номера нет
	}
	defer windows.CloseHandle(h)
	ev, _ := windows.WaitForSingleObject(h, uint32(d.Milliseconds()))
	return ev == windows.WAIT_OBJECT_0
}

// Terminate — остановить процесс средствами ОС: сигнала остановки в Windows нет — процесс завершается, его задание закрывается.
func Terminate(pid int) { Kill(pid) }

// Kill — снять процесс средствами ОС.
func Kill(pid int) {
	h, err := windows.OpenProcess(windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		return
	}
	windows.TerminateProcess(h, 1)
	windows.CloseHandle(h)
}

// lockFile — исключительный замок ОС на файле; занят — errLocked. Замок живёт, пока файл открыт; потомкам он не достаётся.
func lockFile(path string) (io.Closer, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	err = windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, new(windows.Overlapped))
	if err != nil {
		f.Close()
		if errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			return nil, errLocked
		}
		return nil, err
	}
	return f, nil
}
