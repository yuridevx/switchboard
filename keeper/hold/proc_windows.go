package hold

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"syscall"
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

// open — описатель процесса с этим номером, чтобы ждать его выход. У ОС три ответа, и третий не выдаётся ни за один из первых двух: описатель —
// процесс есть (жив или вышел, а номер держит чей-то открытый описатель); 0 без ошибки — такого номера нет (ERROR_INVALID_PARAMETER —
// единственный код, которым ОС это говорит: замер на Windows Server 2025, 1800 выходов процесса из задания); ошибка — ОС не ответила,
// есть ли процесс: её слово и код идут вызывающему.
func open(pid int) (windows.Handle, error) {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
		return 0, nil
	}
	if err != nil {
		return 0, osErr("OpenProcess", pid, err)
	}
	return h, nil
}

// osErr — отказ ОС словом и кодом: по коду агент называет причину.
func osErr(call string, pid int, err error) error {
	var code syscall.Errno
	errors.As(err, &code)
	return fmt.Errorf("%s(pid %d): %w (код ОС %d)", call, pid, err, uintptr(code))
}

// Alive — у ОС есть процесс с этим номером, и он не вышел. Ошибка — ОС не ответила: это не «жив» и не «вышел».
func Alive(pid int) (bool, error) {
	gone, err := WaitGone(pid, 0)
	return !gone && err == nil, err
}

// WaitGone — процесс вышел за срок d или такого номера нет. false без ошибки — не вышел за срок; ошибка — ОС не ответила, жив ли он.
func WaitGone(pid int, d time.Duration) (bool, error) {
	h, err := open(pid)
	if h == 0 {
		return err == nil, err
	}
	defer windows.CloseHandle(h)
	switch ev, err := windows.WaitForSingleObject(h, uint32(d.Milliseconds())); ev {
	case windows.WAIT_OBJECT_0:
		return true, nil
	case uint32(windows.WAIT_TIMEOUT):
		return false, nil
	default:
		return false, osErr("WaitForSingleObject", pid, err)
	}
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
