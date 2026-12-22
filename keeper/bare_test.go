package main

// Установка без службы ОС: те же файлы и тот же порядок, а служба ОС не тронута.
import (
	"path/filepath"
	"strings"
	"testing"
)

// Машина ставится без службы: пропуск, адрес и файл keeper на месте, менеджер служб не спрошен; повтор поверх стоящей — отказ словом,
// приглашение цело.
func TestInstallBare(t *testing.T) {
	t.Setenv("KEEPER_TEST_CHILD", "1") // проба прав зовёт этот же файл командой version
	s := newInstallStand(t)
	bare := []string{"--base", s.f.srv.URL, "--bare"}
	if err := s.install("", testInvite+"\n", bare...); err != nil {
		t.Fatal(err)
	}
	if passOf(s.home) != testKey || !isFile(filepath.Join(s.home, "keeper.json")) || !isFile(filepath.Join(s.home, binName("keeper"))) {
		t.Fatalf("файлы машины не на месте: пропуск %q", passOf(s.home))
	}
	if len(s.svc.calls) != 0 || s.redeems != 1 {
		t.Fatalf("служба ОС тронута: %v, приёмов приглашения %d", s.svc.calls, s.redeems)
	}
	if err := s.install("", testInvite+"\n", bare...); err == nil || !strings.Contains(err.Error(), "машина уже стоит") || s.redeems != 1 {
		t.Fatalf("повтор поверх стоящей: %v, приёмов приглашения %d", err, s.redeems)
	}
}
