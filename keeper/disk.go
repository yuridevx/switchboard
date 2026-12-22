package main

// Диск машины. Сборка части — <имя части>/<сборка>/ с меткой build.sha256, программа — programs/<имя>/<версия>/<имя>[.exe]: архив плана,
// скачанный потоком, сверенный sha256 и распакованный рядом, встаёт на место переименованием; доустановки на машине нет, готовое не
// качается. <имя части>/data — данные части: смену сборки они переживают.
import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"switchboard/keeper/files"
	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// stamp — метка готовой сборки: отпечаток её архива.
const stamp = "build.sha256"

func (k *Keeper) buildDir(name string, build int) string {
	return filepath.Join(k.partDir(name), strconv.Itoa(build))
}

// programFile — место файла программы этой версии в папке флота.
func (k *Keeper) programFile(n need) string {
	return filepath.Join(k.home, "programs", n.Name, n.Version, exe(n.Name))
}

// built — сборка части лежит на диске: метка — отпечаток архива из плана; плана для неё нет (поднимается та, что работала) — любая метка.
func (k *Keeper) built(name string, t target) bool {
	b, err := os.ReadFile(filepath.Join(k.buildDir(name, t.build), stamp))
	return err == nil && (t.sha == nil || strings.TrimSpace(string(b)) == *t.sha)
}

// onDisk — всё, что цепочке нужно для запуска части, уже на диске: сборка и файл каждой её программы.
func (k *Keeper) onDisk(name string, t target) bool {
	return k.built(name, t) && !slices.ContainsFunc(t.needs, func(n need) bool { return !fileExists(k.programFile(n)) })
}

// errNoLink — файла нет на диске и взять его неоткуда: план — с диска, а связи с флотом, чтобы спросить ссылку, нет.
var errNoLink = errors.New("файла нет на диске, и ссылку взять неоткуда")

// install — сборка части и её программы на диске: чего нет — доставляется. Возврат — папка сборки и путь файла каждой программы по имени.
// План без sha256 архива не исполняется: метка на диске сверяется только с ним.
func (k *Keeper) install(name string, t target) (dir string, progs map[string]string, err error) {
	dir, progs = k.buildDir(name, t.build), map[string]string{}
	what := fmt.Sprintf("%s %d", title(name), t.build)
	switch {
	case t.sha != nil && *t.sha == "":
		return "", nil, fmt.Errorf("download_failed: в плане нет sha256 архива %s", what)
	case k.built(name, t):
	case t.sha == nil:
		return "", nil, fmt.Errorf("download_failed: сборки %d части %s нет на диске", t.build, name)
	default:
		if err := k.place(what, *t.sha, dir, filepath.Join("src", "main.ts"), true); err != nil {
			return "", nil, err
		}
		k.note("installed", "name", name, "build", t.build)
	}
	for _, n := range t.needs {
		what := "программа " + n.Name + " " + n.Version
		if !files.Name(n.Name) || !files.Name(n.Version) {
			return "", nil, fmt.Errorf("download_failed: %s: имя и версия должны годиться в имя папки", what)
		}
		path := k.programFile(n)
		if progs[n.Name] = path; fileExists(path) {
			continue
		}
		i := slices.IndexFunc(t.programs, func(p wire.WirePlanProgram) bool { return p.Name == n.Name && p.Version == n.Version && p.Sha256 != "" })
		if i < 0 {
			return "", nil, fmt.Errorf("download_failed: %s: на диске её нет, и план её не называет", what)
		}
		if err := k.place(what, t.programs[i].Sha256, filepath.Dir(path), exe(n.Name), false); err != nil {
			return "", nil, err
		}
		k.note("program", "name", n.Name, "version", n.Version)
	}
	for _, need := range []string{wire.WireProgramNameNode, wire.WireProgramNameHolder} {
		if progs[need] == "" {
			return "", nil, fmt.Errorf("download_failed: часть %s не называет программу %s: запускать её нечем", name, need)
		}
	}
	return dir, progs, nil
}

// place — архив с отпечатком sha встаёт папкой dir: скачан, сверен, распакован рядом, файл must в нём есть, на место — переименованием;
// marked — с меткой готовой сборки. Не вышло — прежнее в dir не тронуто, архива и черновика на диске нет.
func (k *Keeper) place(what, sha, dir, must string, marked bool) error {
	archive, next, old := dir+".tgz", dir+".new", dir+".old"
	os.RemoveAll(next)
	os.RemoveAll(old)
	os.MkdirAll(filepath.Dir(dir), 0o700)
	defer os.Remove(archive)
	defer os.RemoveAll(next)
	defer os.RemoveAll(old)
	if err := k.fetch(what, sha, archive); err != nil {
		return err
	}
	err := unpack(archive, next)
	if err == nil && !fileExists(filepath.Join(next, must)) {
		err = fmt.Errorf("в архиве нет файла %s", must)
	}
	if err == nil && marked {
		err = os.WriteFile(filepath.Join(next, stamp), []byte(sha+"\n"), 0o600)
	}
	if err == nil { // прежняя сперва отодвигается: занята живым процессом (Windows) — отказ, и она цела
		if err = os.Rename(dir, old); err == nil || os.IsNotExist(err) {
			if err = os.Rename(next, dir); err != nil {
				os.Rename(old, dir)
			}
		}
	}
	if err != nil {
		return fmt.Errorf("download_failed: %s: на диск не встало: %v", what, err)
	}
	return nil
}

// beat — чтение потока скачивания: каждый пришедший кусок отодвигает предел простоя.
type beat struct {
	r    io.Reader
	idle *time.Timer
	d    time.Duration
}

func (b beat) Read(p []byte) (int, error) {
	n, err := b.r.Read(p)
	if n > 0 {
		b.idle.Reset(b.d)
	}
	return n, err
}

// askLink — ссылка на файл каталога по отпечатку: её просят в момент скачивания. План с диска (его не принёс вопрос флоту), а связи нет —
// errNoLink: файл принесёт план флота. План флота, а ссылка не пришла — сбой с причиной.
func (k *Keeper) askLink(what, sha string) (string, error) {
	var disk bool
	k.locked(func() { disk = k.plan.trace == "" })
	if k.c.Base == "" || k.key == "" || k.isBarred() {
		if disk {
			return "", errNoLink
		}
		return "", fmt.Errorf("download_failed: ссылка на %s: нет связи с флотом", what)
	}
	ctx, cancel := context.WithTimeout(k.ctx, k.o.PlanWait)
	defer cancel()
	var r reply
	var res struct {
		URL string `json:"url"`
	}
	err := k.post(ctx, map[string]any{"type": "builds.link", "id": "r" + newID(), "trace": "t" + newID(), "sha256": sha}, &r)
	switch {
	case ctx.Err() == context.DeadlineExceeded:
		err = fmt.Errorf("не ответил за %v", k.o.PlanWait)
	case errors.As(err, new(*url.Error)) && disk: // связи с флотом нет: файл принесёт план флота, когда она будет
		return "", errNoLink
	case err != nil:
		err = fmt.Errorf("не ответил: %w", err)
	case !r.OK:
		err = fmt.Errorf("%s %s", r.Error, r.Why)
	case json.Unmarshal(r.Result, &res) != nil || res.URL == "":
		err = errors.New("в ответе нет ссылки")
	}
	if err != nil {
		return "", fmt.Errorf("download_failed: ссылка на %s: builds.link: %w", what, err)
	}
	return res.URL, nil
}

// fetch — файл с отпечатком sha потоком в dst, sha256 считается на лету. Предел — на простой потока, а не на весь файл. Не скачался или отпечаток
// не сошёлся — файла на диске нет. В ошибке нет ссылки: её подпись — секрет.
func (k *Keeper) fetch(what, sha, dst string) error {
	link, err := k.askLink(what, sha)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(k.ctx)
	defer cancel()
	idle := time.AfterFunc(k.o.Download, cancel)
	defer idle.Stop()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return fmt.Errorf("download_failed: GET %s: ссылка не разобрана", what)
	}
	sum := sha256.New()
	resp, err := http.DefaultClient.Do(req)
	if err == nil {
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("download_failed: GET %s: %d", what, resp.StatusCode)
		}
		var out *os.File
		if out, err = os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755); err == nil {
			_, err = io.Copy(io.MultiWriter(out, sum), beat{resp.Body, idle, k.o.Download})
			if cerr := out.Close(); err == nil {
				err = cerr
			}
		}
	}
	if err != nil {
		os.Remove(dst)
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		if ctx.Err() != nil && k.ctx.Err() == nil {
			return fmt.Errorf("download_failed: GET %s: поток стоял %v", what, k.o.Download)
		}
		return fmt.Errorf("download_failed: GET %s: %v", what, err)
	}
	if got := hex.EncodeToString(sum.Sum(nil)); got != sha {
		os.Remove(dst)
		return fmt.Errorf("download_failed: sha256 %s — в плане %s, у файла %s", what, sha, got)
	}
	return nil
}

// env — окружение части сборки: с ним идут и запуск, и проверка; у всех частей оно одной формы. SB_DATA — папка данных части. SB_BOOT —
// метка загрузки ОС: по ней Host сверяет записи о процессах своих сессий. SB_HOLDER, SB_CLAUDE, SB_AGY и SB_CODEX — готовые пути программ, которые
// часть называет: путей она не выводит.
func (k *Keeper) env(name string, build int, progs map[string]string) []string {
	env := append(os.Environ(), "SB_HOME="+k.home, "SB_FLEET="+k.fleet, "SB_MACHINE="+k.machine, "SB_BASE="+k.c.Base,
		"SB_BUILD="+strconv.Itoa(build), "SB_DATA="+k.partData(name), "SB_BOOT="+hold.Boot())
	for name, path := range progs { // SB_HOLDER, SB_CLAUDE, SB_AGY, SB_CODEX
		if name != wire.WireProgramNameNode {
			env = append(env, "SB_"+strings.ToUpper(name)+"="+path)
		}
	}
	if k.o.Group != "" { // группа ОС Keeper: в ней держатель ведёт группы удерживаемых программ
		env = append(env, "SB_CGROUP="+k.o.Group)
	}
	return env
}

// checked — ответ команды проверки, у Keeper и у частей один: строка JSON.
type checked struct {
	Ok    bool   `json:"ok"`
	Build int    `json:"build"`
	Why   string `json:"why,omitempty"`
}

// ask — команда проверки нового до того, как тронуто прежнее: код 0 и строка {"ok":true} за предел limit, иначе — отказ словом.
func (k *Keeper) ask(what string, limit time.Duration, dir string, env []string, argv ...string) (r checked, err error) {
	ctx, cancel := context.WithTimeout(k.ctx, limit)
	defer cancel()
	c := exec.CommandContext(ctx, argv[0], argv[1:]...)
	c.Env, c.Dir, c.WaitDelay = env, dir, waitDelay
	hold.Detached(c) // своя группа, без окна: у службы консоли нет
	out, err := c.Output()
	if k.ctx.Err() != nil {
		return r, k.ctx.Err() // остановка прервала проверку: это не её отказ
	}
	if ctx.Err() == context.DeadlineExceeded {
		return r, fmt.Errorf("check_failed: %s: проверка не ответила за %v", what, limit)
	}
	text := strings.TrimSpace(string(out))
	if json.Unmarshal([]byte(text), &r) != nil || err != nil || !r.Ok {
		if r.Why == "" {
			r.Why = fmt.Sprintf("ответ «%s» (%v)", text[max(0, len(text)-2000):], err)
		}
		return r, fmt.Errorf("check_failed: %s: проверка не прошла: %s", what, r.Why)
	}
	return r, nil
}

// check — проверка сборки части: node <сборка>/src/main.ts --check с окружением запуска.
func (k *Keeper) check(name string, build int, dir string, progs map[string]string) error {
	os.MkdirAll(k.partData(name), 0o700)
	_, err := k.ask(fmt.Sprintf("%s %d", title(name), build), k.o.Check, k.partData(name), k.env(name, build, progs),
		progs[wire.WireProgramNameNode], filepath.Join(dir, "src", "main.ts"), "--check")
	return err
}

// fileSha — sha256 файла.
func fileSha(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// unpack — tar.gz в dir: только файлы и папки, только внутри dir.
func unpack(archive, dir string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	tr := tar.NewReader(zr)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if !filepath.IsLocal(h.Name) {
			return fmt.Errorf("путь вне папки: %s", h.Name)
		}
		path := filepath.Join(dir, h.Name)
		switch h.Typeflag {
		case tar.TypeDir:
			err = os.MkdirAll(path, 0o700)
		case tar.TypeReg:
			os.MkdirAll(filepath.Dir(path), 0o700)
			var f *os.File
			if f, err = os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, os.FileMode(h.Mode)&0o755|0o600); err == nil {
				_, err = io.Copy(f, tr)
				err = errors.Join(err, f.Close())
			}
		default:
			return fmt.Errorf("запись %s вида '%c' — в архиве сборки только файлы и папки", h.Name, h.Typeflag)
		}
		if err != nil {
			return err
		}
	}
}

// waitDelay — команда вышла или убита, а потомок держит её вывод.
const waitDelay = 5 * time.Second

// prune — чистка в конце исполнения плана: «кто называет — тот держит». Папка сборки части и папка версии программы удаляется, только когда
// её не называет ни план, ни часть этого Keeper (что работает и что будет поднято), ни запись о живом процессе: запись называет программы
// полным путём, и папку держит любой путь внутри неё. Не удаляется ничего, пока есть живой процесс, чьих программ не узнать: запись не
// прочиталась или не по договору этой сборки, держатель стартует, часть жива, а её сборки этот Keeper не знает. Пути сверяются настоящие:
// папка флота может быть названа через ссылку. Папку, которую ОС не даёт удалить, чистка пробует в следующий раз. Итог — строка со счётом.
func (k *Keeper) prune(p plan) {
	k.sweep()
	rs, err := readProcs(k.home)
	if err == nil && rs.starting != "" {
		err = fmt.Errorf("%s: держатель стартует: замок взят, записи о процессе ещё нет", rs.starting)
	}
	for _, r := range append(rs.dead, rs.live...) {
		if r.Proto != wire.WireHoldProto {
			err = fmt.Errorf("%s: запись о процессе — не по договору держателя этой сборки", r.Id)
		}
	}
	var names, dirs, owned []string // что держит папки; сами папки; части, которые этот Keeper ведёт или снял: чужие папки он не трогает
	keep := func(part string, t target) {
		names = append(names, k.buildDir(part, t.build))
		for _, n := range t.needs {
			names = append(names, k.programFile(n))
		}
	}
	k.locked(func() {
		for _, r := range rs.live {
			if x := k.parts[r.Id]; r.Owner == "keeper" && (x == nil || x.h == nil || x.build == 0) {
				err = fmt.Errorf("%s жив, а его сборки Keeper не знает: держателя он не ведёт или запись части потеряна", title(r.Id))
			}
			for _, g := range r.Programs {
				names = append(names, g.Path)
			}
		}
		for name := range k.parts {
			keep(name, k.parts[name].runs())
			keep(name, k.parts[name].aim)
		}
		owned = append(k.names(), slices.Collect(maps.Keys(k.shed))...)
	})
	if err != nil {
		k.note("cleanup_held", "why", err.Error()+" — папки сборок и программ не удаляются")
		return
	}
	for _, name := range p.led() {
		t, _ := p.target(name)
		keep(name, t)
	}
	for _, g := range p.Programs {
		names = append(names, k.programFile(need{Name: g.Name, Version: g.Version}))
	}
	for i, n := range names {
		names[i] = real(n)
	}
	// папка сборки — номер с меткой: данные части не она
	for _, name := range owned {
		marks, _ := filepath.Glob(filepath.Join(k.partDir(name), "*", stamp))
		for _, m := range marks {
			if _, err := strconv.Atoi(filepath.Base(filepath.Dir(m))); err == nil {
				dirs = append(dirs, filepath.Dir(m))
			}
		}
	}
	builds := len(dirs)
	versions, _ := filepath.Glob(filepath.Join(k.home, "programs", "*", "*"))
	removed, kept := 0, 0
	for _, dir := range append(dirs, versions...) {
		at := real(dir)
		if slices.ContainsFunc(names, func(name string) bool { rel, err := filepath.Rel(at, name); return err == nil && filepath.IsLocal(rel) }) {
			kept++
		} else if err := os.RemoveAll(dir); err != nil {
			k.note("cleanup", "dir", dir, "why", "занята: "+err.Error())
		} else {
			removed++
		}
	}
	k.note("cleanup", "builds", builds, "programs", len(versions), "removed", removed, "held", kept)
}

// real — настоящий путь: полный, без символьных ссылок и коротких имён. Файла уже нет — путь как записан.
func real(path string) string {
	if abs, err := filepath.Abs(path); err == nil {
		path = abs
	}
	if r, err := filepath.EvalSymlinks(path); err == nil {
		return r
	}
	return filepath.Clean(path)
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }
