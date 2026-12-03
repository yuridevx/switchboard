package main

import (
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// hostHolder — процесс с этим номером — держатель Host, прежнего протокола или нынешнего: его файл — файл keeper или программа держателя.
func hostHolder(pid int) bool {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, windows.MAX_PATH)
	n := uint32(len(buf))
	if windows.QueryFullProcessImageName(h, 0, &buf[0], &n) != nil {
		return false
	}
	name := strings.ToLower(filepath.Base(windows.UTF16ToString(buf[:n])))
	return strings.HasPrefix(name, "keeper") || strings.HasPrefix(name, "holder")
}
