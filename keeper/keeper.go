package main

// Keeper — исполнитель плана машины. План — ответ флота на builds.plan: план с частями (parts) называет каждую часть по отпечатку кода и
// программы, которые ей нужны. Любую часть плана — Host, посредника, другую — Keeper ведёт одной цепочкой по её имени; свой файл он
// подменяет сам. Один актор исполняет планы по одному и поднимает часть, которая вышла сама. Кадры флота и выход процесса меняют состояние под одним мьютексом и будят актора.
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

// planFile — файл сборки по договору: ссылка живёт час и в plan.json идёт пустой, sha256 — содержимого. ask — файл плана с частями:
// ссылки в плане нет, её даёт каталог по отпечатку в момент скачивания.
type planFile struct {
	wire.WirePlanFile
	ask bool
}

// asked — файл плана с частями по отпечатку: ссылку даст каталог.
func asked(sha string) planFile {
	return planFile{WirePlanFile: wire.WirePlanFile{Sha256: sha}, ask: true}
}

// linked — файл есть откуда скачать.
func (f planFile) linked() bool { return f.Url != "" || f.ask }

// need — программа, которая нужна части: имя и версия.
type need = wire.WirePlanPartNeedsItem

// plan — план машины по договору: прежние поля — одна сборка, архив Host и файл Keeper; новые — ревизия назначения, части и программы.
// План с частями (поле parts есть, и пустое: назначенных частей нет) исполняется по частям, без них — прежними полями. trace — вопроса
// builds.plan, который его принёс (в plan.json не идёт): строка plan журнала связана с запросом.
type plan struct {
	wire.WirePlan
	trace string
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

// target — что цепочка ставит частью: сборка и её файл; у плана с частями — ещё отпечаток кода и программы части.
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

// target — часть плана с частями по имени; false — план её не называет. Программы — по имени: порядок в плане смены части не значит.
func (p plan) target(name string) (target, bool) {
	part := p.part(name)
	if part == nil {
		return target{}, false
	}
	needs := slices.Clone(part.Needs)
	slices.SortFunc(needs, func(a, b need) int { return strings.Compare(a.Name, b.Name) })
	return target{build: int(part.Build), file: new(asked(part.Sha256)), print: part.Print, needs: needs, programs: p.Programs}, true
}

// led — части плана, которые Keeper ведёт процессом: все, кроме него самого, в порядке плана.
func (p plan) led() []string {
	var names []string
	for _, part := range p.Parts {
		if part.Name != wire.WireMachinePartKeeper {
			names = append(names, part.Name)
		}
	}
	return names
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

// part — часть машины глазами Keeper: Host, посредник, любая другая часть плана. Имя части — имя её папки в папке флота, номер её держателя,
// начало её строк журнала (host_start, proxy_start) и слов журнала флота (host.failed, proxy.failed).
type part struct {
	name    string
	state   string // слово договора: none | installing | started | ready | stopping | failed
	build   int    // сборка, с которой работает или работал процесс
	print   string // её отпечаток кода и программы процесса — у запущенного планом с частями
	needs   []need
	want    int           // сборка последнего исполненного плана
	aim     target        // что этот план называл этой частью
	why     string        // причина сбоя или последнего выхода
	since   time.Time     // с какого времени в этом состоянии
	h       *held         // держатель процесса; nil — процесса у Keeper нет
	left    *held         // держатель, от которого получен кадр выхода: выход его процесса подтверждён им, а не ОС
	raised  bool          // процесс поднят после падения: следующее падение — failed
	ready   chan struct{} // закрыт: процесс h сказал «готов»
	restart bool          // запрошен перезапуск той же сборки
	fell    bool          // процесс вышел сам: актор поднимает его или называет сбой
}

// runs — что работает или работало процессом части.
func (x *part) runs() target { return target{build: x.build, print: x.print, needs: x.needs} }

// title — часть словами строк журнала.
func title(name string) string {
	if name == wire.WireMachinePartHost {
		return "Host"
	}
	return "часть " + name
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
	plan      plan             // исполняется
	next      *plan            // ждёт
	parts     map[string]*part // части, которые Keeper ведёт процессом, по имени
	shed      map[string]bool  // части, снятые этим Keeper по плану: в их папках чистка ещё убирает сборки
	stopped   bool
	rev       int64  // ревизия последнего плана, все части которого встали
	selfWaits bool   // файл Keeper плана не встал не сбоем: его ждут от плана флота
	applied   bool   // план k.plan пройден до конца: его ревизию называет сверка settle; со сменой плана сбрасывается тем же захватом
	selfPrint string // отпечаток своего кода: его называет часть keeper плана, чей файл — тот, которым Keeper работает
	selfWhy   string // почему не встал файл Keeper из плана

	sh scripts // запуски скриптов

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
		wake: make(chan struct{}, 1), barred: make(chan struct{}), parts: map[string]*part{}, shed: map[string]bool{}, began: time.Now(), sh: scripts{runs: map[string]*script{}}}
	k.note("keeper_start", "build", buildNumber(), "pid", os.Getpid(), "os", osName())
	return k, nil
}

func (k *Keeper) note(msg string, kv ...any)  { k.j.Add("keeper", "info", msg, kv...) }
func (k *Keeper) warn(msg string, kv ...any)  { k.j.Add("keeper", "warn", msg, kv...) }
func (k *Keeper) fault(msg string, kv ...any) { k.j.Add("keeper", "error", msg, kv...) }

// at — часть по имени; зовётся под мьютексом. Keeper её ещё не вёл — заводится без процесса.
func (k *Keeper) at(name string) *part {
	x := k.parts[name]
	if x == nil {
		x = &part{name: name, state: stNone, since: time.Now()}
		k.parts[name] = x
	}
	return x
}

// names — имена частей, которые Keeper ведёт, по алфавиту; зовётся под мьютексом.
func (k *Keeper) names() []string {
	names := make([]string, 0, len(k.parts))
	for name := range k.parts {
		names = append(names, name)
	}
	slices.Sort(names)
	return names
}

// Run — старт: прежние файлы keeper убраны, держатели частей подключены, сохранённый план исполняется, связь с флотом.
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
		var hs []*held
		k.locked(func() {
			k.stopped = true
			for _, x := range k.parts {
				if x.h != nil {
					hs = append(hs, x.h)
				}
			}
		})
		k.cancel()
		k.shellStop() // остановка и подмена своего файла гасят идущие запуски скриптов
		for _, h := range hs {
			h.c.Close() // держатель живёт: часть остаётся у него
			<-h.done    // чтение вывода кончено: после остановки Keeper в parts.json не пишет
		}
		k.links.Wait()
		k.note("keeper_exit")
		close(k.done)
	}()
}

// Stop — штатная остановка: долгий шаг прерван, связь закрыта, части и сессии живут у держателей; keeper_exit — последняя строка.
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

// actor — планы по одному, затем перезапуск по запросу и части, вышедшие сами; выход — остановка или подмена себя.
func (k *Keeper) actor() {
	for k.ctx.Err() == nil {
		k.mu.Lock()
		p := k.next
		k.next = nil
		k.mu.Unlock()
		if p != nil && !k.named(*p) {
			continue // отказанный план планом Keeper не становится: ни состояния, ни чистки по нему нет
		}
		k.locked(func() {
			if p != nil {
				k.plan, k.applied = *p, false
			}
		})
		if p != nil {
			if k.execute(*p) {
				return
			}
			continue
		}
		if k.restarts() {
			continue // пока шла цепочка одной части, могла выйти другая
		}
		select {
		case <-k.ctx.Done():
		case <-k.wake:
		}
	}
}

// execute — план целиком. План с частями: первым Keeper применяет себя — подменил файл и вышел, остальное по тому же плану с диска доводит
// новый Keeper; потом снимает части, которых план больше не называет, и ведёт остальные одной цепочкой, по одной, в порядке плана. Свой
// файл не встал — остальные части этот Keeper не трогает: их ведёт Keeper из плана. Ревизию Keeper называет исполненной, когда встали все
// части плана: последняя сказала «готов» после предела ожидания — в тот же момент (said). В конце — чистка папок сборок и программ.
// true — keeper подменил себя.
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

// named — имена частей плана годятся: имя части — имя её папки в папке флота и id её держателя. Негодное — план не исполняется, отказ
// словом в журналах машины и флота.
func (k *Keeper) named(p plan) bool {
	for _, part := range p.Parts {
		if !files.Name(part.Name) {
			why := fmt.Sprintf("план называет часть негодным именем %q — план не исполнен, части машины не тронуты", part.Name)
			k.fault("plan_bad", "build", p.Build, "why", why)
			k.ledger("keeper.failed", fmt.Sprintf("сборка %d — %s", p.Build, why), map[string]any{"build": p.Build})
			return false
		}
	}
	return true
}

// savePlan — план на диск без ссылок: они живут час.
func (k *Keeper) savePlan(p plan) error {
	p.Host.Url, p.Keeper.Url = "", ""
	b, _ := json.Marshal(p)
	return files.Write(filepath.Join(k.home, "plan.json"), b)
}

// run — исполнение плана без чистки; true — keeper подменил себя.
func (k *Keeper) run(p plan) bool {
	k.locked(func() {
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
	if kp := p.part(wire.WireMachinePartKeeper); kp != nil {
		if k.selfUpdate(int(kp.Build), asked(kp.Sha256), nil) {
			return true
		}
		stood := false
		k.locked(func() {
			if stood = k.selfWhy == ""; stood {
				k.selfPrint = kp.Print
			}
		})
		if !stood || k.ctx.Err() != nil {
			k.down(p)
			return false
		}
	}
	if !p.parted() {
		// план без частей — сборка прежнего вида: её исполняет её же Keeper. Этот подменяет себя им; остальное не трогает.
		// План встаёт на диск, когда файл того Keeper проверен: он стартует с ним; подмена не вышла — на диске прежний план
		if k.selfUpdate(int(p.Build), planFile{WirePlanFile: p.Keeper}, func() error { return k.savePlan(p) }) {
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
	dropped := k.drop(p)
	for _, name := range p.led() {
		if k.ctx.Err() != nil {
			return false
		}
		t, _ := p.target(name)
		k.apply(p, name, t)
	}
	if k.ctx.Err() != nil {
		return false
	}
	// план пройден: все части уже стоят — ревизия исполнена; ещё нет — её назовёт «готов» последней части (said), и после перезапуска
	// части, упавшей посреди плана, — тоже. Снятие части не завершилось — план не пройден: ревизию назовёт план, который её снимет
	k.locked(func() {
		k.applied = dropped
		k.settle()
	})
	return false
}

// settle — сверка «ревизия плана исполнена»: план пройден до конца, свой файл Keeper встал, каждая часть плана работает тем, что он
// называет, и сказала «готов», а частей вне плана Keeper не ведёт — неснятая часть ревизию держит. Зовётся под мьютексом: в конце плана
// и на каждом «готов».
func (k *Keeper) settle() {
	if !k.applied || k.plan.Rev == 0 || k.selfWhy != "" {
		return
	}
	for name := range k.parts {
		if k.plan.part(name) == nil {
			return
		}
	}
	for _, name := range k.plan.led() {
		t, _ := k.plan.target(name)
		if x := k.parts[name]; x == nil || x.h == nil || x.state != stReady || !t.same(x.runs()) {
			return
		}
	}
	k.rev = k.plan.Rev
}

// down — свой файл Keeper из плана не встал, и остальные части этот Keeper не трогает: часть плана при этом не работает — строка с
// причиной в журналах машины и флота. Чинит агент: новое назначение или файл Keeper.
func (k *Keeper) down(p plan) {
	for _, name := range p.led() {
		var why string
		k.locked(func() {
			if x := k.parts[name]; (x == nil || x.h == nil) && k.selfWhy != "" && !k.selfWaits {
				why = title(name) + " не поднят: файл Keeper плана не встал — " + k.selfWhy
			}
		})
		if why == "" || k.ctx.Err() != nil {
			continue
		}
		k.fault(name+"_down", "build", p.Build, "why", why)
		k.ledger(name+".failed", fmt.Sprintf("%s %d — %s", title(name), p.Build, why), map[string]any{"build": p.Build})
	}
}

// drop — части, которых план с частями больше не называет: процесс останавливается штатно, запись о части убирается. Не вышел за предел —
// failed со словом, запись на месте: чинит агент. true — сняты все; имена снятых помнит shed: их папки сборок убирает чистка.
func (k *Keeper) drop(p plan) bool {
	saved := k.savedParts()
	var gone []string
	k.locked(func() {
		for name := range k.parts {
			if _, ok := saved[name]; !ok {
				saved[name] = partState{}
			}
		}
	})
	for name := range saved {
		if p.part(name) == nil {
			gone = append(gone, name)
		}
	}
	slices.Sort(gone)
	all := true
	for _, name := range gone {
		err := k.stop(name)
		if err == nil {
			err = k.clear(name)
		}
		if k.ctx.Err() != nil {
			return false
		}
		if err != nil {
			if err != errStuck { // свой сбой stop уже назвал
				k.fail(name, saved[name].Build, "снятие части, которой нет в плане: "+err.Error())
			}
			all = false
			continue
		}
		if err := k.forgetPart(name); err != nil {
			k.fault("part_removed", "name", name, "why", "parts.json не записан: "+err.Error())
			all = false
			continue
		}
		k.locked(func() { delete(k.parts, name); k.shed[name] = true })
		k.note("part_removed", "name", name, "why", "план части не называет — процесс остановлен, запись убрана")
	}
	return all
}

func (k *Keeper) partDir(name string) string  { return filepath.Join(k.home, name) }
func (k *Keeper) partData(name string) string { return filepath.Join(k.partDir(name), "data") }

// move — переход состояния части по таблице; зовётся под мьютексом. Перехода в таблице нет — строка журнала: это дефект кода.
func (k *Keeper) move(x *part, to string) {
	if x.state == to {
		return
	}
	ok := false
	for _, s := range moves[x.state] {
		ok = ok || s == to
	}
	if !ok {
		k.fault("state_bad", "name", x.name, "from", x.state, "to", to, "why", "перехода нет в таблице состояний части")
	}
	x.state, x.since = to, time.Now()
}

// Входы цепочки.
const (
	byPlan = "plan" // смена по плану
	byAsk  = "ask"  // перезапуск по запросу
	byFall = "fall" // перезапуск после падения
)

// apply — вход цепочки «смена по плану»: процесс части уже то, что называет план (тот же отпечаток кода и те же программы), — делать
// нечего, и процесс другой части при этом не трогается. Сбой части на сборке, готовой на диске, тот же план не трогает: решают перезапуск
// и новый план; сборка или программа части, которая не встала на диск, — не «та же»: тот же план ставит её снова.
func (k *Keeper) apply(p plan, name string, t target) {
	k.mu.Lock()
	x := k.at(name)
	same := (x.state == stFailed || x.fell) && t.same(x.aim) && k.onDisk(name, t)
	if x.h != nil {
		if same = t.same(x.runs()); same {
			x.why = ""
		}
	}
	x.want, x.aim = int(p.Build), t
	old := x.build
	k.mu.Unlock()
	if same || !k.chain(byPlan, name, t) {
		return
	}
	if old != 0 && old != t.build {
		k.note(name+"_updated", "from", old, "to", t.build)
		k.ledger(name+".updated", fmt.Sprintf("%s %d → %d", title(name), old, t.build), map[string]any{"from": old, "to": t.build})
	}
}

// restarts — входы цепочки без плана, по одной части за раз: перезапуск по запросу (упавшая часть поднимается так же) и перезапуск после
// падения. Первое падение — один перезапуск; падение процесса, поднятого после падения, — failed, сказал он «готов» или нет. Сессии живут
// в своих держателях. true — часть нашлась: за время её цепочки могла выйти другая.
func (k *Keeper) restarts() bool {
	k.mu.Lock()
	var x part
	found := false
	for _, name := range k.names() {
		if at := k.parts[name]; at.restart || at.fell {
			x, found = *at, true
			at.restart, at.fell = false, false
			break
		}
	}
	p := k.plan
	k.mu.Unlock()
	if !found || k.ctx.Err() != nil {
		return false
	}
	// перезапускается то, что работало: та же сборка с теми же программами; ничего не работало — то, что называл план
	t := x.runs()
	if t.build == 0 {
		t = x.aim
	}
	// сборка плана сверяется с его отпечатком; другая — та, что работала, — берётся с диска по своей метке
	t.file, t.programs = nil, p.Programs
	if pt, ok := p.target(x.name); ok && pt.build == t.build && pt.file.Sha256 != "" {
		t.file = pt.file
	}
	build := t.build
	switch {
	case x.restart:
		if k.chain(byAsk, x.name, t) {
			k.note(x.name+"_restart", "build", build)
			k.ledger(x.name+".restarted", fmt.Sprintf("%s %d перезапущен по запросу", title(x.name), build), map[string]any{"build": build})
		}
	case x.raised:
		k.fail(x.name, build, "второе падение: "+x.why)
	default:
		k.chain(byFall, x.name, t)
	}
	return true
}

// chain — одна цепочка любой части для смены по плану, перезапуска по запросу и перезапуска после падения: сборка и программы части на
// диске (скачать, сверить, распаковать — что лежит, не качается) → проверка новой → остановка прежней → запуск → «готов». До остановки
// прежняя работает в своём состоянии: не скачалась, не сошлась, не проверилась — она не тронута, причина — в журналах машины и флота.
// true — процесс запущен; сказал ли он «готов», говорит состояние.
func (k *Keeper) chain(by, name string, t target) bool {
	build, file := t.build, t.file
	k.locked(func() {
		x := k.at(name)
		x.fell = false
		if x.h == nil {
			k.move(x, stInstalling)
		}
	})
	word := ""
	if by != byPlan {
		word = "перезапуск: "
	}
	var dir string
	var err error
	if file != nil {
		dir, err = k.install(name, build, *file)
	} else {
		dir, err = k.installed(name, build)
	}
	var progs map[string]string
	if err == nil {
		progs, err = k.programs(name, t)
	}
	if err == errNoLink && by == byPlan { // сборки или программы нет на диске, ссылку взять неоткуда — это не сбой: её принесёт план флота
		k.locked(func() {
			if x := k.at(name); x.h == nil {
				k.move(x, stNone)
			}
		})
		k.note("plan_waits", "name", name, "build", build, "why", "сборки или программы нет на диске, ссылку взять неоткуда — жду план флота")
		return false
	}
	if err == nil {
		if err = k.check(name, build, dir, progs); err == nil {
			k.note(name+"_check", "build", build, "by", by)
		}
	}
	if err == nil {
		err = k.stop(name)
	}
	if err == nil {
		err = k.clear(name)
	}
	var h *held
	if err == nil {
		h, err = k.start(name, t, dir, progs, by == byFall)
	}
	if k.ctx.Err() != nil {
		return false
	}
	if err != nil {
		if err != errStuck { // свой сбой stop уже назвал
			k.fail(name, build, word+err.Error())
		}
		return false
	}
	k.awaitReady(name, h)
	return true
}

// fail — сбой части: процесс, который работает, работает дальше в своём состоянии с причиной, иначе failed; строка в журнале машины и
// в журнале флота. build части не меняется: это сборка процесса, который работал, — номер несостоявшейся в причине и в поле plan.
func (k *Keeper) fail(name string, build int, why string) {
	k.locked(func() {
		x := k.at(name)
		x.why = why
		if x.h == nil {
			k.move(x, stFailed)
		}
	})
	k.fault(name+"_failed", "build", build, "why", why)
	k.ledger(name+".failed", fmt.Sprintf("%s %d — %s", title(name), build, why), map[string]any{"build": build})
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

var errStuck = fmt.Errorf("часть не вышла")

// stop — выход процесса части: закрыть ввод, не вышел за предел — убить, не вышел и тогда — failed. Связь с держателем оборвалась без
// кадра выхода — вышел ли процесс, решает clear.
func (k *Keeper) stop(name string) error {
	k.mu.Lock()
	var h *held
	build := 0
	if x := k.parts[name]; x != nil && x.h != nil {
		h, build = x.h, x.build
		k.move(x, stStopping)
	}
	k.mu.Unlock()
	if h == nil {
		return nil
	}
	k.note(name+"_stop", "build", build, "pid", h.pid)
	h.closeInput()
	if k.wait(h) {
		return nil
	}
	if k.ctx.Err() != nil {
		return k.ctx.Err()
	}
	k.fault("stop_late", "name", name, "why", fmt.Sprintf("%s %d не вышел за %v после «закрой ввод» — держатель убивает процесс", title(name), build, k.o.Stop))
	h.kill()
	if k.wait(h) {
		return nil
	}
	if k.ctx.Err() != nil {
		return k.ctx.Err()
	}
	k.locked(func() { k.at(name).h = nil })
	k.fail(name, build, fmt.Sprintf("%s %d не вышел и за %v после «убей»", title(name), build, k.o.Stop))
	return errStuck
}

// start — процесс части под держателем — программой holder части: node src/main.ts сборки, рабочая папка — данные части. Потомки
// отпущены: держатели сессий переживают и Host, и его держателя. Программы части держатель кладёт в запись о процессе: кто их называет,
// тот их держит. Замок «один процесс части на папку данных» берёт держатель: занят — он отказывает словом locked, часть не запущена.
// Единственное место запуска части; raised — она поднята после падения.
func (k *Keeper) start(name string, t target, dir string, progs map[string]string, raised bool) (*held, error) {
	build, data := t.build, k.partData(name)
	os.MkdirAll(data, 0o700)
	args := []string{"--id", name, "--owner", "keeper", "--cwd", data, "--detach-children", "--lock", filepath.Join(data, name+".lock")}
	for _, n := range t.needs {
		if n.Name != wire.WireProgramNameHolder { // себя держатель называет сам
			args = append(args, "--program", n.Name+","+n.Version+","+progs[n.Name])
		}
	}
	args = append(args, "--", progs[wire.WireProgramNameNode], filepath.Join(dir, "src", "main.ts"))
	rec, err := spawnHolder(progs[wire.WireProgramNameHolder], args, k.env(name, build, progs), k.o.HolderWait)
	if err != nil {
		return nil, fmt.Errorf("запуск: %w", err)
	}
	h, err := attach(rec)
	if err != nil {
		return nil, fmt.Errorf("запуск: %w", err)
	}
	saved := partState{Build: build, Print: t.print, Needs: t.needs, Pid: rec.Pid, Start: rec.Start, Boot: rec.Boot, State: stStarted, Raised: raised}
	if err := k.savePart(name, saved); err != nil {
		h.c.Close()
		return nil, fmt.Errorf("запуск: parts.json не записан: %w", err)
	}
	k.locked(func() {
		x := k.at(name)
		x.h, x.build, x.print, x.needs, x.why, x.raised, x.ready = h, build, t.print, t.needs, "", raised, make(chan struct{})
		x.fell = false // падения до этого запуска он и закрыл
		k.move(x, stStarted)
	})
	k.watch(name, h, saved)
	k.note(name+"_start", "build", build, "pid", h.pid)
	return h, nil
}

// awaitReady — ждать «готов» от процесса h части до предела. Не сказал — failed, процесс не тронут: «готов» после предела переводит в ready.
func (k *Keeper) awaitReady(name string, h *held) {
	k.mu.Lock()
	x := k.at(name)
	ready, build := x.ready, x.build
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
	why := fmt.Sprintf("%s %d не сказал «готов» за %v — процесс не тронут", title(name), build, k.o.Ready)
	k.locked(func() {
		if late = x.h == h && x.state == stStarted; late {
			x.why = why
			k.move(x, stFailed)
		}
	})
	if late {
		k.fault(name+"_failed", "build", build, "why", why)
		k.ledger(name+".failed", fmt.Sprintf("%s %d — %s", title(name), build, why), map[string]any{"build": build})
	}
}

// said — процесс h части сказал «готов»: запись «готова» уже в parts.json. После предела ожидания — тоже ready, со строкой журнала.
func (k *Keeper) said(name string, h *held) {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := k.parts[name]
	if x == nil || x.h != h || x.state != stStarted && x.state != stFailed {
		return
	}
	if x.state == stFailed {
		k.note(name+"_ready", "build", x.build, "pid", h.pid, "why", "«готов» после предела ожидания — "+title(name)+" готов")
	} else {
		k.note(name+"_ready", "build", x.build, "pid", h.pid)
	}
	x.why = ""
	k.move(x, stReady)
	k.settle()
	close(x.ready)
}

// exited — процесс части вышел или связь с держателем оборвалась: при остановке цепочкой — не падение, иначе — падение. Штатная остановка —
// только та, которую начал сам Keeper: сигнал остановки, пришедший держателю части мимо Keeper, — тоже падение. Настоящую остановку ОС
// Keeper получает сам: он уже остановлен (stopped) или цепочка встанет на его ctx.
func (k *Keeper) exited(name string, h *held) {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := k.parts[name]
	if k.stopped || x == nil || x.h != h {
		return
	}
	x.h = nil
	if h.exit != nil {
		x.left = h
	}
	why := h.why()
	switch {
	case x.state == stStopping:
		k.note(name+"_exit", "build", x.build, "why", why)
	default:
		x.why, x.fell = why, true
		k.move(x, stNone)
		k.fault(name+"_exit", "build", x.build, "why", fmt.Sprintf("%s %d вышел сам: %s", title(name), x.build, why))
	}
	k.poke()
}

// askRestart — запрос перезапуска части: исполняет актор, чтобы не пересечься с планом. Отказ — слово и причина: себя Keeper не
// перезапускает (его ведёт служба ОС), части, которую он не ведёт, запрос не заводит.
func (k *Keeper) askRestart(name string) (word, why string) {
	if name == "" || name == wire.WireMachinePartKeeper {
		return wire.WireWordBadInput, "part — часть, которую ведёт Keeper; назвали «" + name + "»"
	}
	k.locked(func() {
		if x := k.parts[name]; x != nil {
			x.restart = true
		} else {
			word, why = wire.WireWordNotFound, "части "+name+" нет в плане машины"
		}
	})
	k.poke()
	return
}

// readyLine — кусок вывода части — её строка «готов» договора.
func readyLine(b []byte, name string) bool {
	var r wire.WireReady
	return json.Unmarshal(b, &r) == nil && r.Type == wire.WireReadyType && string(r.Part) == name
}

// watch — вести вывод части: курсор — в parts.json до подтверждения. Строка «готов» — сначала запись «готова» вместе с курсором, потом всё
// остальное; повторная строка того же запуска — без действия.
func (k *Keeper) watch(name string, h *held, saved partState) {
	saw := false
	h.watch(saved.Seen, func(b []byte) { saw = saw || readyLine(b, name) }, func(seen int64) error {
		saved.Seen = seen
		news := saw && saved.State != stReady
		if news {
			saved.State = stReady
		}
		if err := k.savePart(name, saved); err != nil {
			return err
		}
		if news {
			k.said(name, h)
		}
		return nil
	}, func(h *held) { k.exited(name, h) })
}

// adopt — держатели частей на старте: подключиться к каждому и продолжить с курсора из parts.json; держатели сессий (owner host) Keeper
// не трогает. Сначала уборка: запись по договору, пережившая её, — запись живого держателя. Запись части говорит, с чего продолжать:
// «готова» — восстановлено; «запущена» — ждать «готов» дальше: неподтверждённый вывод держатель отдаёт новому хозяину; состояния в записи
// нет — её писал Keeper, который «готов» не читал: часть принята как «готова» один раз.
// Запись, с которой подключиться нельзя, остаётся как есть со строкой журнала: её разбирает запуск части (clear).
func (k *Keeper) adopt() {
	k.sweep()
	waits := map[string]*held{}
	for _, r := range k.records() {
		if h := k.adoptPart(r); h != nil {
			waits[r.Id] = h
		}
	}
	for name, h := range waits {
		k.awaitReady(name, h)
	}
}

// adoptPart — принять часть по записи её держателя; nil — подключиться нельзя.
func (k *Keeper) adoptPart(r wire.WireProcRecord) *held {
	name := r.Id
	skip := func(why string) { k.fault("adopt", "name", name, "pid", r.Pid, "holder", r.Holder, "why", why) }
	if r.Proto != wire.WireHoldProto {
		skip(fmt.Sprintf("запись держателя — протокола %d, а не %d: с ним не говорю, %s будет запущен заново", r.Proto, wire.WireHoldProto, title(name)))
		return nil
	}
	h, err := attach(r)
	if err != nil {
		skip("держатель не принял хозяина: " + err.Error())
		return nil
	}
	// курсор этого запуска держателя; его нет, а держатель уже подтверждал — parts.json потерял обработанное
	saved := k.savedParts()[name]
	if saved.Start != r.Start || saved.Boot != r.Boot {
		saved = partState{Pid: r.Pid, Start: r.Start, Boot: r.Boot}
	}
	if h.greet.Acked > saved.Seen {
		h.c.Close()
		skip(fmt.Sprintf("держатель подтвердил вывод по кусок %d, а в parts.json курсор %d: обработанное потеряно — выход процесса не подтверждён", h.greet.Acked, saved.Seen))
		return nil
	}
	if saved.State == "" {
		saved.State = stReady
		if err := k.savePart(name, saved); err != nil {
			h.c.Close()
			skip("parts.json не записан: " + err.Error())
			return nil
		}
		k.note("adopt_ready", "name", name, "pid", h.pid, "build", saved.Build, "why", "в записи части нет состояния — её писал прежний Keeper: часть принята как «готова» один раз")
	}
	ready := make(chan struct{})
	if saved.State == stReady {
		close(ready)
	}
	k.locked(func() {
		k.parts[name] = &part{name: name, build: saved.Build, print: saved.Print, needs: saved.Needs, want: saved.Build, state: saved.State, h: h, raised: saved.Raised,
			ready: ready, since: time.Now(), aim: target{build: saved.Build, print: saved.Print, needs: saved.Needs}}
	})
	k.watch(name, h, saved)
	k.note("adopt", "name", name, "pid", h.pid, "build", saved.Build, "state", saved.State, "acked", h.greet.Acked, "seen", saved.Seen)
	return h
}

// keeperState — ответ keeper.state по договору; plan назван всегда, и нулём — «плана нет».
type keeperState struct {
	wire.WireKeeperState
	Plan int64 `json:"plan"`
}

// State — ответ keeper.state: сборка Keeper, ОС, части с состоянием по договору — сам Keeper, Host и каждая часть плана, у каждой сборка
// и отпечаток кода, — ревизия последнего плана, все части которого встали, и прежнее поле host — его читают страницы и выкладка.
// Отпечаток своего кода Keeper знает из плана: часть keeper плана называет файл, которым он работает.
func (k *Keeper) State() keeperState {
	k.mu.Lock()
	defer k.mu.Unlock()
	me := wire.WireMachinePartStatus{Name: wire.WireMachinePartKeeper, State: stReady, Build: int64(buildNumber()), Why: k.selfWhy, Since: k.began.UnixMilli(), Pid: int64(os.Getpid())}
	me.Print = k.selfPrint
	// Host назван всегда, и без процесса; дальше — части плана в его порядке, затем те, что Keeper ведёт сверх плана
	names := []string{wire.WireMachinePartHost}
	for _, name := range append(k.plan.led(), k.names()...) {
		if !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	parts := []wire.WireMachinePartStatus{me}
	for _, name := range names {
		x := k.parts[name]
		if x == nil {
			x = &part{state: stNone, since: k.began}
		}
		st := wire.WireMachinePartStatus{Name: wire.WireMachinePart(name), State: x.state, Build: int64(x.build), Print: x.print, Why: x.why, Since: x.since.UnixMilli()}
		if x.h != nil {
			st.Pid = int64(x.h.pid)
		}
		parts = append(parts, st)
	}
	host, want := parts[1], 0
	if x := k.parts[wire.WireMachinePartHost]; x != nil {
		want = x.want
	}
	// plan — сборка последнего исполненного плана: расходится с host.build, пока новая сборка ставится или не встала
	return keeperState{Plan: int64(want), WireKeeperState: wire.WireKeeperState{Build: int64(buildNumber()), Os: osName(), Pid: int64(os.Getpid()),
		Host:  wire.WireKeeperStateHost{Build: host.Build, State: hostWord[host.State], Why: host.Why, Since: host.Since, Pid: host.Pid},
		Parts: parts, Rev: k.rev}}
}
