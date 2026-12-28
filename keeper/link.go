package main

// Связь Keeper с флотом — один адрес, по общему договору (пакет wire: номер протокола, такт, формы hello и hello.ok, слова остановки).
// Соединение: wss <адрес>/m/<флот>/<машина>, первым — hello с ролью keeper; флот отвечает hello.ok — только после него соединение принято
// и Keeper спрашивает план. ping — текстом "ping" раз в такт, relay отвечает "pong"; pong не пришёл до следующего ping — соединение
// мёртвое; обрыв или отказ при подключении — новое подключение с паузой от первой вдвое до предела, после принятого соединения — снова с
// первой. Кадры: plan.changed — «спроси план»; keeper.state — ответ состоянием; shell.run, shell.wait, shell.kill — скрипты
// (shell.go). Запросы: POST <адрес>/call с пропуском машины —
// builds.plan при каждом принятом соединении и по plan.changed, один вопрос за раз; builds.link — ссылка на файл плана
// по отпечатку, в момент скачивания; ledger.add — записи журнала флота.
// Связь останавливается только словом остановки договора — пропуск не принят или пришёл второй Keeper этой машины: Keeper исполняет
// сохранённый план и не стучится.
import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"switchboard/keeper/wire"
)

const (
	dialWait  = 20 * time.Second                   // подключение к флоту
	callWait  = 10 * time.Second                   // запись журнала флота
	writeWait = 10 * time.Second                   // запись в соединение: не вышло — соединение закрыто, keeper подключается снова
	helloWait = wire.WireReadMs * time.Millisecond // ответ hello.ok на приветствие
)

// stops — слово остановки договора: после него не переподключаются.
func stops(word string) bool { return slices.Contains(wire.WireStopWords, word) }

// bar — флот назвал слово остановки: связь останавливается; строку link_stopped пишет link, когда встала.
func (k *Keeper) bar(word, why string) {
	k.barOnce.Do(func() {
		k.barWord, k.barWhy = word, why
		close(k.barred)
	})
}

func (k *Keeper) isBarred() bool {
	select {
	case <-k.barred:
		return true
	default:
		return false
	}
}

func (k *Keeper) link() {
	defer k.links.Done()
	if k.c.Base == "" || k.key == "" || k.machine == "" {
		k.fault("link_stopped", "why", "нет адреса флота (keeper.json: base, machine) или machine.key — исполняю сохранённый план без связи")
		return
	}
	url := strings.TrimSuffix(k.c.Base, "/") + "/m/" + k.fleet + "/" + k.machine
	url = "ws" + strings.TrimPrefix(url, "http")
	pause := k.o.PauseFirst
	for k.ctx.Err() == nil && !k.isBarred() {
		alive, why := k.session(url)
		k.note("link_closed", "why", why)
		if alive {
			pause = k.o.PauseFirst
		}
		select {
		case <-k.ctx.Done():
		case <-k.barred:
		case <-time.After(pause):
		}
		pause = min(pause*2, k.o.PauseMax)
	}
	// строка — когда связь встала: после неё Keeper не стучится
	if k.isBarred() {
		k.fault("link_stopped", "word", k.barWord, "why", "слово остановки — исполняю сохранённый план без связи: "+k.barWhy)
	}
}

// session — одно соединение с флотом; alive — флот его принял: пришёл hello.ok.
func (k *Keeper) session(url string) (alive bool, why string) {
	ctx, cancel := context.WithCancel(k.ctx)
	defer cancel()
	dctx, dcancel := context.WithTimeout(ctx, dialWait)
	defer dcancel()
	// отказ при подключении без слова (код 401, 403, 5xx) — обычный обрыв: пауза и новая попытка; связь останавливает только слово договора
	c, _, err := websocket.Dial(dctx, url, nil)
	if err != nil {
		return false, "dial: " + err.Error()
	}
	defer c.CloseNow()
	c.SetReadLimit(wire.WireFrameMax)
	// систему компьютера называет hello: у машины для скриптов картина флота берёт её отсюда
	hello, _ := json.Marshal(wire.WireHello{Type: wire.WireHelloType, Proto: wire.WireProto, Key: k.key, Role: "keeper", Os: runtime.GOOS})
	if err := c.Write(dctx, websocket.MessageText, hello); err != nil {
		return false, "hello: " + err.Error()
	}
	// соединение принято только ответом hello.ok: до него плана не спрашиваем
	hctx, hcancel := context.WithTimeout(ctx, helloWait)
	_, first, err := c.Read(hctx)
	hcancel()
	var ok wire.WireHelloOk
	switch {
	case k.ctx.Err() != nil:
		return false, "keeper остановлен"
	case errors.Is(err, context.DeadlineExceeded):
		return false, fmt.Sprintf("hello.ok не пришёл за %v", helloWait)
	case err != nil: // и закрытие словом: срок тут ни при чём
		return false, k.closed(err)
	case json.Unmarshal(first, &ok) != nil || ok.Type != wire.WireHelloOkType:
		return false, "первым кадром флота пришёл не hello.ok"
	}
	k.note("link_open", "url", url, "addr", ok.Addr)
	k.wantPlan()
	// чтение — не на контексте остановки: отмена рвёт соединение, а штатная остановка закрывает его кадром с причиной
	rctx, rcancel := context.WithCancel(context.Background())
	defer rcancel()
	go func() {
		select {
		case <-k.ctx.Done():
			c.Close(websocket.StatusNormalClosure, "keeper_stop")
		case <-k.barred:
			c.Close(websocket.StatusNormalClosure, "barred")
		case <-rctx.Done():
		}
	}()
	// ping — текстом "ping", relay отвечает "pong" автоответом (так же у Host и страницы); pong не пришёл до следующего — соединение мёртвое
	dead := make(chan struct{})
	var heard atomic.Bool
	heard.Store(true)
	go func() {
		t := time.NewTicker(k.o.Ping)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			if !heard.Swap(false) {
				close(dead)
				c.CloseNow()
				return
			}
			send(ctx, c, []byte("ping"))
		}
	}()
	for {
		_, b, err := c.Read(rctx)
		// живость — только pong: входящие кадры доходят и тогда, когда наши пакеты до relay уже не доходят
		if err == nil && string(b) == "pong" {
			heard.Store(true)
			k.retryPlan()
		}
		if err != nil {
			select {
			case <-dead:
				return true, fmt.Sprintf("нет ответа на ping за %v — соединение мёртвое", k.o.Ping)
			default:
			}
			if k.ctx.Err() != nil {
				return true, "keeper остановлен"
			}
			return true, k.closed(err)
		}
		if string(b) != "pong" {
			k.frame(ctx, c, b)
		}
	}
}

// closed — чем кончилось чтение соединения; флот закрыл его словом остановки — связь встаёт.
func (k *Keeper) closed(err error) string {
	var ce websocket.CloseError
	if errors.As(err, &ce) && stops(ce.Reason) {
		k.bar(ce.Reason, "флот закрыл соединение словом "+ce.Reason)
	}
	return err.Error()
}

// send — кадр во флот за предел записи.
func send(ctx context.Context, c *websocket.Conn, b []byte) {
	wctx, cancel := context.WithTimeout(ctx, writeWait)
	defer cancel()
	c.Write(wctx, websocket.MessageText, b)
}

// frame — кадр от флота: plan.changed — спросить план; keeper.state — ответ состоянием; shell.* — скрипты; незнакомый запрос — отказ словом.
func (k *Keeper) frame(ctx context.Context, c *websocket.Conn, b []byte) {
	t0 := time.Now()
	var f struct{ Type, ID, From, Trace, Part string }
	json.Unmarshal(b, &f)
	reply := func(r map[string]any) {
		ms := time.Since(t0).Milliseconds()
		r["type"], r["id"] = "reply", f.ID
		r["spans"] = []map[string]any{{"part": "keeper", "ms": ms}}
		if f.Trace != "" {
			r["trace"] = f.Trace
		}
		out, _ := json.Marshal(r)
		send(ctx, c, out)
		kv := []any{"type", f.Type, "from", f.From, "ms", ms, "ok", r["ok"], "trace", f.Trace}
		if w, _ := r["error"].(string); w != "" {
			kv = append(kv, "word", w)
		}
		k.note("request", kv...)
	}
	switch f.Type {
	case "plan.changed":
		k.wantPlan()
	case "keeper.state":
		if f.ID != "" {
			reply(map[string]any{"ok": true, "result": k.State()})
		}
	case "part.restart":
		word, why := k.askRestart(f.Part)
		if f.ID == "" {
			break
		}
		if word != "" {
			reply(map[string]any{"ok": false, "error": word, "why": why})
		} else {
			reply(map[string]any{"ok": true, "result": map[string]any{}})
		}
	case "shell.run", "shell.wait", "shell.kill":
		if f.ID == "" {
			break
		}
		// запрос скриптов ждёт конца запуска — своей горутиной: чтение соединения и его живость не стоят
		k.links.Add(1)
		go func() {
			defer k.links.Done()
			if result, word, why := k.shellCall(f.Type, f.From, b); word != "" {
				reply(map[string]any{"ok": false, "error": word, "why": why})
			} else {
				reply(map[string]any{"ok": true, "result": result})
			}
		}()
	case "reply", "":
	default:
		if f.ID != "" {
			reply(map[string]any{"ok": false, "error": wire.WireWordUnknownRequest, "why": "Keeper не знает запроса " + f.Type})
		}
	}
}

// planOS — ОС для builds.plan.
func planOS() string { return runtime.GOOS }

// wantPlan — нужен план флота: вопрос о плане — один за раз, порядок ответов тогда равен порядку вопросов. Вопрос уже в пути — его ответ
// устарел: после него спросить ещё раз. Исполняется ответ на последний вопрос; номера сборок не сравниваются — флот вправе назначить младшую.
func (k *Keeper) wantPlan() {
	k.mu.Lock()
	if k.asking {
		k.again = true
		k.mu.Unlock()
		return
	}
	k.asking = true
	k.mu.Unlock()
	k.links.Add(1)
	go func() {
		defer k.links.Done()
		for {
			p, trace := k.askPlan(k.ctx)
			k.mu.Lock()
			again := k.again
			k.again = false
			if !again {
				k.asking = false
				if p != nil {
					k.next = p // план встаёт в очередь; ожидавший заменяется — исполняется последний
				}
			}
			k.mu.Unlock()
			if !again {
				k.poke()
				return
			}
			if p != nil {
				k.note("plan_stale", "build", p.Build, "trace", trace, "why", "за ответом уже ждёт новый вопрос о плане — ответ отброшен")
			}
		}
	}()
}

// retryPlan — связь жива, а последний вопрос о плане остался без ответа, сеть не отдала файл плана или отперлась учётная запись, из-за которой
// отложена подмена себя: спросить снова. Иначе машина на связи стояла бы на прежней сборке до
// следующей вести о плане — на проде до 17 часов.
func (k *Keeper) retryPlan() {
	k.mu.Lock()
	ask := !k.asking && (k.missed || k.selfShut && osShut() == "")
	k.mu.Unlock()
	if ask {
		k.wantPlan()
	}
}

// unanswered — слово отказа говорит, что ответа о сборке не вышло; прочие отказы — ответ каталога: он сменится вестью о плане.
func unanswered(word string) bool {
	switch word {
	case wire.WireWordNotFound, wire.WireWordBadInput, wire.WireWordForbidden, wire.WireWordUnknownRequest:
		return false
	}
	return !stops(word)
}

// askPlan — вопрос флоту о плане: ответ — план, null (сборка не назначена), отказ словом или молчание за предел; соединение не трогается.
// Возврат — план (nil — исполнять нечего) и trace вопроса.
func (k *Keeper) askPlan(ctx context.Context) (*plan, string) {
	pctx, cancel := context.WithTimeout(ctx, k.o.PlanWait)
	defer cancel()
	var r reply
	trace := "t" + newID()
	err := k.post(pctx, map[string]any{"type": "builds.plan", "trace": trace, "os": planOS(), "arch": runtime.GOARCH}, &r)
	k.mu.Lock()
	again := k.missed
	k.missed = false
	k.mu.Unlock()
	// ряд вопросов без ответа — одна строка журнала: первая называет причину, конец ряда виден строкой плана
	miss := func(word, why string) {
		k.mu.Lock()
		k.missed = true
		k.mu.Unlock()
		if !again {
			k.warn("plan_refused", "word", word, "why", why+" — спрошу снова, пока связь жива", "trace", trace)
		}
	}
	var p *plan
	switch {
	case ctx.Err() != nil:
	case pctx.Err() == context.DeadlineExceeded:
		miss(wire.WireWordTimeout, fmt.Sprintf("builds.plan не ответил за %v", k.o.PlanWait))
	case err != nil:
		miss(wire.WireWordOffline, "builds.plan не ответил: "+err.Error())
	case !r.OK && unanswered(r.Error):
		miss(r.Error, "builds.plan: "+r.Error+" "+r.Why)
	case !r.OK:
		k.warn("plan_refused", "word", r.Error, "why", "builds.plan: "+r.Error+" "+r.Why, "trace", trace)
		if stops(r.Error) {
			k.bar(r.Error, "builds.plan: "+r.Error)
		}
	case json.Unmarshal(r.Result, &p) != nil:
		k.warn("plan_refused", "word", wire.WireWordBadFrame, "why", "ответ builds.plan — не план: "+string(r.Result), "trace", trace)
	case p == nil:
		k.note("plan_none", "why", "сборка флоту не назначена", "trace", trace)
	case p.Build <= 0:
		k.warn("plan_refused", "word", wire.WireWordBadFrame, "why", "план без номера сборки", "trace", trace)
	case p.Parts == nil:
		k.warn("plan_refused", "word", wire.WireWordBadFrame, "why", errNoParts.Error(), "trace", trace)
	default:
		p.trace = trace
		return p, trace
	}
	return nil, trace
}

// ledger — запись журнала флота: актор её не ждёт; не дошла — строкой в журнале машины.
func (k *Keeper) ledger(what, text string, data map[string]any) {
	if k.c.Base == "" || k.key == "" || k.isBarred() {
		k.note("ledger", "what", what, "why", "нет связи с флотом: "+text)
		return
	}
	k.tell(map[string]any{"type": "ledger.add", "what": what, "machine": k.machine, "text": text, "data": data}, func(why string) {
		k.note("ledger", "what", what, "why", why+": "+text)
	})
}

// tell — запрос флоту своей горутиной: его никто не ждёт; не дошёл или отказан — причина уходит в lost. Остановка ждёт его до предела запроса.
func (k *Keeper) tell(f map[string]any, lost func(why string)) {
	k.links.Add(1)
	go func() {
		defer k.links.Done()
		ctx, cancel := context.WithTimeout(context.Background(), callWait)
		defer cancel()
		var r reply
		if err := k.post(ctx, f, &r); err != nil {
			lost("offline: " + err.Error())
		} else if !r.OK {
			lost(strings.TrimSpace(r.Error + " " + r.Why))
		}
	}()
}

// reply — ответ входа флота.
type reply struct {
	OK     bool            `json:"ok"`
	Error  string          `json:"error"`
	Why    string          `json:"why"`
	Result json.RawMessage `json:"result"`
}

// post — запрос флоту пропуском машины.
func (k *Keeper) post(ctx context.Context, f map[string]any, out *reply) error {
	return postCall(ctx, k.c.Base, k.key, f, out)
}

// postCall — кадр на <адрес>/call; key пуст — без пропуска (приём приглашения). Ответ входа — кадр reply и при коде ошибки.
func postCall(ctx context.Context, base, key string, f map[string]any, out *reply) error {
	f["id"] = "r" + newID()
	if f["trace"] == nil {
		f["trace"] = "t" + newID()
	}
	b, _ := json.Marshal(f)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(base, "/")+"/call", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	if key != "" {
		req.Header.Set("authorization", "Bearer "+key)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("вход ответил не кадром, HTTP %d", resp.StatusCode)
	}
	return nil
}

func newID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}
