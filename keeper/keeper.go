package main

// Keeper — исполнитель плана машины. План — ответ флота на builds.plan: сборка Host и файл Keeper; план с частями (parts) называет каждую
// часть по отпечатку кода и программы, которые ей нужны. Один актор исполняет планы по одному и
// поднимает Host, который вышел сам. Кадры флота и выход процесса меняют состояние под одним мьютексом и будят актора.
// plan.json — план, который исполняется, целиком, без ссылок: ссылка прежних полей живёт час, ссылку на файл плана с частями Keeper просит
// у каталога по отпечатку в момент скачивания. Без связи Keeper исполняет план с диска.
import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"switchboard/keeper/files"
	"switchboard/keeper/journal"
	"switchboard/keeper/wire"
)

// Options — пределы; ноль — как в работе.
type Options struct {
	Stop       time.Duration // выход Host после «закрой ввод» и после «убей», проверка нового файла keeper
	Check      time.Duration // ответ проверки новой сборки Host (--check) до остановки прежней
	PlanWait   time.Duration // ответ флота на вопрос о плане
	Ping       time.Duration // ping соединения; нет ответа к следующему — соединение мёртвое
	PauseFirst time.Duration // пауза перед новым подключением, вдвое после каждой неудачи
	PauseMax   time.Duration
	Download   time.Duration // простой потока скачивания: столько можно не получить ни байта
	HolderWait time.Duration // строка держателя о себе
	// Ready — строка «готов» от запущенного Host. Host даёт каждому из десяти модулей на старт 12 с — две минуты покрывают худший годный
	// старт; замер шага 1 на дев-флоте: от запуска процесса до «готов» не больше 475 мс.
	Ready time.Duration
	Self  func() (string, error)
	Group string // папка группы ОС Keeper; пусто — своя, из /proc/self/cgroup
}

func (o *Options) defaults() {
	for _, d := range []struct {
		v   *time.Duration
		def time.Duration
	}{{&o.Stop, time.Minute}, {&o.PlanWait, 30 * time.Second}, {&o.Ping, wire.WirePingMs * time.Millisecond},
		{&o.PauseFirst, time.Second}, {&o.PauseMax, time.Minute}, {&o.Download, time.Minute}, {&o.HolderWait, 30 * time.Second},
		{&o.Ready, 2 * time.Minute}, {&o.Check, time.Minute}} {
		if *d.v == 0 {
			*d.v = d.def
		}
	}
	if o.Self == nil {
		o.Self = os.Executable
	}
	if o.Group == "" {
		o.Group = ownGroup()
	}
}

// planFile — файл сборки: ссылка живёт час и в plan.json не идёт, sha256 — содержимого. ask — файл плана с частями: ссылки в плане нет,
// её даёт каталог по отпечатку в момент скачивания.
type planFile struct {
	URL    string `json:"url,omitempty"`
	Sha256 string `json:"sha256"`
	ask    bool
}

// linked — файл есть откуда скачать.
func (f planFile) linked() bool { return f.URL != "" || f.ask }

// need — программа, которая нужна части: имя и версия.
type need = wire.WirePlanPartNeedsItem

// plan — план машины: прежние поля — одна сборка, архив Host и файл Keeper; новые — ревизия назначения, части и программы. План с частями
// исполняется по частям, без них — прежними полями. trace — вопроса builds.plan, который его принёс (в plan.json не идёт): строка plan
// журнала связана с запросом.
type plan struct {
	Build    int                    `json:"build"`
	Host     planFile               `json:"host"`
	Keeper   planFile               `json:"keeper"`
	Rev      int64                  `json:"rev,omitempty"`
	Parts    []wire.WirePlanPart    `json:"parts,omitzero"` // есть поле — план с частями, и пустой: назначенных частей нет
	Programs []wire.WirePlanProgram `json:"programs,omitempty"`
	trace    string
}

// parted — план с частями: поле parts в нём есть.
func (p plan) parted() bool { return p.Parts != nil }

// part — часть плана по имени; nil — план её не называет.
func (p plan) part(name string) *wire.WirePlanPart {
	for i := range p.Parts {
		if p.Parts[i].Name == name {
			return &p.Parts[i]
		}
	}
	return nil
}

// target — что цепочка ставит частью host: сборка и её файл; у плана с частями — ещё отпечаток кода и программы части.
type target struct {
	build    int
	file     *planFile // nil — сборка берётся с диска по своей метке
	print    string
	needs    []need
	programs []wire.WirePlanProgram // программы плана: откуда взять ту, которой нет на диске
}

// same — o уже то, что называет t: у плана с частями — тот же отпечаток кода и тот же список программ, у плана прежних полей — та же сборка.
func (t target) same(o target) bool {
	if t.print == "" {
		return t.build == o.build
	}
	return t.print == o.print && slices.Equal(t.needs, o.needs)
}

// hostTarget — часть host плана: у плана с частями — его часть host (false — план её не называет), иначе — сборка плана. Программы — по
// имени: порядок в плане смены части не значит.
func (p plan) hostTarget() (target, bool) {
	part := p.part(wire.WireMachinePartHost)
	if part == nil {
		return target{}, false
	}
	needs := slices.Clone(part.Needs)
	slices.SortFunc(needs, func(a, b need) int { return strings.Compare(a.Name, b.Name) })
	return target{build: int(part.Build), file: &planFile{Sha256: part.Sha256, ask: true}, print: part.Print, needs: needs, programs: p.Programs}, true
}

// Состояние части — слова договора.
const (
	stNone       = wire.WireMachinePartStateNone       // процесса нет
	stInstalling = wire.WireMachinePartStateInstalling // процесса нет, сборка ставится
	stStarted    = wire.WireMachinePartStateStarted    // процесс запущен, «готов» ещё не сказал
	stReady      = wire.WireMachinePartStateReady
	stStopping   = wire.WireMachinePartStateStopping // прежний процесс останавливается ради нового
	stFailed     = wire.WireMachinePartStateFailed
)

// moves — таблица переходов состояния части: из какого в какие. Пока ставится новая сборка, работающая часть остаётся в своём состоянии.
var moves = map[string][]string{
	stNone:       {stInstalling, stStarted, stFailed},
	stInstalling: {stNone, stStarted, stFailed},
	stStarted:    {stReady, stStopping, stNone, stFailed},
	stReady:      {stStopping, stNone},
	stStopping:   {stStarted, stFailed},
	stFailed:     {stInstalling, stStopping, stReady, stNone},
}

// hostWord — слово прежнего поля host ответа keeper.state по состоянию части: его читают страницы и выкладка.
var hostWord = map[string]string{stNone: "stopped", stInstalling: "updating", stStarted: "updating", stReady: "running", stStopping: "updating", stFailed: "failed"}

// host — Host глазами Keeper.
type host struct {
	state  string // слово договора: none | installing | started | ready | stopping | failed
	build  int    // сборка, с которой работает или работал процесс
	print  string // её отпечаток кода и программы процесса — у запущенного планом с частями
	needs  []need
	want   int           // сборка последнего исполненного плана
	aim    target        // что этот план называл частью host
	why    string        // причина сбоя или последнего выхода
	since  time.Time     // с какого времени в этом состоянии
	h      *held         // держатель процесса; nil — процесса у Keeper нет
	raised bool          // процесс поднят после падения: следующее падение — failed
	ready  chan struct{} // закрыт: процесс h сказал «готов»
}

type Keeper struct {
	home, key, fleet, machine string
	o                         Options
	c                         conf
	j                         *journal.Journal
	ctx                       context.Context
	cancel                    context.CancelFunc
	done                      chan struct{}
	links                     sync.WaitGroup // связь с флотом и запросы к нему
	wake                      chan struct{}
	barred                    chan struct{} // закрыт: пропуск не принят — связи больше нет
	barOnce                   sync.Once
	barWord, barWhy           string // слово и причина отказа; пишутся до закрытия barred
	selfSha                   string
	began                     time.Time

	mu        sync.Mutex
	plan      plan  // исполняется
	next      *plan // ждёт
	host      host
	stopped   bool
	restart   bool   // запрошен перезапуск Host той же сборки
	fell      bool   // Host вышел сам: актор поднимает его или называет сбой
	rev       int64  // ревизия последнего плана, все части которого встали
	selfWaits bool   // файл Keeper плана не встал не сбоем: его ждут от плана флота
	late      int64  // ревизия плана, которому не хватает одного «готов» от запущенного Host: он скажет — она исполнена
	selfPrint string // отпечаток своего кода: его называет часть keeper плана, чей файл — тот, которым Keeper работает
	selfWhy   string // почему не встал файл Keeper из плана

	partsMu sync.Mutex // parts.json
	asking  bool       // вопрос о плане в пути
	again   bool       // пока он в пути, пришла весть об изменении: ответ устарел, спросить ещё раз
}

func newKeeper(home string, o Options) (*Keeper, error) {
	o.defaults()
	key, fleet := machineKey(home)
	c, err := readConf(home)
	j := journal.New(home, fleet, c.Machine)
	if err != nil {
		why := "keeper.json не прочитан: " + err.Error()
		j.Add("keeper", "error", "keeper_start", "why", why)
		return nil, fmt.Errorf("%s", why)
	}
	ctx, cancel := context.WithCancel(context.Background())
	k := &Keeper{home: home, key: key, fleet: fleet, machine: c.Machine, o: o, c: c, j: j, ctx: ctx, cancel: cancel, done: make(chan struct{}),
		wake: make(chan struct{}, 1), barred: make(chan struct{}), host: host{state: stNone, since: time.Now()}, began: time.Now()}
	k.note("keeper_start", "build", buildNumber(), "pid", os.Getpid(), "os", osName())
	return k, nil
}

func (k *Keeper) note(msg string, kv ...any)  { k.j.Add("keeper", "info", msg, kv...) }
func (k *Keeper) warn(msg string, kv ...any)  { k.j.Add("keeper", "warn", msg, kv...) }
func (k *Keeper) fault(msg string, kv ...any) { k.j.Add("keeper", "error", msg, kv...) }

// Run — старт: прежние файлы keeper убраны, держатель Host подключён, сохранённый план исполняется, связь с флотом.
func (k *Keeper) Run() {
	if me, err := k.o.Self(); err == nil {
		olds, _ := filepath.Glob(me + ".*.old")
		for _, f := range olds {
			os.Remove(f)
		}
		k.selfSha, _ = fileSha(me)
	}
	k.sweepGroups()
	saved, ok := k.savedPlan()
	if ok {
		k.next = &saved
	}
	k.links.Add(1)
	go k.link()
	go func() {
		k.adopt()
		k.actor()
		k.mu.Lock()
		k.stopped = true
		h := k.host.h
		k.mu.Unlock()
		k.cancel()
		if h != nil {
			h.c.Close() // держатель живёт: Host остаётся у него
			<-h.done    // чтение вывода кончено: после остановки Keeper в parts.json не пишет
		}
		k.links.Wait()
		k.note("keeper_exit")
		close(k.done)
	}()
}

// Stop — штатная остановка: долгий шаг прерван, связь закрыта, Host и сессии живут у держателей; keeper_exit — последняя строка.
func (k *Keeper) Stop() {
	k.cancel()
	<-k.done
}

func (k *Keeper) Done() <-chan struct{} { return k.done }

func (k *Keeper) poke() {
	select {
	case k.wake <- struct{}{}:
	default:
	}
}

// locked — f под мьютексом состояния.
func (k *Keeper) locked(f func()) {
	k.mu.Lock()
	f()
	k.mu.Unlock()
}

// savedPlan — plan.json; нет — плана нет; битый — строка с причиной, плана нет.
func (k *Keeper) savedPlan() (plan, bool) {
	var p plan
	b, err := os.ReadFile(filepath.Join(k.home, "plan.json"))
	if err == nil {
		err = json.Unmarshal(b, &p)
	}
	if err != nil && !os.IsNotExist(err) {
		k.fault("plan", "why", "plan.json не прочитан — жду план флота: "+err.Error())
	}
	return p, err == nil && p.Build > 0
}

// actor — планы по одному, затем перезапуск по запросу и Host, вышедший сам; выход — остановка или подмена себя.
func (k *Keeper) actor() {
	for k.ctx.Err() == nil {
		k.mu.Lock()
		p := k.next
		k.next = nil
		if p != nil {
			k.plan = *p
		}
		k.mu.Unlock()
		if p != nil {
			if k.execute(*p) {
				return
			}
			continue
		}
		k.restarts()
		select {
		case <-k.ctx.Done():
		case <-k.wake:
		}
	}
}

// execute — план целиком. План прежних полей: Host, затем подмена себя — последним шагом. План с частями: первым Keeper применяет себя —
// подменил файл и вышел, остальное по тому же плану с диска доводит новый Keeper; потом остальные части. Свой файл не встал — остальные
// части этот Keeper не трогает: их ведёт Keeper из плана. Ревизию Keeper называет исполненной, когда встали все части плана: Host сказал
// «готов» после предела ожидания — в тот же момент (said). В конце — чистка папок сборок и программ. true — keeper подменил себя.
func (k *Keeper) execute(p plan) bool {
	if k.run(p) {
		return true
	}
	// план без частей не исполнялся: что держит папки, он не называет — чистки по нему нет
	if k.ctx.Err() == nil && p.parted() {
		k.prune(p)
	}
	return false
}

// savePlan — план на диск без ссылок: они живут час.
func (k *Keeper) savePlan(p plan) error {
	p.Host.URL, p.Keeper.URL = "", ""
	b, _ := json.Marshal(p)
	return files.Write(filepath.Join(k.home, "plan.json"), b)
}

// run — исполнение плана без чистки; true — keeper подменил себя.
func (k *Keeper) run(p plan) bool {
	k.locked(func() {
		k.late = 0
		if p.parted() && p.part(wire.WireMachinePartKeeper) == nil {
			k.selfWhy, k.selfWaits = "", false // план свой файл Keeper не называет: исход прежнего плана к нему не относится
		}
	})
	// план без частей этот Keeper не исполняет: на диске остаётся прежний, рабочий — его и поднимет перезапуск. Такой план уходит
	// на диск только вместе с подменой на Keeper его сборки (ниже)
	if p.parted() {
		if err := k.savePlan(p); err != nil {
			k.fault("plan", "why", "plan.json не записан — после перезапуска keeper исполнит прежний: "+err.Error())
		}
	}
	kv := []any{"build", p.Build}
	if p.Rev != 0 {
		kv = append(kv, "rev", p.Rev)
	}
	if p.trace != "" {
		kv = append(kv, "trace", p.trace)
	}
	k.note("plan", kv...)
	t, hasHost := p.hostTarget()
	if kp := p.part(wire.WireMachinePartKeeper); kp != nil {
		if k.selfUpdate(int(kp.Build), planFile{Sha256: kp.Sha256, ask: true}, nil) {
			return true
		}
		stood := false
		k.locked(func() {
			if stood = k.selfWhy == ""; stood {
				k.selfPrint = kp.Print
			}
		})
		if !stood || k.ctx.Err() != nil {
			k.hostDown(p)
			return false
		}
	}
	for _, part := range p.Parts {
		if foreign(part) {
			k.fault("part_skipped", "part", part.Name, "why", "Keeper этой сборки такую часть не ведёт")
		}
	}
	if hasHost {
		k.applyHost(p, t)
	}
	if k.ctx.Err() != nil {
		return false
	}
	if !p.parted() {
		// план без частей — сборка прежнего вида: её исполняет её же Keeper. Этот подменяет себя им; остальное не трогает.
		// План встаёт на диск, когда файл того Keeper проверен: он стартует с ним; подмена не вышла — на диске прежний план
		if k.selfUpdate(p.Build, p.Keeper, func() error { return k.savePlan(p) }) {
			return true
		}
		if p.Keeper.Sha256 != "" && p.Keeper.Sha256 == k.selfSha {
			// переход: прежний Keeper исполнил этот план и подменил себя этим файлом — план исполнен, отказа нет.
			// Части поставит план с частями: его этот Keeper спрашивает у флота сам
			k.note("plan_bridge", "build", p.Build, "why", "план без частей принёс этот файл Keeper — жду план с частями")
			return false
		}
		why := "план без частей: Keeper этой сборки исполняет только планы с частями — части машины не тронуты"
		k.locked(func() {
			if k.selfWhy != "" && !k.selfWaits {
				// Keeper сборок до команды check новым файлом не встаёт: возврат на такую сборку этим путём невозможен
				why += "; свой файл на Keeper этой сборки не подменён (" + k.selfWhy + ") — Keeper без команды check так не ставится, возврат на такую сборку невозможен"
			}
		})
		k.fault("plan_old", "build", p.Build, "why", why)
		k.ledger("host.failed", fmt.Sprintf("сборка %d — %s", p.Build, why), map[string]any{"build": p.Build})
		return false
	}
	// остальное встало; Host этой цели запущен: уже сказал «готов» — ревизия исполнена, ещё нет — её назовёт его «готов» (said).
	// Решается под одним захватом: «готов» мог прийти после ответа applyHost
	k.locked(func() {
		x := &k.host
		rest := k.selfWhy == "" && !slices.ContainsFunc(p.Parts, foreign)
		runs := hasHost && x.h != nil && t.same(target{build: x.build, print: x.print, needs: x.needs})
		switch {
		case rest && (!hasHost || runs && x.state == stReady):
			k.rev = p.Rev
		case rest && runs && (x.state == stFailed || x.state == stStarted):
			k.late = p.Rev
		}
	})
	return false
}

// foreign — часть плана, которую Keeper этой сборки не ведёт.
func foreign(part wire.WirePlanPart) bool {
	return part.Name != wire.WireMachinePartKeeper && part.Name != wire.WireMachinePartHost
}

// hostDown — свой файл Keeper из плана не встал, и остальные части этот Keeper не трогает: Host при этом не работает — строка с причиной
// в журналах машины и флота. Чинит агент: новое назначение или файл Keeper.
func (k *Keeper) hostDown(p plan) {
	var why string
	k.locked(func() {
		if k.host.h == nil && k.selfWhy != "" && !k.selfWaits {
			why = "Host не поднят: файл Keeper плана не встал — " + k.selfWhy
		}
	})
	if why == "" || k.ctx.Err() != nil {
		return
	}
	k.fault("host_down", "build", p.Build, "why", why)
	k.ledger("host.failed", fmt.Sprintf("Host %d — %s", p.Build, why), map[string]any{"build": p.Build})
}

func (k *Keeper) hostDir() string  { return filepath.Join(k.home, "host") }
func (k *Keeper) hostData() string { return filepath.Join(k.hostDir(), "data") }

// move — переход состояния Host по таблице; зовётся под мьютексом. Перехода в таблице нет — строка журнала: это дефект кода.
func (k *Keeper) move(to string) {
	x := &k.host
	if x.state == to {
		return
	}
	ok := false
	for _, s := range moves[x.state] {
		ok = ok || s == to
	}
	if !ok {
		k.fault("state_bad", "from", x.state, "to", to, "why", "перехода нет в таблице состояний части")
	}
	x.state, x.since = to, time.Now()
}

// Входы цепочки.
const (
	byPlan = "plan" // смена по плану
	byAsk  = "ask"  // перезапуск по запросу
	byFall = "fall" // перезапуск после падения
)

// applyHost — вход цепочки «смена по плану»: процесс уже то, что называет план (та же сборка; у плана с частями — тот же отпечаток кода и
// те же программы), — делать нечего. Сбой Host на сборке, готовой на диске, тот же план не трогает: решают перезапуск и новый план; сборка
// или программа части, которая не встала на диск, — не «та же»: тот же план ставит её снова. true — часть стоит, как назвал план.
func (k *Keeper) applyHost(p plan, t target) bool {
	k.mu.Lock()
	x := &k.host
	same := (x.state == stFailed || k.fell) && t.same(x.aim) && k.onDisk(t)
	if x.h != nil {
		if same = t.same(target{build: x.build, print: x.print, needs: x.needs}); same {
			x.why = ""
		}
	}
	x.want, x.aim = p.Build, t
	old := x.build
	k.mu.Unlock()
	if same || !k.chain(byPlan, t) {
		return k.stands(t)
	}
	if old != 0 && old != t.build {
		k.note("host_updated", "from", old, "to", t.build)
		k.ledger("host.updated", fmt.Sprintf("Host %d → %d", old, t.build), map[string]any{"from": old, "to": t.build})
	}
	return k.stands(t)
}

// stands — часть host стоит, как назвал план: процесс этой цели работает и сказал «готов». «Тот же план упавшую сборку не трогает» и
// «процесс запущен» этого ещё не значат.
func (k *Keeper) stands(t target) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := &k.host
	return x.h != nil && x.state == stReady && t.same(target{build: x.build, print: x.print, needs: x.needs})
}

// restarts — входы цепочки без плана: перезапуск по запросу (упавший Host поднимается так же) и перезапуск после падения. Первое падение —
// один перезапуск; падение процесса, поднятого после падения, — failed, сказал он «готов» или нет. Сессии живут в своих держателях.
func (k *Keeper) restarts() {
	k.mu.Lock()
	asked, fell, x, p := k.restart, k.fell, k.host, k.plan
	k.restart, k.fell = false, false
	k.mu.Unlock()
	if !asked && !fell || k.ctx.Err() != nil {
		return
	}
	// перезапускается то, что работало: та же сборка с теми же программами; ничего не работало — то, что называл план
	t := target{build: x.build, print: x.print, needs: x.needs}
	if t.build == 0 {
		t = x.aim
	}
	// сборка плана сверяется с его отпечатком; другая — та, что работала, — берётся с диска по своей метке
	t.file, t.programs = nil, p.Programs
	if pt, ok := p.hostTarget(); ok && pt.build == t.build && pt.file.Sha256 != "" {
		t.file = pt.file
	}
	build := t.build
	switch {
	case asked:
		if k.chain(byAsk, t) {
			k.note("host_restart", "build", build)
			k.ledger("host.restarted", fmt.Sprintf("Host %d перезапущен по запросу", build), map[string]any{"build": build})
		}
	case x.raised:
		k.failHost(build, "второе падение: "+x.why)
	default:
		k.chain(byFall, t)
	}
}

// chain — одна цепочка для смены по плану, перезапуска по запросу и перезапуска после падения: сборка и программы части на диске (скачать,
// сверить, распаковать — что лежит, не качается) → проверка новой → остановка прежней → запуск → «готов». До остановки прежняя
// работает в своём состоянии: не скачалась, не сошлась, не проверилась — она не тронута, причина — в журналах машины и флота.
// true — процесс запущен; сказал ли он «готов», говорит состояние.
func (k *Keeper) chain(by string, t target) bool {
	build, file := t.build, t.file
	k.locked(func() {
		k.fell = false
		if k.host.h == nil {
			k.move(stInstalling)
		}
	})
	word := ""
	if by != byPlan {
		word = "перезапуск: "
	}
	var dir string
	var err error
	if file != nil {
		dir, err = k.installHost(build, *file)
	} else {
		dir, err = k.installed(build)
	}
	var progs map[string]string
	if err == nil {
		progs, err = k.programs(t)
	}
	if err == errNoLink && by == byPlan { // сборки или программы нет на диске, ссылку взять неоткуда — это не сбой: её принесёт план флота
		k.locked(func() {
			if k.host.h == nil {
				k.move(stNone)
			}
		})
		k.note("plan_waits", "build", build, "why", "сборки или программы нет на диске, ссылку взять неоткуда — жду план флота")
		return false
	}
	if err == nil {
		if err = k.checkHost(build, dir, progs); err == nil {
			k.note("host_check", "build", build, "by", by)
		}
	}
	if err == nil {
		err = k.stopHost()
	}
	if err == nil {
		err = k.clearHost()
	}
	var h *held
	if err == nil {
		h, err = k.startHost(t, dir, progs, by == byFall)
	}
	if k.ctx.Err() != nil {
		return false
	}
	if err != nil {
		if err != errStuck { // свой сбой stopHost уже назвал
			k.failHost(build, word+err.Error())
		}
		return false
	}
	k.awaitReady(h)
	return true
}

// failHost — сбой Host: процесс, который работает, работает дальше в своём состоянии с причиной, иначе failed; строка в журнале машины и
// в журнале флота. host.build не меняется: это сборка процесса, который работал, — номер несостоявшейся в причине и в поле plan.
func (k *Keeper) failHost(build int, why string) {
	k.locked(func() {
		k.host.why = why
		if k.host.h == nil {
			k.move(stFailed)
		}
	})
	k.fault("host_failed", "build", build, "why", why)
	k.ledger("host.failed", fmt.Sprintf("Host %d — %s", build, why), map[string]any{"build": build})
}

// wait — держатель отдал выход за предел; false — не отдал или keeper останавливается.
func (k *Keeper) wait(h *held) bool {
	select {
	case <-h.done:
		return true
	case <-time.After(k.o.Stop):
	case <-k.ctx.Done():
	}
	return false
}

var errStuck = fmt.Errorf("Host не вышел")

// stopHost — выход процесса Host: закрыть ввод, не вышел за предел — убить, не вышел и тогда — failed. Связь с держателем оборвалась без
// кадра выхода — вышел ли Host, решает clearHost.
func (k *Keeper) stopHost() error {
	k.mu.Lock()
	h := k.host.h
	if h != nil {
		k.move(stStopping)
	}
	build := k.host.build
	k.mu.Unlock()
	if h == nil {
		return nil
	}
	k.note("host_stop", "build", build, "pid", h.pid)
	h.closeInput()
	if k.wait(h) {
		return nil
	}
	if k.ctx.Err() != nil {
		return k.ctx.Err()
	}
	k.fault("stop_late", "why", fmt.Sprintf("Host %d не вышел за %v после «закрой ввод» — держатель убивает процесс", build, k.o.Stop))
	h.kill()
	if k.wait(h) {
		return nil
	}
	if k.ctx.Err() != nil {
		return k.ctx.Err()
	}
	k.locked(func() { k.host.h = nil })
	k.failHost(build, fmt.Sprintf("Host %d не вышел и за %v после «убей»", build, k.o.Stop))
	return errStuck
}

// startHost — процесс Host под новым держателем — программой holder части: node src/main.ts сборки, рабочая папка — данные Host. Потомки
// отпущены: держатели сессий переживают и Host, и его держателя. Программы части держатель кладёт в запись о процессе: кто их называет,
// тот их держит. Замок «один Host на папку данных» берёт держатель: занят — он отказывает словом locked, Host не запущен.
// Единственное место запуска Host; raised — он поднят после падения.
func (k *Keeper) startHost(t target, dir string, progs map[string]string, raised bool) (*held, error) {
	build := t.build
	os.MkdirAll(k.hostData(), 0o700)
	args := []string{"--id", "host", "--owner", "keeper", "--cwd", k.hostData(), "--detach-children", "--lock", filepath.Join(k.hostData(), "host.lock")}
	for _, n := range t.needs {
		if n.Name != wire.WireProgramNameHolder { // себя держатель называет сам
			args = append(args, "--program", n.Name+","+n.Version+","+progs[n.Name])
		}
	}
	args = append(args, "--", progs[wire.WireProgramNameNode], filepath.Join(dir, "src", "main.ts"))
	rec, err := spawnHolder(progs[wire.WireProgramNameHolder], args, k.hostEnv(build, progs), k.o.HolderWait)
	if err != nil {
		return nil, fmt.Errorf("запуск: %w", err)
	}
	h, err := attach(rec)
	if err != nil {
		return nil, fmt.Errorf("запуск: %w", err)
	}
	part := partState{Build: build, Print: t.print, Needs: t.needs, Pid: rec.Pid, Start: rec.Start, Boot: rec.Boot, State: stStarted, Raised: raised}
	if err := k.savePart("host", part); err != nil {
		h.c.Close()
		return nil, fmt.Errorf("запуск: parts.json не записан: %w", err)
	}
	k.locked(func() {
		x := &k.host
		x.h, x.build, x.print, x.needs, x.why, x.raised, x.ready = h, build, t.print, t.needs, "", raised, make(chan struct{})
		k.fell = false // падения до этого запуска он и закрыл
		k.move(stStarted)
	})
	k.watch(h, part)
	k.note("host_start", "build", build, "pid", h.pid)
	return h, nil
}

// awaitReady — ждать «готов» от процесса h до предела. Не сказал — failed, процесс не тронут: «готов» после предела переводит в ready.
func (k *Keeper) awaitReady(h *held) {
	k.mu.Lock()
	ready, build := k.host.ready, k.host.build
	k.mu.Unlock()
	select {
	case <-ready:
		return
	case <-h.done:
		return
	case <-k.ctx.Done():
		return
	case <-time.After(k.o.Ready):
	}
	late := false
	why := fmt.Sprintf("Host %d не сказал «готов» за %v — процесс не тронут", build, k.o.Ready)
	k.locked(func() {
		if late = k.host.h == h && k.host.state == stStarted; late {
			k.host.why = why
			k.move(stFailed)
		}
	})
	if late {
		k.fault("host_failed", "build", build, "why", why)
		k.ledger("host.failed", fmt.Sprintf("Host %d — %s", build, why), map[string]any{"build": build})
	}
}

// said — процесс h сказал «готов»: запись «готова» уже в parts.json. После предела ожидания — тоже ready, со строкой журнала.
func (k *Keeper) said(h *held) {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := &k.host
	if x.h != h || x.state != stStarted && x.state != stFailed {
		return
	}
	if x.state == stFailed {
		k.note("host_ready", "build", x.build, "pid", h.pid, "why", "«готов» после предела ожидания — Host готов")
	} else {
		k.note("host_ready", "build", x.build, "pid", h.pid)
	}
	x.why = ""
	k.move(stReady)
	if k.late != 0 {
		k.rev, k.late = k.late, 0
	}
	close(x.ready)
}

// exited — процесс Host вышел или связь с держателем оборвалась: при остановке цепочкой и по остановке ОС — не падение, иначе — падение.
func (k *Keeper) exited(h *held) {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := &k.host
	if k.stopped || x.h != h {
		return
	}
	x.h = nil
	why := h.why()
	switch {
	case x.state == stStopping:
		k.note("host_exit", "build", x.build, "why", why)
	case h.exit != nil && h.exit.OsStop:
		k.move(stNone)
		k.note("host_exit", "build", x.build, "why", why)
	default:
		x.why, k.fell = why, true
		k.move(stNone)
		k.fault("host_exit", "build", x.build, "why", fmt.Sprintf("Host %d вышел сам: %s", x.build, why))
	}
	k.poke()
}

// askRestart — запрос host.restart: исполняет актор, чтобы не пересечься с планом.
func (k *Keeper) askRestart() {
	k.locked(func() { k.restart = true })
	k.poke()
}

// readyLine — кусок вывода Host — строка «готов» договора.
func readyLine(b []byte) bool {
	var r wire.WireReady
	return json.Unmarshal(b, &r) == nil && r.Type == wire.WireReadyType && r.Part == wire.WireMachinePartHost
}

// watch — вести вывод Host: курсор — в parts.json до подтверждения. Строка «готов» — сначала запись «готова» вместе с курсором, потом всё
// остальное; повторная строка того же запуска — без действия.
func (k *Keeper) watch(h *held, part partState) {
	saw := false
	h.watch(part.Seen, func(b []byte) { saw = saw || readyLine(b) }, func(seen int64) error {
		part.Seen = seen
		news := saw && part.State != stReady
		if news {
			part.State = stReady
		}
		if err := k.savePart("host", part); err != nil {
			return err
		}
		if news {
			k.said(h)
		}
		return nil
	}, func(h *held) { k.exited(h) })
}

// adopt — держатель Host на старте: подключиться и продолжить с курсора из parts.json; держатели сессий (owner host) Keeper не трогает.
// Сначала уборка: запись по договору, пережившая её, — запись живого держателя. Запись части говорит, с чего продолжать: «готова» —
// восстановлено; «запущена» — ждать «готов» дальше: неподтверждённый вывод держатель отдаёт новому хозяину; состояния в записи нет — её
// писал Keeper, который «готов» не читал: Host принят как «готова» один раз.
// Запись, с которой подключиться нельзя, остаётся как есть со строкой журнала: её разбирает запуск Host (clearHost).
func (k *Keeper) adopt() {
	k.sweep()
	r, ok := k.hostRecord()
	if !ok {
		return
	}
	skip := func(why string) { k.fault("adopt", "pid", r.Pid, "holder", r.Holder, "why", why) }
	if r.Proto != wire.WireHoldProto {
		skip(fmt.Sprintf("запись держателя Host — протокола %d, а не %d: с ним не говорю, Host будет запущен заново", r.Proto, wire.WireHoldProto))
		return
	}
	h, err := attach(r)
	if err != nil {
		skip("держатель Host не принял хозяина: " + err.Error())
		return
	}
	// курсор этого запуска держателя; его нет, а держатель уже подтверждал — parts.json потерял обработанное
	part := k.parts()["host"]
	if part.Start != r.Start || part.Boot != r.Boot {
		part = partState{Pid: r.Pid, Start: r.Start, Boot: r.Boot}
	}
	if h.greet.Acked > part.Seen {
		h.c.Close()
		skip(fmt.Sprintf("держатель Host подтвердил вывод по кусок %d, а в parts.json курсор %d: обработанное потеряно — выход Host не подтверждён", h.greet.Acked, part.Seen))
		return
	}
	if part.State == "" {
		part.State = stReady
		if err := k.savePart("host", part); err != nil {
			h.c.Close()
			skip("parts.json не записан: " + err.Error())
			return
		}
		k.note("adopt_ready", "pid", h.pid, "build", part.Build, "why", "в записи части нет состояния — её писал прежний Keeper: Host принят как «готова» один раз")
	}
	ready := make(chan struct{})
	if part.State == stReady {
		close(ready)
	}
	k.locked(func() {
		k.host = host{build: part.Build, print: part.Print, needs: part.Needs, want: part.Build, state: part.State, h: h, raised: part.Raised, ready: ready, since: time.Now(),
			aim: target{build: part.Build, print: part.Print, needs: part.Needs}}
	})
	k.watch(h, part)
	k.note("adopt", "pid", h.pid, "build", part.Build, "state", part.State, "acked", h.greet.Acked, "seen", part.Seen)
	k.awaitReady(h)
}

// keeperState — ответ keeper.state по договору; plan назван всегда, и нулём — «плана нет».
type keeperState struct {
	wire.WireKeeperState
	Plan int64 `json:"plan"`
}

// State — ответ keeper.state: сборка Keeper, ОС, части с состоянием по договору — сам Keeper и Host, у каждой сборка и отпечаток кода, —
// ревизия последнего плана, все части которого встали, и прежнее поле host — его читают страницы и выкладка. Отпечаток своего кода Keeper знает из плана:
// часть keeper плана называет файл, которым он работает.
func (k *Keeper) State() keeperState {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := k.host
	part := wire.WireMachinePartStatus{Name: wire.WireMachinePartHost, State: x.state, Build: int64(x.build), Print: x.print, Why: x.why, Since: x.since.UnixMilli()}
	if x.h != nil {
		part.Pid = int64(x.h.pid)
	}
	me := wire.WireMachinePartStatus{Name: wire.WireMachinePartKeeper, State: stReady, Build: int64(buildNumber()), Why: k.selfWhy, Since: k.began.UnixMilli(), Pid: int64(os.Getpid())}
	me.Print = k.selfPrint
	// plan — сборка последнего исполненного плана: расходится с host.build, пока новая сборка ставится или не встала
	return keeperState{Plan: int64(x.want), WireKeeperState: wire.WireKeeperState{Build: int64(buildNumber()), Os: osName(), Pid: int64(os.Getpid()),
		Host:  wire.WireKeeperStateHost{Build: part.Build, State: hostWord[x.state], Why: part.Why, Since: part.Since, Pid: part.Pid},
		Parts: []wire.WireMachinePartStatus{me, part}, Rev: k.rev}}
}
