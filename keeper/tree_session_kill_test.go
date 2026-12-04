package main

// Эталоны группы ОС для потока «держатель и дерево»: потомок и внук, ушедшие каждый в свою сессию ОС, снимаются по «убей».
// Источник: целевая архитектура, решение 4 — «всё потомство — в группе ОС, снятие целиком».
import (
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
