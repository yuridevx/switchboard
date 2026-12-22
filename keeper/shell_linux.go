package main

import (
	"os"
	"syscall"
)

// bornIn — процесс рождается сразу в этой группе ОС.
func bornIn(a *syscall.SysProcAttr, group *os.File) {
	a.UseCgroupFD, a.CgroupFD = true, int(group.Fd())
}
