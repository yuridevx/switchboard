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

// Запись демона: стартует с компьютером и поднимается после выхода, работает от пользователя установки с его домашней папкой; строка
// запуска — файл и run --name <флот>, знаки XML в пути экранированы.
func TestPlistText(t *testing.T) {
	p := plistText("switchboard2-keeper-home", "/Users/u/.switchboard2/a&b/keeper", "home", "u", "/Users/u")
	for _, part := range []string{
		"<key>Label</key>\n\t<string>switchboard2-keeper-home</string>",
		"<array>\n\t\t<string>/Users/u/.switchboard2/a&amp;b/keeper</string>\n\t\t<string>run</string>\n\t\t<string>--name</string>\n\t\t<string>home</string>\n\t</array>",
		"<key>UserName</key>\n\t<string>u</string>",
		"<key>HOME</key>\n\t\t<string>/Users/u</string>",
		"<key>RunAtLoad</key>\n\t<true/>",
		"<key>KeepAlive</key>\n\t<true/>",
	} {
		if !strings.Contains(p, part) {
			t.Fatalf("в записи демона нет %q:\n%s", part, p)
		}
	}
}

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
	svc := osService(fleet).(launchd)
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
	if svc.loaded() || fileStat(svc.plist()) != nil {
		t.Fatal("после снятия демон или его запись остались")
	}
	if err := svc.Check(nil); err != nil {
		t.Fatalf("проверка после снятия: %v", err)
	}
}
