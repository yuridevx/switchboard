package main

// Служба macOS — демон launchd этого флота: запись в /Library/LaunchDaemons, стартует с компьютером без входа в систему, работает от
// пользователя, который ставил машину (UserName). KeepAlive поднимает keeper после любого выхода. Запись демона и её загрузка в launchd
// требуют root: эти шаги идут через sudo, пароль спрашивает оно само — один раз, до приёма приглашения; остальное — от пользователя.
// Держатели уходят в свою сессию: при остановке службы launchd снимает только группу процессов keeper, держатели живут.
// Демон этого имени уже известен launchd — установка отказывает: сначала keeper uninstall.
import (
	"bufio"
	"encoding/xml"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
)

type launchd struct{ fleet string }

func osService(fleet string) service { return launchd{fleet} }

// daemonDir — папка записей демонов системы.
const daemonDir = "/Library/LaunchDaemons"

func (s launchd) label() string  { return serviceName(s.fleet) }
func (s launchd) target() string { return "system/" + s.label() }
func (s launchd) plist() string  { return filepath.Join(daemonDir, s.label()+".plist") }

// plistText — запись демона: только текст, действий нет. HOME — папка пользователя: демону launchd её не называет, а папка флота — под ней.
func plistText(label, bin, fleet, userName, home string) string {
	q := func(s string) string {
		var b strings.Builder
		xml.EscapeText(&b, []byte(s))
		return "<string>" + b.String() + "</string>"
	}
	var args strings.Builder
	for _, a := range append([]string{bin}, runArgs(fleet)...) {
		args.WriteString("\t\t" + q(a) + "\n")
	}
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	` + q(label) + `
	<key>ProgramArguments</key>
	<array>
` + args.String() + `	</array>
	<key>UserName</key>
	` + q(userName) + `
	<key>EnvironmentVariables</key>
	<dict>
		<key>HOME</key>
		` + q(home) + `
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>1</integer>
</dict>
</plist>
`
}

func sudo(args ...string) (string, error) { return command("sudo", args...) }

// loaded — launchd знает демон этого имени.
func (s launchd) loaded() bool {
	_, err := command("launchctl", "print", s.target())
	return err == nil
}

func (s launchd) Check(*bufio.Reader) error {
	if s.loaded() || fileStat(s.plist()) != nil {
		return fmt.Errorf("%s уже стоит: сначала keeper uninstall", s.label())
	}
	if _, err := exec.LookPath("sudo"); err != nil {
		return fmt.Errorf("демон macOS ставится от root, а sudo нет: %w", err)
	}
	// пароль sudo спрашивает здесь, с терминала: отказ приходит до приёма приглашения, запись демона пойдёт уже без вопроса
	if _, err := sudo("-v"); err != nil {
		return fmt.Errorf("демон macOS ставится от root: %w", err)
	}
	return nil
}

func (s launchd) Register(bin string) error {
	u, err := user.Current()
	if err != nil {
		return err
	}
	draft := bin + ".plist"
	if err := os.WriteFile(draft, []byte(plistText(s.label(), bin, s.fleet, u.Username, u.HomeDir)), 0o600); err != nil {
		return err
	}
	defer os.Remove(draft)
	// launchd берёт запись демона только от root и без записи для других
	if _, err = sudo("install", "-m", "644", "-o", "root", "-g", "wheel", draft, s.plist()); err == nil {
		_, err = sudo("launchctl", "bootstrap", "system", s.plist())
	}
	if err != nil {
		// от несостоявшейся службы в ОС ничего не остаётся; причина отказа — первая
		s.Remove()
	}
	return err
}

// Clean — рядом с демоном система для программ ничего не держит.
func (s launchd) Clean() error { return nil }

func (s launchd) Remove() error {
	if s.loaded() {
		if _, err := sudo("launchctl", "bootout", s.target()); err != nil {
			return err
		}
	}
	if fileStat(s.plist()) != nil {
		if _, err := sudo("rm", "-f", s.plist()); err != nil {
			return err
		}
	}
	return nil
}
