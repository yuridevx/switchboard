//go:build !darwin

package main

// Эталоны группы ОС для потока «держатель и дерево»: потомок и внук, ушедшие каждый в свою сессию ОС, снимаются по «убей».
// Источник: целевая архитектура, решение 4 — «всё потомство — в группе ОС, снятие целиком».
// На macOS этих эталонов нет: группа ОС программы там — группа процессов, из неё ушедший в свою сессию уходит и из-под снятия, а смерть
// держателя система программе не сообщает.
import (
	"os"
	"testing"

	"switchboard/keeper/hold"
)

// «Убей» снимает и тех потомков, что ушли в свою сессию ОС.
func TestTreeKillTakesOwnSessionKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'k', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода после «убей»")
	}
	for _, pid := range kids {
		gone(t, "потомок в своей сессии", pid)
	}
}

// Держатель умер — его процесс снят системой. чьё: код.
func TestHolderDeathTakesProcess(t *testing.T) {
	h, _, _ := treeStand(t, "kin")
	p, _ := os.FindProcess(int(h.Holder))
	p.Kill()
	gone(t, "процесс держателя", h.Pid)
}
