package main

import (
	"strings"
	"syscall"
	"testing"
)

// Держатель получил сигнал остановки ОС (чьё: код): ввод процесса закрыт — процесс вышел сам, кадр выхода несёт пометку остановки ОС.
// Только Linux: сигнал — SIGTERM процессу держателя, как при остановке службы.
func TestHolderOSStopClosesInputAndMarksExit(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	h, _ := holdApp(t, home, sessID, "host")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	o.read("app start")
	if err := syscall.Kill(int(h.Holder), syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	out, exit := o.read("")
	if exit == nil || !exit.OsStop || exit.Code == nil || *exit.Code != 0 || !strings.Contains(out, "bye") {
		t.Fatalf("выход после сигнала остановки ОС: %+v, вывод %q", exit, out)
	}
}
