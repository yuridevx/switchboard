//go:build !windows

package main

// Только Linux и macOS: у bash в Windows (Git Bash) под службой файла /dev/stderr нет — «No such file or directory», так же и на сборке 133.
import "testing"

// Поток, который скрипт открыл заново («>/dev/stderr»), написанного не стирает: вывод идёт трубой, а файл такое открытие обрезало бы.
func TestShellReopenedStreamKeepsOutput(t *testing.T) {
	s, _ := shellStand(t)
	r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "wait": 600, "script": "echo было\necho снова >/dev/stderr\necho конец\n"}))
	if r["out"] != "было\nснова\nконец\n" {
		t.Fatalf("вывод после открытия потока заново: %q", r["out"])
	}
}
