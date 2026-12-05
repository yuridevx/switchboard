package main

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// Снятие на Windows: работающий файл keeper из папки флота выносится рядом с ней — и поверх файла, оставшегося от прежнего снятия, —
// после чего папка флота удаляется целиком. Файл вне папки флота не трогается.
func TestRunningFileMovesOutOfHome(t *testing.T) {
	root := t.TempDir()
	home := filepath.Join(root, "home")
	os.MkdirAll(filepath.Join(home, "host", "data"), 0o700)
	bin := filepath.Join(home, "keeper.exe")
	if err := copyFile(bin, self()); err != nil {
		t.Fatal(err)
	}
	left := filepath.Join(root, "switchboard2-keeper-home.removed.exe")
	os.WriteFile(left, []byte("от прежнего снятия"), 0o600)
	cmd := exec.Command(bin, "app")
	cmd.Env = append(os.Environ(), "KEEPER_TEST_APP=mute")
	out, _ := cmd.StdoutPipe()
	in, _ := cmd.StdinPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { in.Close(); cmd.Process.Kill(); cmd.Wait() }()
	bufio.NewReader(out).ReadString('\n') // процесс работает: файл занят
	if err := os.Remove(bin); err == nil {
		t.Fatal("работающий файл удалился сам: тест ничего не проверяет")
	}
	if got, err := moveOut(self(), home, "home"); err != nil || got != "" {
		t.Fatalf("файл вне папки флота: %q %v", got, err)
	}
	got, err := moveOut(bin, home, "home")
	if err != nil || got != left {
		t.Fatalf("вынос: %q %v", got, err)
	}
	if err := os.RemoveAll(home); err != nil || fileExists(home) {
		t.Fatalf("папка флота не удалена: %v", err)
	}
	if a, b := fileStat(left), fileStat(self()); a == nil || a.Size() != b.Size() {
		t.Fatal("вынесенный файл не тот")
	}
}
