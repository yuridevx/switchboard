package hold

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"switchboard/keeper/files"
	"switchboard/keeper/wire"
)

// чьё: тикет pmx6r0757-w1145 — прежний держатель, уходя, стирал запись нового: 8–10 тысяч потерь из 20 тысяч лоб в лоб. Прежний убирает
// запись, новый того же id в этот миг пишет свою — под замком запуска, как держатель: запись нового остаётся всегда, файла замка — нет.
func TestLeavingHolderKeepsTheRecordOfTheNextOne(t *testing.T) {
	dir, n := t.TempDir(), 500
	for i := range n {
		old := wire.WireProcRecord{Id: "s-1", Owner: "host", Proto: wire.WireHoldProto, Holder: 1, Start: int64(i)}
		now := old
		now.Holder, now.Start = 2, int64(i)+1
		file := filepath.Join(dir, wire.WireProcFileRecord(old))
		a, _ := json.Marshal(old)
		b, _ := json.Marshal(now)
		if err := files.Write(file, a); err != nil {
			t.Fatalf("круг %d: запись прежнего не легла: %v", i, err)
		}
		done := make(chan struct{})
		go func() { removeRecord(dir, old); close(done) }()
		free, err := runLock(dir, now, RunWait)
		if err != nil {
			t.Fatalf("круг %d: новый держатель замка не взял: %v", i, err)
		}
		if err := files.Write(file, b); err != nil {
			t.Fatalf("круг %d: новый держатель о себе не записал: %v", i, err)
		}
		free()
		<-done
		if got, err := os.ReadFile(file); err != nil || string(got) != string(b) {
			t.Fatalf("круг %d: запись нового держателя стёрта прежним: %v %s", i, err, got)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "s-1.run")); !os.IsNotExist(err) {
		t.Fatalf("файл замка запуска остался: %v", err)
	}
}
