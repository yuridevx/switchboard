package main

// Эталон потоку 3, шаг «группа ОС» (поток 7): процесс вышел сам, а его потомок и внук живут в своих сессиях ОС — кадр выхода называет их
// числом left.
import (
	"testing"

	"switchboard/keeper/wire"
)

func TestExitFrameCountsKinLeftInOwnSessions(t *testing.T) {
	h, _, kids := treeStand(t, "child")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	putFrame(o.c, wire.WireHoldFrameClose, nil)
	_, exit := o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 {
		t.Fatalf("выход после закрытия ввода: %+v", exit)
	}
	for _, pid := range kids {
		if !alive(pid) {
			t.Fatalf("потомок %d в своей сессии ОС не пережил обычный выход процесса", pid)
		}
	}
	if exit.Left != 2 {
		t.Fatalf("кадр выхода называет left = %d при живых потомке и внуке — ждали 2", exit.Left)
	}
}
