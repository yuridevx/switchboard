package main

// Служба Linux — единственная установка на Linux: юнит systemd --user этого флота, Restart=always поднимает keeper после любого выхода; linger — служба живёт без входа пользователя. KillMode=process — при остановке и перезапуске
// службы держатели и их процессы живут. Delegate=yes — группа ОС службы отдана ей: под ней держатель ведёт группы удерживаемых программ,
// systemd в поддерево не вмешивается. Рядом Keeper заводит юнит мест (group_linux.go): в нём программы живут со счётом памяти. Юнит этого имени уже известен systemd — установка отказывает: сначала keeper uninstall.
import (
	"bufio"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"strings"

	"switchboard/keeper/files"
)

type systemd struct{ fleet string }

// placesUnit — юнит мест программ этого флота.
func placesUnit(fleet string) string { return "switchboard2-places-" + fleet + ".service" }

func osService(fleet string) service { return systemd{fleet} }

func (s systemd) unit() string { return serviceName(s.fleet) + ".service" }

func (s systemd) unitPath() (string, error) {
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		u, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(u, ".config")
	}
	return filepath.Join(dir, "systemd", "user", s.unit()), nil
}

// unitText — юнит службы: только текст, действий нет.
func unitText(bin, fleet string) string {
	return fmt.Sprintf("[Unit]\nDescription=Switchboard keeper\nStartLimitIntervalSec=0\n\n[Service]\nExecStart=%q %s\nRestart=always\nRestartSec=1\nKillMode=process\nDelegate=yes\n\n[Install]\nWantedBy=default.target\n",
		bin, strings.Join(runArgs(fleet), " "))
}

func systemctl(args ...string) (string, error) {
	return command("systemctl", append([]string{"--user"}, args...)...)
}

// loadState — что systemd знает о юните; тем же вызовом видно, что менеджер служб пользователя доступен.
func (s systemd) loadState() (string, error) {
	out, err := systemctl("show", "--property=LoadState", "--value", s.unit())
	if err != nil {
		return "", fmt.Errorf("менеджер служб пользователя (systemd --user) недоступен: %w", err)
	}
	return out, nil
}

func (s systemd) Check(*bufio.Reader) error {
	state, err := s.loadState()
	if err != nil {
		return err
	}
	if state != "not-found" {
		return fmt.Errorf("%s уже стоит: сначала keeper uninstall", serviceName(s.fleet))
	}
	return nil
}

// Register — linger раньше юнита: отказ в нём приходит, пока служба ещё не запущена и ничего не подняла.
func (s systemd) Register(bin string) error {
	path, err := s.unitPath()
	if err != nil {
		return err
	}
	u, err := user.Current()
	if err != nil {
		return err
	}
	if _, err := command("loginctl", "enable-linger", u.Username); err != nil {
		return err
	}
	if err = files.Write(path, []byte(unitText(bin, s.fleet))); err == nil {
		for _, a := range [][]string{{"daemon-reload"}, {"enable", s.unit()}, {"restart", s.unit()}} {
			if _, err = systemctl(a...); err != nil {
				break
			}
		}
	}
	if err != nil {
		// от несостоявшейся службы в ОС ничего не остаётся; причина отказа — первая
		s.Remove()
		os.Remove(path)
	}
	return err
}

func (s systemd) Remove() error {
	path, err := s.unitPath()
	if err != nil {
		return err
	}
	state, err := s.loadState()
	if err != nil {
		return err
	}
	if state != "not-found" {
		if _, err := systemctl("disable", "--now", s.unit()); err != nil {
			return err
		}
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	// без этого systemd помнит снятый юнит, и следующая установка видит имя занятым
	_, err = systemctl("daemon-reload")
	return err
}

// Clean — юнит мест остановлен: процессов в нём больше нет, и его группу systemd убирает. Юнита нет — не ошибка: места могли не завестись.
func (s systemd) Clean() error {
	unit := placesUnit(s.fleet)
	if state, err := systemctl("show", "--property=LoadState", "--value", unit); err != nil || state == "not-found" {
		return err
	}
	_, err := systemctl("stop", unit)
	return err
}
