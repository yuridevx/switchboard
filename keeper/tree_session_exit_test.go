package main

// Эталон последнего шага потока «держатель и дерево» — «снятие всего потомства»: обычный выход процесса снимает и потомков в своих сессиях ОС.
import "testing"

// Процесс вышел сам — потомки в своих сессиях сняты тоже.
func TestTreeExitTakesOwnSessionKids(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	putFrame(o.c, 'c', nil)
	if _, exit := o.read(""); exit == nil || exit.Code == nil || *exit.Code != 0 {
		t.Fatalf("выход после закрытия ввода: %+v", exit)
	}
	for _, pid := range kids {
		gone(t, "потомок в своей сессии", pid)
	}
}
