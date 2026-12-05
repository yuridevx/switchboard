package main

import "testing"

// Два плана: план сменился на сборку 2, пока ответ о плане сборки 1 был в пути. Вопрос о плане — один за раз: второй уходит после ответа
// на первый, исполненным остаётся ответ на последний вопрос, Host — сборки 2, и перезапуск по запросу его не откатывает.
func TestLatePlanReplyDoesNotRollBack(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	release := s.f.holdPlan() // вопрос при подключении: ответ со сборкой 1 придержан
	k := s.start()
	s.until("первый вопрос о плане", func() bool { return s.f.asksN() == 1 })
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	// барьер: кадры идут по порядку — ответ на запрос состояния значит, что весть об изменении плана уже обработана
	s.f.ask(map[string]any{"type": "keeper.state", "id": "order"})
	if n := s.f.asksN(); n != 1 {
		t.Fatalf("вопрос о плане — один за раз: в пути %d, ждали 1", n)
	}
	s.f.mu.Lock()
	trace := s.f.asks[0]["trace"]
	s.f.mu.Unlock()
	release()
	s.until("второй вопрос о плане", func() bool { return s.f.asksN() == 2 })
	s.until("Host сборки 2 работает", running(k, 2))
	// барьер: Keeper записал, что сделал с ответом на первый вопрос (строка с его trace, какая — не важно), и актор после этого довёл до
	// конца перезапуск по запросу — всё, что ответ вызвал, исполнено
	s.until("ответ на первый вопрос дошёл до Keeper", func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		for _, l := range s.lines {
			if l["trace"] == trace {
				return true
			}
		}
		return false
	})
	s.f.push(map[string]any{"type": "part.restart", "part": "host"})
	s.until("перезапуск по запросу исполнен", func() bool { return s.f.ledgerHas("host.restarted", "") })
	s.until("Host работает", func() bool { return stateOf(k).Host.State == "running" })
	// сборка работающего держателя — в parts.json, при старте его записи о процессе
	h, _ := heldOf(s.home, "host")
	if p := partsOf(s.home)["host"]; stateOf(k).Host.Build != 2 || p.Build != 2 || p.Start != h.Start {
		t.Fatalf("поздний ответ о плане сборки 1 откатил Host: сборка %d, держатель %+v сборки %d — ждали 2", stateOf(k).Host.Build, h, p.Build)
	}
}
