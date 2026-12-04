package main

// Сборка Host на диске: host/<сборка>/ — архив по ссылке плана, скачанный потоком, сверенный sha256 и распакованный; есть package-lock.json — npm ci;
// build.sha256 — метка готовой сборки. Готовая сборка ставится с диска, без ссылки: ссылка из плана живёт час. host/data — данные Host.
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
	"strconv"
	"strings"
	"time"

	"switchboard/keeper/hold"
)

// installed — папка готовой сборки на диске.
func (k *Keeper) installed(build int) (string, error) {
	dir := filepath.Join(k.hostDir(), strconv.Itoa(build))
	if !fileExists(filepath.Join(dir, "build.sha256")) {
		return "", fmt.Errorf("download_failed: сборки %d нет на диске", build)
	}
	return dir, nil
}

// errNoLink — сборки нет на диске, а в плане нет ссылки: план с диска.
var errNoLink = errors.New("сборки нет на диске и нет ссылки")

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
	if f.URL == "" {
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

// fetch — файл по ссылке потоком в dst, sha256 считается на лету. Предел — на простой потока, а не на весь файл. Не скачался или отпечаток
// не сошёлся — файла на диске нет. В ошибке нет ссылки: её подпись — секрет.
func (k *Keeper) fetch(what string, f planFile, dst string) error {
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
// своих сессий.
func (k *Keeper) hostEnv(build int) []string {
	me, _ := os.Executable()
	env := append(os.Environ(), "SB_HOME="+k.home, "SB_FLEET="+k.fleet, "SB_MACHINE="+k.machine, "SB_BASE="+k.c.Base,
		"SB_BUILD="+strconv.Itoa(build), "SB_DATA="+k.hostData(), "SB_HOLDER="+me, "SB_BOOT="+hold.Boot())
	if k.o.Group != "" { // группа ОС Keeper: в ней держатель ведёт группы удерживаемых программ
		env = append(env, "SB_CGROUP="+k.o.Group)
	}
	return env
}

// checkHost — проверка сборки до остановки прежней: node <сборка>/src/main.ts --check с окружением запуска. Годна — код 0 и строка JSON
// {"ok":true}; не годна — {"ok":false,"why"}; не ответила за предел — отказ.
func (k *Keeper) checkHost(build int, dir string) error {
	os.MkdirAll(k.hostData(), 0o700)
	ctx, cancel := context.WithTimeout(k.ctx, k.o.Check)
	defer cancel()
	c := exec.CommandContext(ctx, k.node(), filepath.Join(dir, "src", "main.ts"), "--check")
	c.Env, c.Dir, c.WaitDelay = k.hostEnv(build), k.hostData(), waitDelay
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

// node — Node из keeper.json; не записан — из PATH.
func (k *Keeper) node() string {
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

// prune — папки сборок Host, кроме keep и data; занятую ОС не даёт удалить — остаётся до следующей смены.
func (k *Keeper) prune(keep ...string) {
	es, _ := os.ReadDir(k.hostDir())
	for _, d := range es {
		name := d.Name()
		if name == "data" || name == keep[0] || len(keep) > 1 && name == keep[1] {
			continue
		}
		if err := os.RemoveAll(filepath.Join(k.hostDir(), name)); err != nil {
			k.note("cleanup", "build", name, "why", "занята: "+err.Error())
		}
	}
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }
