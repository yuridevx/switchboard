// Package journal — журнал машины: одна форма строки для Keeper и держателей.
//
//	journal/keeper-<дата UTC>.jsonl в папке флота — строка JSON на запись в форме LogLine протокола: t (мс), level (info | warn | error),
//	part "keeper", module (keeper | holder), msg и поля записи; Keeper и держатели пишут в один файл, Host читает его запросом machine.journal.
package journal

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type Journal struct {
	dir, fleet, machine string
	mu                  sync.Mutex
	Tap                 func([]byte) // записанные строки — ещё и сюда, в порядке записи; ставит только стенд
}

// New — журнал папки флота home.
func New(home, fleet, machine string) *Journal {
	return &Journal{dir: filepath.Join(home, "journal"), fleet: fleet, machine: machine}
}

// Add — строка журнала; kv — пары имя, значение.
func (j *Journal) Add(module, level, msg string, kv ...any) {
	j.Write(j.Record(module, level, msg, kv...))
}

// Record — строка журнала с переводом строки, ещё не записанная.
func (j *Journal) Record(module, level, msg string, kv ...any) []byte {
	r := map[string]any{"t": time.Now().UnixMilli(), "level": level, "part": "keeper", "module": module, "msg": msg}
	if j.fleet != "" {
		r["fleet"] = j.fleet
	}
	if j.machine != "" {
		r["machine"] = j.machine
	}
	for i := 0; i+1 < len(kv); i += 2 {
		r[kv[i].(string)] = kv[i+1]
	}
	var b bytes.Buffer
	e := json.NewEncoder(&b) // перевод строки дописывает Encode
	e.SetEscapeHTML(false)   // журнал читают люди
	e.Encode(r)
	return b.Bytes()
}

// Write — готовые строки одной записью в файл дня.
func (j *Journal) Write(b []byte) {
	if len(b) == 0 {
		return
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	os.MkdirAll(j.dir, 0o700)
	f, err := os.OpenFile(filepath.Join(j.dir, "keeper-"+time.Now().UTC().Format("2006-01-02")+".jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	f.Write(b)
	f.Close()
	if j.Tap != nil {
		j.Tap(b)
	}
}
