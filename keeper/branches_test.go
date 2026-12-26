package main

// Эталоны ожидаемых веток Keeper и держателя. Источник каждого свойства — нынешнее поведение кода (чьё: код). Тест утверждает наблюдаемое
// снаружи: состояние Keeper, живые процессы, запросы поддельному флоту, слово отказа, выход держателя. Срок, который проверяется, тест
// задаёт сам; ждёт он события стенда.
import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// Держатель не отдал выход Host и после «убей» (чьё: код): состояние Host — failed с причиной, новая сборка не запущена, Keeper на связи и
// отвечает состоянием. Рычаг — роль heir: Host убит, а его потомок держит трубу вывода — держатель дочитывает её дольше предела остановки.
func TestHostStuckAfterKillFailsAndKeeperAnswers(t *testing.T) {
	s := newStand(t)
	t.Cleanup(func() {
		for _, pid := range s.f.kids() {
			if p, err := os.FindProcess(pid); err == nil {
				p.Kill()
			}
		}
	})
	s.f.setPlan(s.f.hostPlan(1, "heir", nil))
	tn := fast
	tn.stop = 300 * time.Millisecond
	k := s.startWith(tn)
	s.until("Host сборки 1 работает, потомок назвал себя", func() bool { return running(k, 1)() && len(s.f.kids()) == 1 })
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Host failed", func() bool { return hostPart(k).State == "failed" })
	if v := stateOf(k); hostIn(v).Build != 1 || hostIn(v).Why == "" {
		t.Fatalf("состояние: %+v", hostIn(v))
	}
	r := s.f.ask(map[string]any{"type": "keeper.state", "id": "q1"})
	res, _ := r["result"].(map[string]any)
	h := hostRow(res)
	if r["ok"] != true || h["state"] != "failed" || h["build"] != float64(1) {
		t.Fatalf("ответ Keeper о состоянии: %v", r)
	}
	if s.f.hellosN() != 1 {
		t.Fatalf("подключений %d, ждали 1: Keeper терял связь", s.f.hellosN())
	}
	if _, err := os.Stat(s.home + "/host/data/env.json"); err != nil || hostEnv(s.home)["SB_BUILD"] != "1" {
		t.Fatalf("Host новой сборки запущен рядом с невышедшим: %v", hostEnv(s.home))
	}
}

// Два плана подряд, пока первый исполняется (чьё: код): ждущий план заменён следующим — исполнены первый и последний, за файлом среднего
// Keeper не приходил. Ответы флота идут в порядке вопросов; поздний ответ о старом плане — другой эталон.
func TestPlanWaitingIsReplacedByLater(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	// план 2 исполняется: Keeper стоит на скачивании его файла
	release := s.f.holdFile("host-2.tgz")
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Keeper пришёл за файлом сборки 2", func() bool { return s.f.got("host-2.tgz") == 1 })
	for _, build := range []int{3, 4} {
		asks := s.f.asksN()
		s.f.setPlan(s.f.hostPlan(build, "ok", nil))
		s.f.push(map[string]any{"type": "plan.changed"})
		s.until("вопрос о плане", func() bool { return s.f.asksN() > asks })
	}
	release()
	s.until("Host сборки 4 работает", running(k, 4))
	s.planned() // барьер: план 4 исполнен, ждущих нет
	if !running(k, 4)() || s.f.got("host-3.tgz") != 0 || s.f.got("host-4.tgz") != 1 {
		t.Fatalf("исполнен не последний план: состояние %+v, за файлом сборки 3 приходили %d раз, сборки 4 — %d",
			hostPart(k), s.f.got("host-3.tgz"), s.f.got("host-4.tgz"))
	}
}

// Хозяин не пришёл за выходом за предел ожидания (чьё: код): держатель вышел сам, его запись в procs убрана. Предел задаёт тест.
func TestHolderLeavesWhenOwnerNeverComes(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	h, exited := holdApp(t, home, sessID, "host", "KEEPER_TEST_APP=quit", "KEEPER_TEST_OWNER_WAIT=200ms")
	gone(t, "процесс", h.Pid)
	waitChan(t, "держатель вышел без хозяина", exited)
	if alive(h.Holder) {
		t.Fatal("держатель жив")
	}
	if now, ok := heldOf(home, sessID); ok {
		t.Fatalf("запись procs осталась: %+v", now)
	}
}

// Вопрос о плане молчит дольше предела (чьё: факт — прод, 23 дек. 2026: rog-wsl на связи осталась на прежней сборке, один вопрос не прошёл):
// отказ со словом timeout, соединение то же и живо; со следующим ответом флота на ping Keeper спрашивает сам, без вести о плане, и план исполняется.
func TestSilentPlanAnswerTimesOutAndIsAskedAgain(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	s.f.holdPlan() // ответ на вопрос при подключении придержан до конца теста
	tn := fast
	tn.planWait = time.Second
	tn.ping = 5 * time.Second
	k := s.startWith(tn)
	s.until("отказ вопросу о плане", func() bool { return s.n("plan_refused") > 0 })
	if s.n("plan_refused", "word", "timeout") != 1 {
		t.Fatal("слово отказа — не timeout: " + journalText(s.home))
	}
	// соединение живо: Keeper отвечает по нему
	r := s.f.ask(map[string]any{"type": "keeper.state", "id": "q1"})
	if r["ok"] != true {
		t.Fatalf("ответ Keeper о состоянии: %v", r)
	}
	s.until("Host сборки 1 работает", running(k, 1))
	if s.f.hellosN() != 1 || s.f.asksN() != 2 || s.n("plan_refused") != 1 {
		t.Fatalf("подключений %d (ждали 1), вопросов о плане %d (ждали 2), отказов %d (ждали 1)", s.f.hellosN(), s.f.asksN(), s.n("plan_refused"))
	}
}

// Служба дважды отказала вопросу временным сбоем (чьё: факт — прод, «records_failed: Network connection lost»): Keeper спрашивает со следующими
// ответами флота на ping, в журнале одна строка на весь ряд; служба ожила — план исполняется.
func TestFailedPlanAnswerIsAskedAgainWithOneLine(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	s.f.locked(func() { s.f.planRefuse = "records_failed" })
	tn := fast
	tn.ping = 2 * time.Second
	k := s.startWith(tn)
	s.until("третий вопрос о плане", func() bool { return s.f.asksN() >= 3 })
	if s.n("plan_refused") != 1 || s.n("plan_refused", "word", "records_failed") != 1 {
		t.Fatalf("строк отказа %d, ждали одну: %s", s.n("plan_refused"), journalText(s.home))
	}
	s.f.locked(func() { s.f.planRefuse = "" })
	s.until("Host сборки 1 работает", running(k, 1))
}

// Отказ «такой сборки нет» — ответ каталога, а не молчание (чьё: код): со связью он не повторяется.
func TestCatalogRefusalIsAnAnswer(t *testing.T) {
	for word, again := range map[string]bool{"not_found": false, "bad_input": false, "bad_key": false, "timeout": true, "records_failed": true, "module_failed": true} {
		if unanswered(word) != again {
			t.Errorf("%s: спрашивать снова — %v, ждали %v", word, !again, again)
		}
	}
}

// Сеть не отдала файл сборки (чьё: факт — прод, 21–23 дек. 2026: rog-wsl, DNS не ответил при скачивании сборок 126, 128, 129 и 134 — машина на связи
// стояла на прежней сборке до 17 часов, пять выкладок красные): это не сбой части, а прежний Host работает; пока связь жива, Keeper берёт план
// снова сам, без вести о нём, и сборка встаёт.
func TestLostDownloadIsTriedAgainWhileLinkLives(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	tn := fast
	tn.ping = 2 * time.Second
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	s.f.locked(func() { s.f.fileCode["host-2.tgz"] = lostFile })
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("за файлом пришли снова или назван сбой", func() bool { return s.f.got("host-2.tgz") > 3 || s.f.ledgerHas("host.failed", "") })
	if v := stateOf(k); s.f.ledgerHas("host.failed", "") || hostIn(v).State != "ready" || hostIn(v).Build != 1 || hostIn(v).Why == "" {
		t.Fatalf("обрыв сети назван сбоем части или причины не видно: %+v: %s", hostIn(v), journalText(s.home))
	}
	s.f.locked(func() { delete(s.f.fileCode, "host-2.tgz") })
	s.until("Host сборки 2 работает", running(k, 2))
	if s.f.hellosN() != 1 {
		t.Fatalf("подключений %d, ждали 1: план взят снова не по новой связи", s.f.hellosN())
	}
}

// Сеть не отдала файл Keeper плана (чьё: факт — прод, 21–23 дек. 2026, сборки 128, 129, 134): то же — без сбоя, с повтором, пока связь жива.
func TestLostKeeperFileIsTriedAgainWhileLinkLives(t *testing.T) {
	s := newStand(t)
	_, tn := keeperFile(t, []byte("прежний файл"))
	tn.ping = 2 * time.Second
	next, _ := os.ReadFile(self())
	part := s.f.keeperPart("k2", 2, next)
	name := part["sha256"].(string)
	s.f.locked(func() { s.f.fileCode[name] = lostFile })
	s.f.setPlan(s.f.partsPlan(1, part, s.f.hostPart("h1", 1, "ok")))
	k := s.startWith(tn)
	s.until("за файлом пришли снова или назван сбой", func() bool { return s.f.got(name) > 3 || s.f.ledgerHas("keeper.failed", "") })
	if s.f.ledgerHas("keeper.failed", "") || partOf(k, "keeper").Why == "" {
		t.Fatalf("обрыв сети назван сбоем Keeper или причины не видно: %s", journalText(s.home))
	}
}

// Ссылка плана отвечает 403 — истекла (случай из журнала прода; чьё: код): сбой со словом download_failed и кодом ответа, ссылки нет ни в
// причине, ни в журнале флота, ни в журнале машины; Host прежней сборки — тот же процесс — работает дальше.
func TestExpiredLinkFailsWithoutLinkAndHostRuns(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	old, _ := heldOf(s.home, "host")
	p := s.f.hostPlan(2, "ok", nil)
	s.f.locked(func() { s.f.fileCode["host-2.tgz"] = 403 })
	s.f.setPlan(p)
	s.f.push(map[string]any{"type": "plan.changed"})
	// запись журнала флота — последний шаг сбоя: состояние Host к ней уже записано
	s.until("сбой в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "") })
	v := stateOf(k)
	if hostIn(v).State != "ready" || hostIn(v).Build != 1 || !strings.Contains(hostIn(v).Why, "download_failed") || !strings.Contains(hostIn(v).Why, "403") {
		t.Fatalf("состояние: %+v", hostIn(v))
	}
	if now, _ := heldOf(s.home, "host"); now.Pid != old.Pid || !alive(old.Pid) {
		t.Fatalf("Host прежней сборки не тот: был pid %d, стал %d", old.Pid, now.Pid)
	}
	s.f.mu.Lock()
	ledger, _ := json.Marshal(s.f.ledger)
	s.f.mu.Unlock()
	if !s.f.ledgerHas("host.failed", "download_failed") {
		t.Fatalf("в журнале флота нет слова download_failed: %s", ledger)
	}
	for where, text := range map[string]string{"причина": hostIn(v).Why, "журнал флота": string(ledger), "журнал машины": journalText(s.home)} {
		if strings.Contains(text, "Signature") || strings.Contains(text, "/files/") {
			t.Fatalf("ссылка плана попала в %s: %s", where, text)
		}
	}
}
