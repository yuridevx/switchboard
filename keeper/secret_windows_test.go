package main

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Из PowerShell: sh на пути нет — строку исполняет PowerShell. Переменная видна и как $X, и как $env:X, код выхода — самой команды.
func TestSecretRunPowerShell(t *testing.T) {
	sys := filepath.Join(os.Getenv("SystemRoot"), "System32")
	t.Setenv("PATH", sys+string(os.PathListSeparator)+filepath.Join(sys, "WindowsPowerShell", "v1.0"))
	v := random(30)
	t.Setenv("WANT", v)
	asked := secretStand(t, map[string]map[string]string{"cf": {"CF_TOKEN": v}})
	for line, want := range map[string]int{
		`if ($CF_TOKEN -ne $env:WANT -or $env:CF_TOKEN -ne $env:WANT) { throw "не то" }`: 0,
		`cmd /c "exit 7"`:        7,
		`Get-Item C:\нет\такого`: 1,
	} {
		if code, out, err := sbSecret(t, "", "run", "cf", "--", line); code != want || err != nil {
			t.Errorf("%s: код %d, ждали %d: %v %s", line, code, want, err, out)
		}
	}
	os.Unsetenv("WANT")
	_, out, err := sbSecret(t, "", "run", "cf", "--", `Write-Output "сырое $CF_TOKEN"; [Console]::Error.WriteLine($env:CF_TOKEN); cmd /c "echo %CF_TOKEN%"`)
	if err != nil || strings.Contains(out, v) || strings.Count(out, sealed) != 3 || !strings.Contains(out, "сырое "+sealed) {
		t.Errorf("%v %s", err, out)
	}
	if last := (*asked)[len(*asked)-1]; last["run"] != "Write-Output" {
		t.Errorf("run: %v", last["run"])
	}
	// файл: путь — в переменной, после команды файла нет
	_, out, err = sbSecret(t, "", "run", "cf", "--file", "CF_TOKEN", "--", `Write-Output $CF_TOKEN; if ((Get-Content $CF_TOKEN).Length -ne 43) { exit 9 }`)
	if path := strings.TrimSpace(out); err != nil || path == "" || path == sealed {
		t.Errorf("файл: %v %s", err, out)
	} else if _, err := os.Stat(path); err == nil {
		t.Error("файл остался")
	}
}

// чьё: дизайн, «Команда sb»: команда кончилась — файла нет. Сигнала о закрытом выводе в Windows не бывает: вывод закрыли, пока она пишет, —
// она кончается отказом записи, и файл уходит с ней.
func TestSecretFileLeavesWhenOutputClosed(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "sb.exe")
	if b, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, b)
	}
	sys := filepath.Join(os.Getenv("SystemRoot"), "System32")
	for name, o := range map[string]struct{ path, line string }{
		"bash":       {os.Getenv("PATH"), `for i in $(seq 1000); do echo строка вывода; sleep 0.02; done`},
		"PowerShell": {sys + string(os.PathListSeparator) + filepath.Join(sys, "WindowsPowerShell", "v1.0"), `1..1000 | % { Write-Output "строка вывода"; Start-Sleep -Milliseconds 20 }`},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("PATH", o.path)
			t.Setenv("XDG_RUNTIME_DIR", dir)
			secretStand(t, map[string]map[string]string{"pem": {"KEY_FILE": random(40)}})
			r, w, _ := os.Pipe()
			cmd := exec.Command(bin, "secret", "run", "pem", "--file", "KEY_FILE", "--", o.line)
			cmd.Stdout = w
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			w.Close()
			io.ReadFull(r, make([]byte, 10))
			if left, _ := filepath.Glob(filepath.Join(dir, "*", "*")); len(left) != 1 {
				t.Errorf("файл с ключом у идущей команды: %d", len(left))
			}
			r.Close()
			done := make(chan error, 1)
			go func() { done <- cmd.Wait() }()
			select {
			case <-done:
			case <-time.After(15 * time.Second): // сама она шла бы двадцать
				cmd.Process.Kill()
				t.Error("команда не кончилась")
			}
			if left, _ := filepath.Glob(filepath.Join(dir, "*", "*")); len(left) > 0 {
				t.Errorf("файл с ключом остался: %d", len(left))
			}
		})
	}
}
