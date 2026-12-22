package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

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
