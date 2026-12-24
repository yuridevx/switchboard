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

// PartsGroup — группа частей машины, Host и посредника, рядом с p: потолок памяти программ сессий стоит на p, и части его не ждут.
const PartsGroup = "parts"

// emptyWait — сколько ждать от системы «группа пуста» после снятия.
const emptyWait = 5 * time.Second

// Program — что запустить в группе: команда, папка, ввод и вывод. Env — окружение программы; nil — как у запускающего.
type Program struct {
	Argv                  []string
	Dir                   string
	Env                   []string
	Stdin, Stdout, Stderr *os.File
}

// End — программа вышла: снять и сосчитать. whole — группу снимают целиком (кадр «убей», предел, смерть программы не по просьбе): ждём «пусто»
// и считаем оставшихся — их быть не должно. Иначе — выход по просьбе: что снято — у reap, остальные сосчитаны, число не ноль — не сбой. Группа
// убрана, если пуста.
func (t *Tree) End(whole bool) (left int) {
	if whole {
		t.Kill()
		left = t.empty(emptyWait)
	} else {
		left = t.reap()
	}
	t.close()
	return left
}
