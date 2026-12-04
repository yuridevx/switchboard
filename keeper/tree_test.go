package main

// Эталоны дерева процессов держателя на настоящей системе: Linux и Windows. Потомки — fakeApp в режимах kin и child (stand_test.go).
import (
	"os"
	"switchboard/keeper/hold"
	"testing"
)

// treeStand — держатель с fakeApp в режиме mode; возврат — когда потомок и внук назвали себя стенду.
func treeStand(t *testing.T, mode string) (heldFile, *fleet, []int) {
	t.Helper()
	home := t.TempDir()
	f := newFleet(t)
	t.Cleanup(func() {
		killHolders(home)
		for _, pid := range f.kids() {
			if p, err := os.FindProcess(pid); err == nil {
				p.Kill()
			}
		}
	})
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP="+mode)
	f.b.until(t, "потомок и внук назвали себя", func() bool { return len(f.kids()) == 2 })
	return h, f, f.kids()
}

// «Убей» снимает процесс вместе с потомком и внуком его группы. чьё: код.
func TestTreeKillTakesKin(t *testing.T) {
	h, _, kids := treeStand(t, "kin")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'k', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода после «убей»")
	}
	for _, pid := range kids {
		gone(t, "потомок", pid)
	}
}

// Процесс вышел сам — потомок и внук его группы сняты: трубы вывода они не держат, группа пуста. чьё: код.
func TestTreeExitTakesKin(t *testing.T) {
	h, _, kids := treeStand(t, "kin")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'c', nil)
	if _, exit := o.read(""); exit == nil || exit.Code == nil || *exit.Code != 0 {
		t.Fatalf("выход после закрытия ввода: %+v", exit)
	}
	for _, pid := range kids {
		gone(t, "потомок", pid)
	}
}

// Держатель умер — его процесс снят системой. чьё: код.
func TestHolderDeathTakesProcess(t *testing.T) {
	h, _, _ := treeStand(t, "kin")
	p, _ := os.FindProcess(int(h.Holder))
	p.Kill()
	gone(t, "процесс держателя", h.Pid)
}

// Глухой процесс: закрытие ввода его не завершает, «убей» — завершает. чьё: код.
func TestDeafAppNeedsKill(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	f := newFleet(t)
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=deaf")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'c', nil)
	f.b.until(t, "процесс увидел конец ввода", func() bool { return f.saidHas("deaf") })
	if !alive(h.Pid) {
		t.Fatal("глухой процесс вышел по закрытию ввода")
	}
	hold.WriteFrame(o.c, 'k', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода после «убей»")
	}
	gone(t, "глухой процесс", h.Pid)
}

// Вывод после выхода: трубу держит потомок вне группы ОС программы — выход не висит, держатель отдаёт его, закрыв трубы по сроку
// дочитывания. Источник: тикет шага 2 потока 3, пункт 6.
func TestExitNotHungByPipeHeldOutside(t *testing.T) {
	home := t.TempDir()
	f := newFleet(t)
	t.Cleanup(func() {
		killHolders(home)
		for _, pid := range f.kids() {
			if p, err := os.FindProcess(pid); err == nil {
				p.Kill()
			}
		}
	})
	// --detach-children: на Windows задание отпускает потомка, который уходит сам (KEEPER_TEST_LEAVE — как держатель сессии), и он переживает программу
	h, _, errText := holdWith(t, home, []string{"--id", sessID, "--owner", "host", "--detach-children"}, "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=pipe")
	if h.Port == 0 {
		t.Fatalf("держатель не написал о себе: %s", errText())
	}
	f.b.until(t, "потомок назвал себя", func() bool { return len(f.kids()) == 1 })
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	hold.WriteFrame(o.c, 'c', nil)
	_, exit := o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 {
		t.Fatalf("выход при трубе, которую держит потомок: %+v", exit)
	}
	if !alive(f.kids()[0]) {
		t.Fatal("потомок вне группы снят — трубу никто не держал, тест ничего не проверил")
	}
}
