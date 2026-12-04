package main

import (
	"os/exec"
	"syscall"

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
func pidGone(pid int) {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return // процесса нет
	}
	defer windows.CloseHandle(h)
	windows.WaitForSingleObject(h, windows.INFINITE)
}

// ownSession — процесс уходит в свою группу процессов, без окна.
func ownSession(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
}

// standGroup — на Windows группу ОС держателю называть не нужно: задание он создаёт сам.
func standGroup() (string, func()) { return "", func() {} }
