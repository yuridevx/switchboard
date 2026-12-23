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
	tree, err := NewTree(base, "p/gone.1", false)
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

// ownBase — группа для теста под группой самого теста.
func ownBase(t *testing.T) string {
	b, _ := os.ReadFile("/proc/self/cgroup")
	rel, ok := strings.CutPrefix(strings.TrimSpace(string(b)), "0::")
	if !ok {
		t.Fatalf("единой иерархии групп нет: %q", b)
	}
	base := filepath.Join("/sys/fs/cgroup", rel, "ht."+strconv.Itoa(os.Getpid()))
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Remove(filepath.Join(base, "p")); os.Remove(base) })
	return base
}

// Программа посреди работы сняла своего потомка из другой группы процессов и тут же вышла сама (так claude прерывает команду хода и выходит
// по закрытию ввода): потомок получил SIGKILL, но ОС его ещё не убрала. Он не «остался жить»: счёт оставшихся — 0.
func TestExitRightAfterKillingChildLeavesNone(t *testing.T) {
	base := ownBase(t)
	null, _ := os.OpenFile(os.DevNull, os.O_RDWR, 0)
	defer null.Close()
	// потомок в своей группе процессов (setsid); программа ждёт, пока он в неё встал, снимает его и выходит
	const prog = `setsid sleep 100 & c=$!; while read -r _ _ _ _ g _ < /proc/$c/stat; [ "$g" != "$c" ]; do :; done; kill -9 $c; exit 1`
	for i := range 300 {
		tree, err := NewTree(base, "p/dying."+strconv.Itoa(i), false)
		if err != nil {
			t.Fatal(err)
		}
		_, wait, err := tree.Start(Program{Argv: []string{"sh", "-c", prog}, Stdin: null, Stdout: null, Stderr: null})
		if err != nil {
			t.Fatal(err)
		}
		wait()
		if left := tree.End(false); left != 0 {
			t.Fatalf("запуск %d: снятый потомок сосчитан оставшимся: %d", i, left)
		}
	}
}
