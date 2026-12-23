package main

import (
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// alive — процесс с этим номером жив.
func pidAlive(pid int) bool {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	var code uint32
	return windows.GetExitCodeProcess(h, &code) == nil && code == 259 // STILL_ACTIVE
}

// waitGone — дождаться выхода процесса, и не своего потомка: описатель процесса срабатывает, когда процесс вышел.
func pidGone(pid int) { pidGoneSince(pid, time.Now()) }

// pidGoneSince — вышел процесс pid, живший в миг at: номер вышедшего Windows скоро отдаёт другому, и чужого процесса ждать нельзя.
func pidGoneSince(pid int, at time.Time) {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return // процесса нет
	}
	defer windows.CloseHandle(h)
	var born, x windows.Filetime
	if windows.GetProcessTimes(h, &born, &x, &x, &x) == nil && time.Unix(0, born.Nanoseconds()).After(at) {
		return // номер уже у другого
	}
	windows.WaitForSingleObject(h, windows.INFINITE)
}

// ownSession — процесс уходит в свою группу процессов, без окна.
func ownSession(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
}

// standGroup — на Windows группу ОС держателю называть не нужно: задание он создаёт сам.
func standGroup() (string, func()) { return "", func() {} }
