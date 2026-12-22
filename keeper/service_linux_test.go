package main

import (
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"testing"
)

// Служба Linux глазами ОС: юнит на диске и команды systemctl и loginctl. Restart=always поднимает keeper, KillMode=process оставляет
// держателей жить при остановке службы, Delegate=yes отдаёт службе её группу ОС, DelegateSubgroup=main оставляет её корень пустым; строка запуска — файл в кавычках и run --name <флот>.
// Служба не стартовала — от неё в ОС ничего не остаётся, причина — словами команды; снятие убирает юнит и даёт systemd его забыть.
func TestLinuxServiceUnitAndCommands(t *testing.T) {
	bin, conf := t.TempDir(), t.TempDir()
	log, fail := filepath.Join(bin, "log"), filepath.Join(bin, "fail")
	// подставные systemctl и loginctl: пишут, чем их позвали; юнит известен, пока лежит на диске; есть файл fail — restart отказывает
	unit := filepath.Join(conf, "systemd", "user", "switchboard2-keeper-home.service")
	script := "#!/bin/sh\necho \"$(basename $0) $*\" >> " + log + "\ncase \"$*\" in\n*show*) [ -e " + unit + " ] && echo loaded || echo not-found ;;\n*restart*) [ -e " + fail + " ] && { echo 'не стартовала' >&2; exit 1; } ;;\nesac\nexit 0\n"
	for _, name := range []string{"systemctl", "loginctl"} {
		os.WriteFile(filepath.Join(bin, name), []byte(script), 0o755)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("XDG_CONFIG_HOME", conf)
	calls := func() string {
		b, _ := os.ReadFile(log)
		os.Remove(log)
		return strings.TrimSpace(string(b))
	}
	const file = "/home/u/.switchboard2/my fleet/keeper"
	svc := realService("home")
	if err := svc.Check(nil); err != nil {
		t.Fatalf("проверка, службы нет: %v", err)
	}
	calls()
	if err := svc.Register(file); err != nil {
		t.Fatalf("регистрация: %v", err)
	}
	b, _ := os.ReadFile(unit)
	for _, line := range []string{"Restart=always", "KillMode=process", "Delegate=yes", "DelegateSubgroup=main", `ExecStart="` + file + `" run --name home`, "WantedBy=default.target"} {
		if !strings.Contains("\n"+string(b), "\n"+line+"\n") {
			t.Fatalf("в юните нет строки %q:\n%s", line, b)
		}
	}
	u, _ := user.Current()
	if got, want := calls(), "loginctl enable-linger "+u.Username+"\nsystemctl --user daemon-reload\nsystemctl --user enable switchboard2-keeper-home.service\nsystemctl --user restart switchboard2-keeper-home.service"; got != want {
		t.Fatalf("команды регистрации:\n%s\nждали:\n%s", got, want)
	}
	if err := svc.Check(nil); err == nil || !strings.Contains(err.Error(), "уже стоит: сначала keeper uninstall") {
		t.Fatalf("проверка при стоящей службе: %v", err)
	}
	calls()
	if err := svc.Remove(); err != nil || isFile(unit) || calls() != "systemctl --user show --property=LoadState --value switchboard2-keeper-home.service\nsystemctl --user disable --now switchboard2-keeper-home.service\nsystemctl --user daemon-reload" {
		t.Fatalf("снятие: %v, юнит на диске %v", err, isFile(unit))
	}
	os.WriteFile(fail, nil, 0o600)
	if err := svc.Register(file); err == nil || !strings.Contains(err.Error(), "не стартовала") || isFile(unit) {
		t.Fatalf("служба не стартовала: %v, юнит на диске %v", err, isFile(unit))
	}
}
