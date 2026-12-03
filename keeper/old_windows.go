package main

import (
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// oldHolder — процесс с этим номером — держатель прежнего протокола: его файл — файл keeper. Номер из записи мог занять чужой процесс.
func oldHolder(pid int) bool {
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
	return strings.HasPrefix(strings.ToLower(filepath.Base(windows.UTF16ToString(buf[:n]))), "keeper")
}
