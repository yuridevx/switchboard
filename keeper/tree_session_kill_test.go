//go:build !darwin

package main

// Эталоны группы ОС для потока «держатель и дерево»: потомок и внук, ушедшие каждый в свою сессию ОС, снимаются по «убей».
// Источник: целевая архитектура, решение 4 — «всё потомство — в группе ОС, снятие целиком».
// На macOS этих эталонов нет: группа ОС программы там — группа процессов, из неё ушедший в свою сессию уходит и из-под снятия, а смерть
// держателя система программе не сообщает.
import (
	"os"
	"testing"
)

// «Убей» снимает и тех потомков, что ушли в свою сессию ОС.
func TestTreeKillTakesOwnSessionKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	writeFrame(o.c, 'k', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода после «убей»")
	}
	for _, pid := range kids {
		gone(t, "потомок в своей сессии", pid)
	}
}

// Программу сессии убили мимо держателя, выйти её никто не просил, — команды в своих сессиях ОС уходят вместе с ней: на 100 таких обрывов
// живых оставалось 39, и рядом с ними вставал новый процесс. Источник: опыт code-5, 23 дек. 2026, dev-lin (pmx6r0757-w867).
func TestProgramDeathTakesOwnSessionKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	p, _ := os.FindProcess(int(h.Pid))
	p.Kill()
	if _, exit := o.read(""); exit == nil || exit.Left != 0 {
		t.Fatalf("выход убитой программы: %+v, а должен быть left 0", exit)
	}
	for _, pid := range kids {
		gone(t, "команда убитой программы", pid)
	}
}

// Связь хозяина с держателем оборвалась — программа не умирала: её и её команды не трогают. Источник: pmx6r0757-w818, слово code-5.
func TestLostOwnerLeavesKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	o.c.Close()
	o, _ = attachHeld(t, h)
	defer o.c.Close()
	for _, pid := range append(kids, int(h.Pid)) {
		if !alive(pid) {
			t.Fatalf("процесс %d снят обрывом связи", pid)
		}
	}
}

// Держатель умер — его процесс снят системой. чьё: код.
func TestHolderDeathTakesProcess(t *testing.T) {
	h, _, _ := treeStand(t, "kin")
	p, _ := os.FindProcess(int(h.Holder))
	p.Kill()
	gone(t, "процесс держателя", h.Pid)
}
