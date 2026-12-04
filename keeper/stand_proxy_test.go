package main

// Роль proxy стенда (поток 7): поддельный посредник — вторая часть машины для эталонов Keeper.
import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"switchboard/keeper/wire"
)

// proxyRun — поддельный посредник этой роли отдельным процессом, без Keeper: его ввод, вывод и stderr.
func proxyRun(t *testing.T, role string) (cmd *exec.Cmd, closeInput func(), out *bufio.Reader, stderr *bytes.Buffer) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "src")
	os.MkdirAll(dir, 0o700)
	main := filepath.Join(dir, "main.ts")
	os.WriteFile(main, []byte(role+"\n"), 0o600)
	cmd = exec.Command(self(), main)
	cmd.Env = append(os.Environ(), "SB_BUILD=5")
	stderr = &bytes.Buffer{}
	cmd.Stderr = stderr
	in, _ := cmd.StdinPipe()
	o, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { in.Close(); cmd.Process.Kill(); cmd.Wait() })
	return cmd, func() { in.Close() }, bufio.NewReader(o), stderr
}

// Роль proxy поддельной части: «готов» договора с частью proxy; соединению — строка о себе и эхо, пока оно открыто; второй на том же
// порту «готов» не говорит и выходит с причиной в stderr; ввод закрыт — выход 0.
func TestStandProxyRole(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	f := newFleet(t)
	cmd, closeInput, out, _ := proxyRun(t, f.proxyRole(port))
	line, _ := out.ReadString('\n')
	var ready wire.WireReady
	if json.Unmarshal([]byte(line), &ready) != nil || ready != (wire.WireReady{Type: wire.WireReadyType, Part: wire.WireMachinePartProxy, Build: 5, Pid: int64(cmd.Process.Pid)}) {
		t.Fatalf("строка «готов» посредника: %q", line)
	}
	c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetDeadline(testDeadline(t))
	r := bufio.NewReader(c)
	if l, _ := r.ReadString('\n'); l != fmt.Sprintf("proxy %d\n", cmd.Process.Pid) {
		t.Fatalf("ответ посредника на соединение: %q", l)
	}
	if !f.saidHas(fmt.Sprintf("proxy %d", cmd.Process.Pid)) {
		t.Fatal("посредник сказал «готов» раньше своего слова стенду")
	}
	second, _, secondOut, secondErr := proxyRun(t, fmt.Sprintf("proxy %d", port))
	if l, _ := secondOut.ReadString('\n'); l != "" {
		t.Fatalf("второй посредник на занятом порту сказал: %q", l)
	}
	if err := second.Wait(); err == nil || !strings.Contains(secondErr.String(), "занят") {
		t.Fatalf("второй посредник на занятом порту: выход %v, stderr %q", err, secondErr.String())
	}
	fmt.Fprintln(c, "вызов")
	if l, _ := r.ReadString('\n'); l != "echo вызов\n" {
		t.Fatalf("открытое соединение после отказа второму: %q", l)
	}
	closeInput()
	if err := cmd.Wait(); err != nil {
		t.Fatalf("посредник после закрытия ввода: %v", err)
	}
}
