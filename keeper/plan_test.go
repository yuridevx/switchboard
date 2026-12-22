package main

// Эталоны плана: сборка, которая не встала, не запирает машину; plan.json — без ссылок; план без хэша не исполняется; вопрос о плане —
// один за раз. Источник свойств — карточки качества группы Keeper (совет группы 3 дек.); тест ждёт события стенда.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"switchboard/keeper/wire"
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
	var saved wire.WirePlan
	if json.Unmarshal(b, &saved) != nil || saved.Build != 2 || saved.Host.Sha256 == "" || saved.Keeper.Sha256 == "" || saved.Host.Url != "" || saved.Keeper.Url != "" {
		t.Fatalf("plan.json — номер и хэши без ссылок: %s", b)
	}
}

// Host в failed на сборке 1, план 2 не встал (архив не тот): host.build остаётся 1, номер неудачи — в причине и в поле plan; part.restart
// поднимает сборку 1, а не отвечает «сборки 2 нет на диске».
func TestFailedInstallKeepsHostBuildAndRestartRaisesIt(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "crash", nil))
	s.start()
	s.until("Host сборки 1 failed", func() bool { return s.n("host_failed") == 1 })
	p := s.f.hostPlan(2, "ok", nil)
	s.f.spoil(planPart(p, "host"))
	s.f.setPlan(p)
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("сбой установки сборки 2", func() bool { return s.f.ledgerHas("host.failed", "sha256") })
	res := s.f.ask(map[string]any{"type": "keeper.state", "id": "q1"})["result"].(map[string]any)
	h := res["host"].(map[string]any)
	if h["state"] != "failed" || h["build"] != float64(1) || res["plan"] != float64(2) || !strings.Contains(h["why"].(string), "Host 2") {
		t.Fatalf("состояние после несостоявшейся установки: %v", res)
	}
	s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q2"})
	// запрос поднял сборку 1; она падает дважды — третий failed: после него актор ничего не ждёт
	s.until("перезапуск по запросу исполнен", func() bool { return s.n("host_failed") == 3 })
	if n := s.n("host_start", "build", 1); n != 4 || s.n("host_start") != 4 {
		t.Fatalf("part.restart не поднял сборку 1: её запусков %d, всех %d — ждали 4: %s", n, s.n("host_start"), journalText(s.home))
	}
}

// План без частей — сборка прежнего вида: её исполняет её же Keeper. Этот Keeper подменяет себя файлом Keeper такого плана и выходит;
// Host не ставит. Файл Keeper в плане тот же, что стоит, — это переход с прежнего Keeper, не отказ; другой файл не встал — причина названа.
//
// Прежняя форма: план без частей — последний на флоте 13 дек. 2026. Уйдёт вместе с кодом перехода.
func TestPlanWithoutPartsOnlySwapsKeeper(t *testing.T) {
	s := newStand(t)
	was := []byte("прежний файл")
	target, tn := keeperFile(t, was)
	next, _ := os.ReadFile(self())
	old := func(keeper []byte) map[string]any {
		s.f.locked(func() {
			s.f.files["keeper-old"], s.f.files["host-old"] = keeper, tgz(map[string]string{"src/main.ts": "ok\n"})
		})
		return map[string]any{"build": 5, "host": map[string]any{"url": s.f.srv.URL + "/files/host-old", "sha256": sha(s.f.files["host-old"])},
			"keeper": map[string]any{"url": s.f.srv.URL + "/files/keeper-old", "sha256": sha(keeper)}}
	}
	// файл Keeper плана тот же, что стоит: этим планом прежний Keeper поставил этот — переход исполнен, сбоя в журнале флота нет
	s.f.setPlan(old(was))
	k := s.startWith(tn)
	s.until("переход назван", func() bool { return s.line("plan_bridge", "жду план с частями") })
	// файл Keeper плана другой и не встал (отпечаток не сошёлся) — план не исполнен, причина названа
	bad := old([]byte("файл не того отпечатка"))
	bad["keeper"].(map[string]any)["sha256"] = sha([]byte("другой"))
	s.f.setPlan(bad)
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("план без частей назван", func() bool { return s.line("plan_old", "только планы с частями") })
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "план без частей") })
	if s.n("plan_old") != 1 {
		t.Fatal("переход записан сбоем: " + journalText(s.home))
	}
	if _, ok := heldOf(s.home, "host"); ok || s.n("host_start") != 0 || s.f.got("host-old") != 0 {
		t.Fatal("план без частей исполнен: " + journalText(s.home))
	}
	// подмена не состоялась: плана без частей на диске нет — перезапуск Keeper поднял бы прежний, рабочий; чистки по такому плану нет
	s.planned()
	if _, err := os.Stat(filepath.Join(s.home, "plan.json")); !os.IsNotExist(err) || s.n("cleanup") != 0 {
		t.Fatalf("неисполненный план без частей лёг на диск или по нему шла чистка (plan.json: %v): %s", err, journalText(s.home))
	}
	s.f.setPlan(old(next))
	t.Setenv("KEEPER_TEST_VERSION", "5")
	s.f.push(map[string]any{"type": "plan.changed"})
	waitChan(t, "Keeper вышел после подмены", k.Done())
	if shaFile(target) != sha(next) || s.n("host_start") != 0 || s.f.got("host-old") != 0 {
		t.Fatal("план без частей: свой файл не подменён или Host тронут: " + journalText(s.home))
	}
	// Keeper той сборки стартует со своим планом: он лёг на диск вместе с подменой, без ссылок
	var saved wire.WirePlan
	if b, _ := os.ReadFile(filepath.Join(s.home, "plan.json")); json.Unmarshal(b, &saved) != nil || saved.Build != 5 || saved.Keeper.Url != "" {
		t.Fatalf("план без частей не передан новому Keeper: %+v", saved)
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
	planPart(p, "host")["sha256"] = ""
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
	var saved wire.WirePlan
	json.Unmarshal(b, &saved)
	if !running(k, 2)() || saved.Build != 2 || s.n("host_start", "build", 1) != 0 || s.f.got("host-1.tgz") != 0 || s.n("plan_stale", "trace", trace) != 1 {
		t.Fatalf("исполнен не ответ на последний вопрос: состояние %+v, plan.json сборки %d, строк plan_stale %d: %s",
			stateOf(k).Host, saved.Build, s.n("plan_stale", "trace", trace), journalText(s.home))
	}
	// перезапуск по запросу к отброшенному ответу не возвращает
	s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q2"})
	s.until("Host перезапущен по запросу", func() bool { return s.n("host_restart") > 0 })
	if p := partsOf(s.home)["host"]; !running(k, 2)() || p.Build != 2 {
		t.Fatalf("после перезапуска Host не сборки 2: состояние %+v, parts.json %+v", stateOf(k).Host, p)
	}
}
