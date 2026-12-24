package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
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
