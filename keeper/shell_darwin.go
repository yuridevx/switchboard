package main

import (
	"os"
	"syscall"
)

// bornIn — групп ОС у macOS нет: группа скриптов пуста всегда.
func bornIn(*syscall.SysProcAttr, *os.File) {}
