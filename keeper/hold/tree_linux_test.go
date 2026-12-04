package hold

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Группу программы убрали между созданием и запуском (так делает уборка пустых групп при старте Keeper): запуск — ErrNoGroup, программы нет.
// Эталон отказа, не гонки: группа убрана до запуска.
func TestStartInRemovedGroupRefused(t *testing.T) {
	b, _ := os.ReadFile("/proc/self/cgroup")
	rel, ok := strings.CutPrefix(strings.TrimSpace(string(b)), "0::")
	if !ok {
		t.Fatalf("единой иерархии групп нет: %q", b)
	}
	base := filepath.Join("/sys/fs/cgroup", rel, "ht."+strconv.Itoa(os.Getpid()))
	if err := os.Mkdir(base, 0o755); err != nil {
		t.Fatal(err)
	}
	defer os.Remove(base)
	defer os.Remove(filepath.Join(base, "p"))
	tree, err := NewTree(base, "gone.1", false)
	if err != nil {
		t.Fatal(err)
	}
	defer tree.close()
	if err := os.Remove(tree.dir); err != nil {
		t.Fatal(err)
	}
	mark := filepath.Join(t.TempDir(), "ran")
	null, _ := os.OpenFile(os.DevNull, os.O_RDWR, 0)
	defer null.Close()
	pid, _, err := tree.Start(Program{Argv: []string{"touch", mark}, Stdin: null, Stdout: null, Stderr: null})
	if !errors.Is(err, ErrNoGroup) {
		t.Fatalf("запуск в убранной группе: процесс %d, ошибка %v, а должна быть no_group", pid, err)
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("программа запущена без группы ОС")
	}
}
