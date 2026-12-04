package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Юнит службы: Restart=always поднимает keeper, KillMode=process оставляет держателей жить при остановке службы, Delegate=yes отдаёт
// службе её группу ОС; строка запуска — файл в кавычках и run --name <флот>.
func TestUnitText(t *testing.T) {
	u := unitText("/home/u/.switchboard2/my fleet/keeper", "home")
	for _, line := range []string{"Restart=always", "KillMode=process", "Delegate=yes", `ExecStart="/home/u/.switchboard2/my fleet/keeper" run --name home`, "WantedBy=default.target"} {
		if !strings.Contains("\n"+u, "\n"+line+"\n") {
			t.Fatalf("в юните нет строки %q:\n%s", line, u)
		}
	}
}

// Менеджер служб не отвечает: проверка службы отказывает за срок команды, а не висит.
func TestServiceCommandLimit(t *testing.T) {
	bin := t.TempDir()
	os.WriteFile(filepath.Join(bin, "systemctl"), []byte("#!/bin/sh\nexec sleep 600\n"), 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	was := serviceWait
	serviceWait = 200 * time.Millisecond
	defer func() { serviceWait = was }()
	done := make(chan error, 1)
	go func() { done <- osService("home").Check(nil) }()
	select {
	case err := <-done:
		if err == nil || !strings.Contains(err.Error(), "не ответила за") {
			t.Fatalf("отказ: %v", err)
		}
	case <-testLimit(t):
		t.Fatal("проверка службы не кончилась к сроку теста")
	}
}
