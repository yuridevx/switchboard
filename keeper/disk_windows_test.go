package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Файл прежней папки сборки занят живым процессом: Windows не даёт ни удалить его, ни сдвинуть папку. Новый архив той же сборки не встаёт,
// отказ — словом, прежняя папка цела до последнего файла.
func TestBusyBuildFolderStaysWhole(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", map[string]string{"a.txt": "первый", "z.txt": "последний"}))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	busy, err := os.Open(filepath.Join(s.home, "host", "1", "z.txt"))
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()
	s.f.setPlan(s.f.hostPlan(1, "ok", map[string]string{"more": "другой код"}))
	s.planned()
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "на диск не встало") })
	for _, name := range []string{"a.txt", "z.txt", "build.sha256", filepath.Join("src", "main.ts")} {
		if !isFile(filepath.Join(s.home, "host", "1", name)) {
			t.Errorf("из прежней папки пропал %s", name)
		}
	}
}
