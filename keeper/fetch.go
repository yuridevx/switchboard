package main

// Сборка Host на диске: host/<сборка>/ — архив по ссылке плана, скачанный потоком, сверенный sha256 и распакованный; есть package-lock.json — npm ci;
// build.sha256 — метка готовой сборки. Готовая сборка ставится с диска, без ссылки: ссылка из плана живёт час. host/data — данные Host.
// Программа на диске: programs/<имя>/<версия>/<имя>[.exe] — той же цепочкой; файл пишется один раз и не переписывается.
import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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

// installed — папка готовой сборки на диске.
func (k *Keeper) installed(build int) (string, error) {
	dir := filepath.Join(k.hostDir(), strconv.Itoa(build))
	if !fileExists(filepath.Join(dir, "build.sha256")) {
		return "", fmt.Errorf("download_failed: сборки %d нет на диске", build)
	}
	return dir, nil
}

// onDisk — всё, что цепочке нужно для запуска части, уже на диске: сборка и файл каждой её программы.
func (k *Keeper) onDisk(t target) bool {
	if _, err := k.installed(t.build); err != nil {
		return false
	}
	for _, n := range t.needs {
		if !fileExists(k.programFile(n)) {
			return false
		}
	}
	return true
}

// programFile — место файла программы этой версии в папке флота.
func (k *Keeper) programFile(n need) string {
	return filepath.Join(k.home, "programs", n.Name, n.Version, exe(n.Name))
}

// errNoLink — файла нет на диске и взять его неоткуда: в плане с диска нет ссылки или нет связи с флотом, чтобы её спросить.
var errNoLink = errors.New("файла нет на диске, и ссылку взять неоткуда")

// installHost — сборка плана готова на диске: что лежит с нужным отпечатком, не качается; иначе архив потоком на диск, сверка, распаковка,
// npm ci. План без sha256 архива не исполняется: метка на диске сверяется только с ним. Архив на диске не остаётся.
func (k *Keeper) installHost(build int, f planFile) (string, error) {
	if f.Sha256 == "" {
		return "", fmt.Errorf("download_failed: в плане нет sha256 архива Host %d", build)
	}
	dir := filepath.Join(k.hostDir(), strconv.Itoa(build))
	stamp := filepath.Join(dir, "build.sha256")
	if b, err := os.ReadFile(stamp); err == nil && strings.TrimSpace(string(b)) == f.Sha256 {
		return dir, nil
	}
	if !f.linked() {
		return "", errNoLink
	}
	os.RemoveAll(dir)
	os.MkdirAll(k.hostDir(), 0o700)
	archive := dir + ".tgz"
	defer os.Remove(archive)
	err := k.fetch(fmt.Sprintf("Host %d", build), f, archive)
	if err == nil {
		if err = unpack(archive, dir); err != nil {
			err = fmt.Errorf("download_failed: распаковка: %v", err)
		}
	}
	if err == nil && fileExists(filepath.Join(dir, "package-lock.json")) {
		err = k.setup(dir)
	}
	if err == nil {
		err = os.WriteFile(stamp, []byte(f.Sha256+"\n"), 0o600)
	}
	if err != nil {
		os.RemoveAll(dir)
		return "", err
	}
	k.note("installed", "build", build)
	return dir, nil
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

// programs — программы части на диске: путь файла каждой по имени. Какой нет — доставляется.
func (k *Keeper) programs(t target) (map[string]string, error) {
	paths := map[string]string{}
	for _, n := range t.needs {
		path, err := k.program(n, t.programs)
		if err != nil {
			return nil, err
		}
		paths[n.Name] = path
	}
	return paths, nil
}

// program — файл программы этой версии на диске. Лежит — не трогается: файл пишется один раз. Нет — та же цепочка, что у сборки: ссылка по
// отпечатку, архив потоком на диск, сверка, распаковка рядом и переименование в папку версии: не сошлось — папки версии нет.
func (k *Keeper) program(n need, from []wire.WirePlanProgram) (string, error) {
	what := "программа " + n.Name + " " + n.Version
	if !files.Name(n.Name) || !files.Name(n.Version) {
		return "", fmt.Errorf("download_failed: %s: имя и версия должны годиться в имя папки", what)
	}
	path := k.programFile(n)
	dir := filepath.Dir(path)
	if fileExists(path) {
		return path, nil
	}
	var f planFile
	for _, p := range from {
		if p.Name == n.Name && p.Version == n.Version {
			f = planFile{Sha256: p.Sha256, ask: true}
		}
	}
	if f.Sha256 == "" {
		return "", fmt.Errorf("download_failed: %s: на диске её нет, и план её не называет", what)
	}
	archive, next := dir+".tgz", dir+".new"
	os.RemoveAll(next)
	os.MkdirAll(filepath.Dir(dir), 0o700)
	defer os.Remove(archive)
	defer os.RemoveAll(next)
	err := k.fetch(what, f, archive)
	if err == nil {
		if err = unpack(archive, next); err != nil {
			err = fmt.Errorf("download_failed: распаковка: %s: %v", what, err)
		}
	}
	if err == nil && !fileExists(filepath.Join(next, exe(n.Name))) {
		err = fmt.Errorf("download_failed: %s: в архиве нет файла %s", what, exe(n.Name))
	}
	if err == nil {
		err = os.Rename(next, dir)
	}
	if err != nil {
		return "", err
	}
	k.note("program", "name", n.Name, "version", n.Version)
	return path, nil
}

// askLink — ссылка на файл каталога по отпечатку: её просят в момент скачивания, в плане с частями ссылок нет.
func (k *Keeper) askLink(what, sha string) (string, error) {
	if k.c.Base == "" || k.key == "" || k.isBarred() {
		return "", errNoLink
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
		return "", fmt.Errorf("download_failed: ссылка на %s: builds.link не ответил за %v", what, k.o.PlanWait)
	case err != nil: // связи с флотом нет: файл принесёт план флота, когда она будет
		return "", errNoLink
	case !r.OK:
		return "", fmt.Errorf("download_failed: ссылка на %s: builds.link: %s %s", what, r.Error, r.Why)
	case json.Unmarshal(r.Result, &res) != nil || res.URL == "":
		return "", fmt.Errorf("download_failed: ссылка на %s: в ответе builds.link нет ссылки", what)
	}
	return res.URL, nil
}

// fetch — файл по ссылке потоком в dst, sha256 считается на лету. Предел — на простой потока, а не на весь файл. Не скачался или отпечаток
// не сошёлся — файла на диске нет. В ошибке нет ссылки: её подпись — секрет.
func (k *Keeper) fetch(what string, f planFile, dst string) error {
	if f.URL == "" {
		var err error
		if f.URL, err = k.askLink(what, f.Sha256); err != nil {
			return err
		}
	}
	ctx, cancel := context.WithCancel(k.ctx)
	defer cancel()
	idle := time.AfterFunc(k.o.Download, cancel)
	defer idle.Stop()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.URL, nil)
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
	if got := hex.EncodeToString(sum.Sum(nil)); got != f.Sha256 {
		os.Remove(dst)
		return fmt.Errorf("download_failed: sha256 %s — в плане %s, у файла %s", what, f.Sha256, got)
	}
	return nil
}

// hostEnv — окружение Host сборки: с ним идут и запуск, и проверка. SB_BOOT — метка загрузки ОС: по ней Host сверяет записи о процессах
// своих сессий. SB_CLAUDE и SB_AGY — готовые пути программ части: Host путей не выводит.
func (k *Keeper) hostEnv(build int, progs map[string]string) []string {
	me, _ := os.Executable()
	env := append(os.Environ(), "SB_HOME="+k.home, "SB_FLEET="+k.fleet, "SB_MACHINE="+k.machine, "SB_BASE="+k.c.Base,
		"SB_BUILD="+strconv.Itoa(build), "SB_DATA="+k.hostData(), "SB_HOLDER="+me, "SB_BOOT="+hold.Boot())
	for _, p := range [][2]string{{wire.WireProgramNameClaude, "SB_CLAUDE"}, {wire.WireProgramNameAgy, "SB_AGY"}} {
		if path := progs[p[0]]; path != "" {
			env = append(env, p[1]+"="+path)
		}
	}
	if k.o.Group != "" { // группа ОС Keeper: в ней держатель ведёт группы удерживаемых программ
		env = append(env, "SB_CGROUP="+k.o.Group)
	}
	return env
}

// checkHost — проверка сборки до остановки прежней: node <сборка>/src/main.ts --check с окружением запуска. Годна — код 0 и строка JSON
// {"ok":true}; не годна — {"ok":false,"why"}; не ответила за предел — отказ.
func (k *Keeper) checkHost(build int, dir string, progs map[string]string) error {
	os.MkdirAll(k.hostData(), 0o700)
	ctx, cancel := context.WithTimeout(k.ctx, k.o.Check)
	defer cancel()
	c := exec.CommandContext(ctx, k.node(progs), filepath.Join(dir, "src", "main.ts"), "--check")
	c.Env, c.Dir, c.WaitDelay = k.hostEnv(build, progs), k.hostData(), waitDelay
	hold.Detached(c) // своя группа, без окна: у службы консоли нет
	out, err := c.Output()
	if k.ctx.Err() != nil {
		return k.ctx.Err()
	}
	if ctx.Err() == context.DeadlineExceeded {
		return fmt.Errorf("check_failed: проверка Host %d не ответила за %v", build, k.o.Check)
	}
	var r struct {
		Ok  bool   `json:"ok"`
		Why string `json:"why"`
	}
	text := strings.TrimSpace(string(out))
	if json.Unmarshal([]byte(text), &r) != nil || err != nil || !r.Ok {
		if r.Why == "" {
			r.Why = fmt.Sprintf("ответ «%s» (%v)", lastBytes(text, 2000), err)
		}
		return fmt.Errorf("check_failed: Host %d не прошёл проверку: %s", build, r.Why)
	}
	return nil
}

// lastBytes — конец строки не длиннее max байт.
func lastBytes(s string, max int) string {
	if len(s) > max {
		return s[len(s)-max:]
	}
	return s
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
		path := filepath.Join(dir, h.Name)
		if rel, err := filepath.Rel(dir, path); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fmt.Errorf("путь вне папки: %s", h.Name)
		}
		switch h.Typeflag {
		case tar.TypeDir:
			err = os.MkdirAll(path, 0o700)
		case tar.TypeReg:
			os.MkdirAll(filepath.Dir(path), 0o700)
			var f *os.File
			if f, err = os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, os.FileMode(h.Mode)&0o755|0o600); err == nil {
				_, err = io.Copy(f, tr)
				f.Close()
			}
		default:
			return fmt.Errorf("запись %s вида '%c' — в архиве сборки только файлы и папки", h.Name, h.Typeflag)
		}
		if err != nil {
			return err
		}
	}
}

// setup — npm ci в папке сборки в своём дереве процессов: по пределу снято всё дерево, иначе потомки держат папку. Остановка keeper начатый
// npm ci доводит в пределах предела: следующему keeper не качать архив, ссылка на который могла истечь.
func (k *Keeper) setup(dir string) error {
	ctx, cancel := context.WithTimeout(context.Background(), k.o.Stop)
	defer cancel()
	c := append(k.npm(), "ci")
	x := exec.Command(c[0], c[1:]...)
	var out bytes.Buffer
	x.Dir, x.WaitDelay, x.Stdout, x.Stderr = dir, waitDelay, &out, &out
	t := hold.NewTree(x, false)
	err := x.Start()
	if err == nil {
		t.Adopt(x.Process)
		stop := context.AfterFunc(ctx, t.Kill) // снятие — только после adopt: дерево уже известно
		err = x.Wait()
		stop()
	}
	t.Reap()
	if ctx.Err() == context.DeadlineExceeded {
		return fmt.Errorf("setup_failed: npm ci не завершился за %v", k.o.Stop)
	}
	if err != nil {
		return fmt.Errorf("setup_failed: npm ci: %v: %s", err, lastBytes(strings.TrimSpace(out.String()), 2000))
	}
	return nil
}

// waitDelay — команда вышла или убита, а потомок держит её вывод.
const waitDelay = 5 * time.Second

// node — Node части: программа плана с частями; план её не называет — Node из keeper.json; не записан — из PATH.
func (k *Keeper) node(progs map[string]string) string {
	if path := progs[wire.WireProgramNameNode]; path != "" {
		return path
	}
	if k.c.Node != "" {
		return k.c.Node
	}
	return "node"
}

// npm — npm-cli.js рядом с Node из keeper.json под тем же Node (у Windows — рядом, у Linux — в ../lib/node_modules); не найден — npm из PATH.
func (k *Keeper) npm() []string {
	if node := k.c.Node; node != "" {
		for _, cli := range []string{filepath.Join(filepath.Dir(node), "node_modules", "npm", "bin", "npm-cli.js"),
			filepath.Join(filepath.Dir(node), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")} {
			if fileExists(cli) {
				return []string{node, cli}
			}
		}
	}
	return []string{"npm"}
}

// prune — чистка в конце исполнения плана: «кто называет — тот держит». Папка сборки (host/<сборка>) и папка версии программы
// (programs/<имя>/<версия>) удаляется, только когда её не называет ни план, ни часть этого Keeper, ни запись о живом процессе: запись
// называет программы полным путём, и папку держит любой путь внутри неё. Жив ли держатель записи, говорит её замок (уборка procs): к
// держателю Keeper не подключается. Пока жива запись, по которой программ процесса не узнать, — не удаляется ничего. Папку, которую ОС
// не даёт удалить, чистка пробует в следующий раз.
func (k *Keeper) prune(p plan) {
	k.sweep()
	var paths []string // файлы, которые называют записи о живых процессах
	names, _ := filepath.Glob(filepath.Join(k.home, "procs", "*.json"))
	for _, name := range names {
		var r wire.WireProcRecord
		b, err := os.ReadFile(name)
		if err != nil {
			continue // запись убрал её держатель
		}
		if why := unnamed(b, &r); why != "" {
			k.note("cleanup_held", "id", r.Id, "holder", r.Holder, "why", why+" — папки сборок и программ не удаляются")
			return
		}
		for _, g := range r.Programs {
			paths = append(paths, g.Path)
		}
	}
	keep := map[string]bool{}
	named := func(t target) {
		keep[filepath.Join(k.hostDir(), strconv.Itoa(t.build))] = true
		for _, n := range t.needs {
			keep[filepath.Dir(k.programFile(n))] = true
		}
	}
	if t, ok := p.hostTarget(); ok {
		named(t)
	}
	k.mu.Lock()
	x := k.host
	k.mu.Unlock()
	named(target{build: x.build, needs: x.needs}) // что работает или будет поднято после падения
	named(x.aim)
	var dirs []string
	es, _ := os.ReadDir(k.hostDir())
	for _, d := range es {
		if d.Name() != "data" && d.IsDir() {
			dirs = append(dirs, filepath.Join(k.hostDir(), d.Name()))
		}
	}
	versions, _ := filepath.Glob(filepath.Join(k.home, "programs", "*", "*"))
	for _, dir := range append(dirs, versions...) {
		if keep[dir] || slices.ContainsFunc(paths, func(path string) bool { return inside(dir, path) }) {
			continue
		}
		if err := os.RemoveAll(dir); err != nil {
			k.note("cleanup", "dir", dir, "why", "занята: "+err.Error())
		}
	}
}

// unnamed — почему по записи о процессе не узнать его программ; пусто — запись называет их все. Запись другого протокола и запись без
// поля programs писал держатель, который программ не называл. Процесс сессии (хозяин — Host) живёт программой модели: запись, которая
// называет одного держателя, писана по запуску Host, который программу сессии держателю ещё не называл.
func unnamed(b []byte, r *wire.WireProcRecord) string {
	if json.Unmarshal(b, r) != nil || r.Proto != wire.WireHoldProto {
		return "запись о процессе — не по договору держателя этой сборки"
	}
	if r.Programs == nil {
		return "запись о живом процессе не называет программ"
	}
	if r.Owner == "host" && !slices.ContainsFunc(r.Programs, func(g wire.WireProcRecordProgramsItem) bool { return g.Name != wire.WireProgramNameHolder }) {
		return "запись о живом процессе сессии не называет программу сессии"
	}
	return ""
}

// inside — путь лежит внутри папки.
func inside(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }
