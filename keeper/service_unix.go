//go:build linux || darwin

package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

// osShut — systemd и launchd поднимают службу после любого выхода.
func osShut() string { return "" }

// serviceWait — срок одной команды менеджера служб; остановка службы ждёт выхода keeper — он укладывается в свой предел остановки.
var serviceWait = 2 * time.Minute

// command — внешняя команда установки и снятия за срок serviceWait; отказ — её вывод словами.
func command(name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.WaitDelay = time.Second // потомок команды держит её вывод — не ждём его
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if ctx.Err() != nil {
		return text, fmt.Errorf("%s %s: не ответила за %v", name, strings.Join(args, " "), serviceWait)
	}
	if err != nil {
		return text, fmt.Errorf("%s %s: %v: %s", name, strings.Join(args, " "), err, text)
	}
	return text, nil
}

// removeHome — папка флота удалена целиком; работающий файл система удалять даёт.
func removeHome(home, _ string) (left string, err error) { return "", os.RemoveAll(home) }

func asService() bool       { return false }
func runService(string) int { return 1 }
