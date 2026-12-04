package main

// Эталоны группы ОС держателя на Linux: cgroup v2 под группой службы. Источник: тикет шага 2 потока 3 и дизайн держателя, блок
// «Потомство — в группе ОС».
import (
	"path/filepath"
	"strings"
	"switchboard/keeper/hold"
	"testing"
)

// Обычный выход при живых потомке и внуке в своих сессиях ОС: их не снимают, а считают — left 2, держатель вышел. Не сбой: полное снятие
// при обычном выходе включается отдельным решением владельца.
// Источник: эталон перехода потока 7, дизайн host-s7: left = 2.
func TestExitCountsOwnSessionKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'c', nil)
	_, exit := o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 || exit.Left != 2 {
		t.Fatalf("выход: %+v, а должен быть код 0 и left 2", exit)
	}
	gone(t, "держатель", h.Holder)
	for _, pid := range kids {
		if !alive(pid) {
			t.Fatalf("потомок %d снят обычным выходом", pid)
		}
	}
}

// «Убей» при потомке и внуке в своих сессиях ОС: группа пуста — left 0.
func TestKillLeavesNobody(t *testing.T) {
	h, _, _ := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'k', nil)
	if _, exit := o.read(""); exit == nil || exit.Left != 0 {
		t.Fatalf("выход после «убей»: %+v, а должен быть left 0", exit)
	}
}

// Группу создать нельзя — слово no_group в stderr держателя, записи о процессе нет, программа не запущена. Группа службы не названа; названа
// папка, которая не группа ОС.
func TestNoGroupRefusesStart(t *testing.T) {
	for name, group := range map[string]string{"не названа": "", "не группа ОС": t.TempDir()} {
		t.Run(name, func(t *testing.T) {
			home := t.TempDir()
			t.Cleanup(func() { killHolders(home) })
			f := newFleet(t)
			h, _, errText := holdWith(t, home, []string{"--id", sessID, "--owner", "host"}, "SB_CGROUP="+group, "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=mute")
			said := errText() // держатель вышел
			if _, ok := heldOf(home, sessID); h.Port != 0 || ok || !strings.Contains(said, "no_group") {
				t.Fatalf("строка о себе %+v, запись есть: %v, stderr %q", h, ok, said)
			}
			if f.saidHas("mute") {
				t.Fatal("программа запущена без группы ОС")
			}
		})
	}
}

// Двадцать запусков и остановок — «убей» и обычный выход через раз: пустые группы p/* не копятся, после каждой остановки группа убрана.
func TestRunsLeaveNoGroups(t *testing.T) {
	group := subGroup(t, "runs")
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	for i := 0; i < 20; i++ {
		h, exited := holdApp(t, home, sessID, "host", "SB_CGROUP="+group)
		o, _ := attachHeld(t, h)
		hold.WriteFrame(o.c, []byte{'k', 'c'}[i%2], nil)
		if _, exit := o.read(""); exit == nil || exit.Left != 0 {
			t.Fatalf("запуск %d: выход %+v", i, exit)
		}
		o.c.Close()
		waitChan(t, "держатель вышел", exited)
	}
	if left, _ := filepath.Glob(filepath.Join(group, "p", "*", "cgroup.procs")); len(left) != 0 {
		t.Fatalf("после 20 остановок групп p/* осталось %d: %v", len(left), left)
	}
}
