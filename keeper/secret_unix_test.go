//go:build unix

package main

// Значение не остаётся после команды сейфа ни на диске, ни в выводе; о чём она промолчала бы — говорит. Все значения случайные.
import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func buildSb(t *testing.T) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), "sb")
	if b, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, b)
	}
	return bin
}

// чьё: дизайн, «Команда sb»: команда кончилась — файла нет; «Чего он не держит» называет только принудительное снятие (kill -9).
func TestSecretFileLeavesWithTheCommand(t *testing.T) {
	bin := buildSb(t)
	for name, end := range map[string]func(cmd *exec.Cmd, out *os.File){
		"вывод закрыли: … | head -1": func(_ *exec.Cmd, out *os.File) { io.ReadFull(out, make([]byte, 10)); out.Close() },
		"терминал или ssh закрылись, HUP": func(cmd *exec.Cmd, out *os.File) {
			io.ReadFull(out, make([]byte, 10))
			cmd.Process.Signal(syscall.SIGHUP)
		},
		"сняли, TERM": func(cmd *exec.Cmd, out *os.File) {
			io.ReadFull(out, make([]byte, 10))
			cmd.Process.Signal(syscall.SIGTERM)
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("XDG_RUNTIME_DIR", dir)
			secretStand(t, map[string]map[string]string{"pem": {"KEY_FILE": random(40)}})
			r, w, _ := os.Pipe()
			cmd := exec.Command(bin, "secret", "run", "pem", "--file", "KEY_FILE", "--", `while sleep 0.02; do echo строка вывода; done`)
			cmd.Stdout = w
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			w.Close()
			end(cmd, r)
			done := make(chan error, 1)
			go func() { done <- cmd.Wait() }()
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				cmd.Process.Kill()
				t.Error("команда не кончилась")
			}
			if left, _ := filepath.Glob(filepath.Join(dir, "*", "*")); len(left) > 0 {
				t.Errorf("файл с ключом остался: %d", len(left))
			}
		})
	}
}
