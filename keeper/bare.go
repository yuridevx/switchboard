package main

// Установка без службы ОС: keeper install --bare — там, где менеджера служб нет: контейнер, под, флот в коробке. Проверка, приём
// приглашения и файлы те же, а запускает keeper run и поднимает его после подмены себя (код 3) тот, кто ставил. В контейнере это цикл
// оболочки, а не перезапуск контейнера: с его первым процессом система снимает все остальные, и каждая подмена Keeper убивала бы сессии.
// Снимает такую машину тоже он — отзывом пропуска и удалением контейнера: keeper uninstall убирает службу ОС, а её здесь нет.
import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"switchboard/keeper/hold"
)

type bareService struct{ fleet string }

// Check — до приёма приглашения: папка флота свободна, пользователь не root, группы ОС отданы этому пользователю.
func (s bareService) Check(*bufio.Reader) error {
	home, err := homeDir(s.fleet)
	if err != nil {
		return err
	}
	if fileStat(filepath.Join(home, "machine.key")) != nil {
		return fmt.Errorf("в папке %s машина уже стоит: запускает её keeper run", home)
	}
	if os.Geteuid() == 0 {
		return errors.New("под root машина не ставится: Claude Code под root не идёт в режиме «разрешено всё» — поставь от обычного пользователя")
	}
	return groupProbe(ownGroup())
}

// Register — службы нет: файлы на месте, запускает тот, кто ставил.
func (bareService) Register(string) error { return nil }

// Remove, Clean — договор службы: снятие без службы ОС сюда не приходит.
func (bareService) Remove() error { return nil }
func (bareService) Clean() error  { return nil }

// groupProbe — держатель сможет вести программы в группах ОС: пустая программа рождается в группе под group тем же путём, что у держателя,
// и выходит. Прав нет — первая же часть машины не запустилась бы уже после приёма приглашения.
func groupProbe(group string) error {
	me, err := os.Executable()
	if err != nil {
		return err
	}
	no := func(err error) error {
		return fmt.Errorf("группы процессов ОС этому пользователю не отданы (%s): %w — контейнеру нужны запись в группы (docker run --security-opt writable-cgroups=true), открытый вызов clone3 (--security-opt seccomp=unconfined) и папка группы во владении пользователя", group, err)
	}
	// имя — своё у каждой установки: общую папку кончившая убрала бы под соседней
	t, err := hold.NewTree(group, "p/install."+newID(), false)
	if err != nil {
		return no(err)
	}
	null, err := os.OpenFile(os.DevNull, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	defer null.Close()
	_, wait, err := t.Start(hold.Program{Argv: []string{me, "version"}, Stdin: null, Stdout: null, Stderr: null})
	if err == nil {
		wait()
	}
	t.End(false)
	if err != nil {
		return no(err)
	}
	return nil
}
