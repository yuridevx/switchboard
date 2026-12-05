package main

import (
	"bytes"
	"os"
	"strconv"
)

// hostHolder — процесс с этим номером — держатель Host, прежнего протокола или нынешнего: в строке его запуска — хозяин keeper.
func hostHolder(pid int) bool {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	return err == nil && bytes.Contains(b, []byte("\x00--owner\x00keeper\x00"))
}
