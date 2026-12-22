package main

import (
	"strings"
	"testing"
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
