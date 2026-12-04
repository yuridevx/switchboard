package main

import (
	"testing"

	"github.com/coder/websocket"
)

// Вход подтверждает hello.ok: соединение, которое флот не принял, вопроса о плане не даёт — Keeper представился дважды, а плана не
// спросил; вопрос приходит после первого hello.ok.
func TestPlanAskedOnlyAfterHelloOk(t *testing.T) {
	s := newStand(t)
	first := s.f.holdHello()
	s.start()
	s.until("Keeper представился", func() bool { return s.f.hellosN() == 1 })
	// первое соединение флот закрывает без hello.ok словом, после которого подключаются снова; второе — придержано
	s.f.locked(func() { s.f.closeWith = "bad_frame" })
	second := s.f.holdHello()
	first()
	s.until("Keeper представился снова", func() bool { return s.f.hellosN() == 2 })
	s.f.locked(func() { s.f.closeWith = "" })
	if n := s.f.asksN(); n != 0 || s.n("link_open") != 0 {
		t.Fatalf("план спрошен до hello.ok: вопросов %d, строк link_open %d", n, s.n("link_open"))
	}
	second()
	s.until("вопрос о плане", func() bool { return s.f.asksN() > 0 })
	s.f.mu.Lock()
	welcomed := s.f.asks[0]["welcomed"]
	s.f.mu.Unlock()
	if welcomed != 1 || s.n("link_open") != 1 {
		t.Fatalf("вопрос о плане: принятых соединений к нему %v, строк link_open %d", welcomed, s.n("link_open"))
	}
}

// Второй Keeper той же машины вытеснил первый: флот закрыл соединение словом replaced — связь остановлена строкой link_stopped,
// новых подключений нет.
func TestReplacedStopsLink(t *testing.T) {
	s := newStand(t)
	s.start()
	s.until("Keeper на связи", s.f.online)
	s.f.mu.Lock()
	c := s.f.conn
	s.f.mu.Unlock()
	c.Close(websocket.StatusNormalClosure, "replaced")
	s.until("связь остановлена", func() bool { return s.n("link_stopped") > 0 || s.f.hellosN() > 1 })
	if s.f.hellosN() != 1 || s.n("link_stopped", "word", "replaced") != 1 {
		t.Fatalf("вытесненный Keeper стучится: подключений %d, строк link_stopped со словом replaced %d", s.f.hellosN(), s.n("link_stopped", "word", "replaced"))
	}
}

// Отказ 403 при подключении без слова отказа — обычный обрыв: пауза и новая попытка, связь не остановлена.
func TestDialRefusedWithoutWordKnocksAgain(t *testing.T) {
	s := newStand(t)
	s.f.locked(func() { s.f.dialCode = 403 })
	s.start()
	s.until("второе подключение или остановка связи", func() bool { return s.f.hellosN() > 0 || s.n("link_stopped") > 0 })
	s.f.mu.Lock()
	knocks := s.f.knocks
	s.f.mu.Unlock()
	if s.f.hellosN() != 1 || knocks != 2 || s.n("link_stopped") != 0 {
		t.Fatalf("после отказа 403: подключений %d, приветствий %d, строк link_stopped %d", knocks, s.f.hellosN(), s.n("link_stopped"))
	}
}
