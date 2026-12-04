package hold

import (
	"errors"
	"fmt"
	"os"
	"time"

	"switchboard/keeper/wire"
)

// Группа ОС программы: всё её потомство живёт в одной группе системы — cgroup на Linux, задание на Windows, — и программа входит в неё до
// своего первого шага. Снятие одно: действие системы над группой целиком, ожидание «группа пуста» со сроком, число оставшихся.

// ErrNoGroup — группу ОС создать нельзя или программа в неё не вошла: программа не запущена.
var ErrNoGroup = errors.New(wire.WireHoldWordNoGroup)

func noGroup(why any) error { return fmt.Errorf("%w: %v", ErrNoGroup, why) }

// emptyWait — сколько ждать от системы «группа пуста» после снятия.
const emptyWait = 5 * time.Second

// exitKillsAll — обычный выход программы снимает всю её группу. Единственное место, где это включается: до решения владельца обычный выход
// снимает то же, что раньше (Linux — группу процесса, Windows — задание), а остальных только считает.
const exitKillsAll = false

// Program — что запустить в группе: команда, папка, ввод и вывод. Окружение — как у запускающего; нет ввода или вывода — пустое устройство.
type Program struct {
	Argv                  []string
	Dir                   string
	Stdin, Stdout, Stderr *os.File
}

// files — ввод и вывод программы по порядку; null — открытое для этого пустое устройство, закрывает его вызвавший.
func (p Program) files() (std [3]*os.File, null *os.File, err error) {
	std = [3]*os.File{p.Stdin, p.Stdout, p.Stderr}
	for i, f := range std {
		if f != nil {
			continue
		}
		if null == nil {
			if null, err = os.OpenFile(os.DevNull, os.O_RDWR, 0); err != nil {
				return std, nil, err
			}
		}
		std[i] = null
	}
	return std, null, nil
}

// End — программа вышла: снять и сосчитать. killed — группу уже сняли целиком (кадр «убей», предел): ждём «пусто» и считаем оставшихся —
// их быть не должно. Иначе — обычный выход: снято прежнее, остальные сосчитаны, число не ноль — не сбой. Группа убрана, если пуста.
func (t *Tree) End(killed bool) (left int) {
	if killed || exitKillsAll {
		t.Kill()
		left = t.empty(emptyWait)
	} else {
		left = t.reap()
	}
	t.close()
	return left
}
