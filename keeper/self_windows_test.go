package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// чьё: факт — home-desktop, 28 дек.: Keeper вышел ради нового файла, а Windows не пустила службу обратно: её учётная запись была заперта после
// неверных паролей. Повтора у Windows нет. Запись заперта — файл прежний, Keeper работает и называет причину; отперта — план берётся как обычно.
func TestSelfUpdateWaitsForLockedAccount(t *testing.T) {
	if os.Getenv("CI") == "" {
		t.Skip("меняет правила входа компьютера — только на раннере")
	}
	const user = "sb-locked"
	net := func(args ...string) {
		if out, err := exec.Command("net", args...).CombinedOutput(); err != nil {
			t.Fatalf("net %v: %v %s", args, err, out)
		}
	}
	net("accounts", "/lockoutthreshold:3")
	net("user", user, ("aA1!" + random(9))[:14], "/add")
	t.Cleanup(func() { exec.Command("net", "user", user, "/delete").Run() })
	for range 3 {
		checkPassword(user, "не тот")
	}

	s := newStand(t)
	target := filepath.Join(t.TempDir(), binName("keeper"))
	os.WriteFile(target, []byte("прежний файл"), 0o755)
	next, _ := os.ReadFile(self())
	p := s.f.hostPlan(2, "ok", nil)
	s.f.withKeeper(p, next)
	s.f.setPlan(p)
	t.Setenv("KEEPER_TEST_VERSION", "2")
	tn := fast
	tn.self = func() (string, error) { return target, nil }
	t.Setenv("USERNAME", user) // Keeper — служба под этой записью
	k := s.startWith(tn)
	s.until("Keeper решил о подмене", func() bool { return s.f.ledgerHas("keeper.failed", "заперта") || s.n("self_update") > 0 })
	if b, _ := os.ReadFile(target); string(b) != "прежний файл" || s.n("self_update") != 0 {
		t.Fatal("файл подменён при запертой записи: " + journalText(s.home))
	}
	net("user", user, "/active:yes") // отпирает запись
	k.Stop()
	waitChan(t, "Keeper вышел после подмены", s.startWith(tn).Done())
	if shaFile(target) != sha(next) {
		t.Fatal("запись отперта, а файл прежний")
	}
}
