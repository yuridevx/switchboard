package main

import (
	"bufio"
	"fmt"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Настоящий launchd: установка заводит демона, он запущен от пользователя установки с его домашней папкой и строкой run --name <флот>;
// имя занято — проверка отказывает; снятие убирает демона и запись, имя свободно. Идёт там, где sudo не спрашивает пароль (раннер CI).
func TestDaemonInstallAndRemove(t *testing.T) {
	if exec.Command("sudo", "-n", "true").Run() != nil {
		t.Skip("sudo спрашивает пароль: настоящий демон здесь не ставится")
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	fleet := fmt.Sprintf("t%d", os.Getpid())
	// вместо keeper — программа, которая говорит тесту, кем и как её запустили, и живёт дальше
	bin := filepath.Join(t.TempDir(), "keeper")
	script := fmt.Sprintf("#!/bin/bash\nexec 3<>/dev/tcp/127.0.0.1/%d\necho \"$(id -un) $HOME $*\" >&3\nexec 3>&-\nexec sleep 600\n", ln.Addr().(*net.TCPAddr).Port)
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	svc := realService(fleet)
	plist := "/Library/LaunchDaemons/switchboard2-keeper-" + fleet + ".plist"
	loaded := func() bool {
		return exec.Command("launchctl", "print", "system/switchboard2-keeper-"+fleet).Run() == nil
	}
	defer svc.Remove()
	if err := svc.Check(nil); err != nil {
		t.Fatalf("проверка до установки: %v", err)
	}
	if err := svc.Register(bin); err != nil {
		t.Fatalf("установка: %v", err)
	}
	ln.(*net.TCPListener).SetDeadline(time.Now().Add(30 * time.Second))
	c, err := ln.Accept()
	if err != nil {
		t.Fatalf("демон не запущен: %v", err)
	}
	c.SetDeadline(time.Now().Add(30 * time.Second))
	said, _ := bufio.NewReader(c).ReadString('\n')
	c.Close()
	u, _ := user.Current()
	if want := fmt.Sprintf("%s %s run --name %s\n", u.Username, u.HomeDir, fleet); said != want {
		t.Fatalf("демон запущен как %q, а должен %q", said, want)
	}
	if err := svc.Check(nil); err == nil || !strings.Contains(err.Error(), "уже стоит: сначала keeper uninstall") {
		t.Fatalf("проверка при занятом имени: %v", err)
	}
	if err := svc.Remove(); err != nil {
		t.Fatalf("снятие: %v", err)
	}
	if loaded() || isFile(plist) {
		t.Fatal("после снятия демон или его запись остались")
	}
	if err := svc.Check(nil); err != nil {
		t.Fatalf("проверка после снятия: %v", err)
	}
}
