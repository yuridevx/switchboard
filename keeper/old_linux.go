package main

import (
	"bytes"
	"os"
	"strconv"
)

// oldHolder — процесс с этим номером — держатель прежнего протокола: команда hold в строке запуска. Номер из записи мог занять чужой процесс.
func oldHolder(pid int) bool {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	return err == nil && bytes.Contains(b, []byte("\x00hold\x00"))
}
