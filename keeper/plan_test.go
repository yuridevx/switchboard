package main

// Эталоны плана: сборка, которая не встала, не запирает машину; plan.json — без ссылок; план без хэша не исполняется; вопрос о плане —
// один за раз. Источник свойств — карточки качества группы Keeper (совет группы 3 дек.); тест ждёт события стенда.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Установка не состоялась, Host нет (ссылка ответила 403): тот же план с рабочей ссылкой ставит и запускает сборку — машина не заперта до
// плана с другим номером. В plan.json — номер и хэши, ссылок нет.
func TestFailedInstallIsRetriedBySamePlan(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.locked(func() { s.f.fileCode["host-2.tgz"] = 403 })
	k := s.start()
	s.until("сбой установки в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "403") })
	if v := stateOf(k); v.Host.State != "failed" || v.Host.Build != 0 {
		t.Fatalf("состояние после сбоя установки: %+v", v.Host)
	}
	s.f.locked(func() { delete(s.f.fileCode, "host-2.tgz") })
	s.planned() // тот же план
	s.planned() // барьер: план выше исполнен
	if !running(k, 2)() || s.n("host_start") != 1 {
		t.Fatalf("тот же план не поставил сборку: запусков %d, состояние %+v", s.n("host_start"), stateOf(k).Host)
	}
	b, _ := os.ReadFile(filepath.Join(s.home, "plan.json"))
	var saved plan
	if json.Unmarshal(b, &saved) != nil || saved.Build != 2 || saved.Host.Sha256 == "" || saved.Keeper.Sha256 == "" || strings.Contains(string(b), "url") {
		t.Fatalf("plan.json — номер и хэши без ссылок: %s", b)
	}
}

// Host в failed на сборке 1, план 2 не встал (архив не тот): host.build остаётся 1, номер неудачи — в причине и в поле plan; host.restart
// поднимает сборку 1, а не отвечает «сборки 2 нет на диске».
func TestFailedInstallKeepsHostBuildAndRestartRaisesIt(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "crash", nil))
	s.start()
	s.until("Host сборки 1 failed", func() bool { return s.n("host_failed") == 1 })
	p := s.f.hostPlan(2, "ok", nil)
	p["host"].(map[string]any)["sha256"] = strings.Repeat("0", 64)
	s.f.setPlan(p)
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("сбой установки сборки 2", func() bool { return s.f.ledgerHas("host.failed", "sha256") })
	res := s.f.ask(map[string]any{"type": "keeper.state", "id": "q1"})["result"].(map[string]any)
	h := res["host"].(map[string]any)
	if h["state"] != "failed" || h["build"] != float64(1) || res["plan"] != float64(2) || !strings.Contains(h["why"].(string), "Host 2") {
		t.Fatalf("состояние после несостоявшейся установки: %v", res)
	}
	s.f.ask(map[string]any{"type": "host.restart", "id": "q2"})
	// запрос поднял сборку 1; она падает дважды — третий failed: после него актор ничего не ждёт
	s.until("перезапуск по запросу исполнен", func() bool { return s.n("host_failed") == 3 })
	if n := s.n("host_start", "build", 1); n != 4 || s.n("host_start") != 4 {
		t.Fatalf("host.restart не поднял сборку 1: её запусков %d, всех %d — ждали 4: %s", n, s.n("host_start"), journalText(s.home))
	}
}

// Старт с диска без флота: в plan.json сборка, которой на диске нет, и другой файл Keeper. Ссылок в плане с диска нет — это не сбой:
// Host остановлен, строк сбоя нет ни в журнале машины, ни для журнала флота; сборку и подмену принесёт план флота.
func TestSavedPlanWithoutBuildOnDiskWaitsForFleet(t *testing.T) {
	s := newStand(t)
	os.WriteFile(filepath.Join(s.home, "plan.json"), []byte(`{"build":5,"host":{"sha256":"aa"},"keeper":{"sha256":"bb"}}`), 0o600)
	s.conf("http://127.0.0.1:1") // флота нет
	k := s.start()
	s.until("план с диска разобран", func() bool { return s.n("plan_waits", "build", 5) > 0 || s.n("host_failed") > 0 })
	k.Stop() // барьер: план исполнен до конца, подмена себя — его последний шаг
	if v := stateOf(k); v.Host.State != "stopped" || s.n("host_failed")+s.n("keeper_failed")+s.n("ledger") != 0 {
		t.Fatalf("план с диска без сборки записан сбоем: состояние %+v: %s", v.Host, journalText(s.home))
	}
}

// План без sha256 архива не исполняется, даже когда папка сборки с меткой лежит на диске: сбой со словом download_failed, Host не запущен.
func TestPlanWithoutHashIsRefused(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	k.Stop()
	killHolders(s.home)
	os.Remove(filepath.Join(s.home, "plan.json"))
	p := s.f.hostPlan(1, "ok", nil)
	p["host"].(map[string]any)["sha256"] = ""
	s.f.setPlan(p)
	k2 := s.start()
	s.until("план без хэша разобран", func() bool { return s.n("host_start") == 2 || s.f.ledgerHas("host.failed", "") })
	if v := stateOf(k2); !s.f.ledgerHas("host.failed", "download_failed") || s.n("host_start") != 1 || v.Host.State != "failed" {
		t.Fatalf("план без sha256 исполнен с диска: запусков %d, состояние %+v", s.n("host_start"), v.Host)
	}
}

// Вопрос о плане — один за раз: весть об изменении, пока вопрос в пути, второго вопроса не шлёт; ответ на первый отброшен строкой с его
// trace, после него Keeper спрашивает ещё раз — исполнен ответ на последний вопрос. Сборка 1 из отброшенного ответа не ставилась.
func TestPlanIsAskedOneAtATime(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	release := s.f.holdPlan() // вопрос при подключении: ответ со сборкой 1 придержан
	k := s.start()
	s.until("первый вопрос о плане", func() bool { return s.f.asksN() == 1 })
	s.f.push(map[string]any{"type": "plan.changed"})
	s.f.ask(map[string]any{"type": "keeper.state", "id": "q1"}) // кадры идут по порядку: весть об изменении уже обработана
	if n := s.f.asksN(); n != 1 {
		t.Fatalf("вопросов о плане в пути %d, ждали 1", n)
	}
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.f.mu.Lock()
	trace := s.f.asks[0]["trace"]
	s.f.mu.Unlock()
	release()
	s.until("второй вопрос о плане", func() bool { return s.f.asksN() == 2 })
	s.until("Host сборки 2 работает", running(k, 2))
	s.planned() // барьер: всё, что актор брал, исполнено
	b, _ := os.ReadFile(filepath.Join(s.home, "plan.json"))
	var saved plan
	json.Unmarshal(b, &saved)
	if !running(k, 2)() || saved.Build != 2 || s.n("host_start", "build", 1) != 0 || s.f.got("host-1.tgz") != 0 || s.n("plan_stale", "trace", trace) != 1 {
		t.Fatalf("исполнен не ответ на последний вопрос: состояние %+v, plan.json сборки %d, строк plan_stale %d: %s",
			stateOf(k).Host, saved.Build, s.n("plan_stale", "trace", trace), journalText(s.home))
	}
}
