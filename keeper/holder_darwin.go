package main

import (
	"bytes"

	"golang.org/x/sys/unix"
)

// hostHolder — процесс с этим номером — держатель Host, прежнего протокола или нынешнего: в строке его запуска — хозяин keeper.
func hostHolder(pid int) bool {
	b, err := unix.SysctlRaw("kern.procargs2", pid)
	return err == nil && bytes.Contains(b, []byte("\x00--owner\x00keeper\x00"))
}
