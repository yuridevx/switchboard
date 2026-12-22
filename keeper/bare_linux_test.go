package main

import (
	"strings"
	"sync"
	"testing"
)

// Группы процессов ОС не отданы: отказ до приёма приглашения называет папку группы и чем её открыть.
func TestGroupProbeRefusesWithoutRights(t *testing.T) {
	if err := groupProbe(t.TempDir()); err == nil || !strings.Contains(err.Error(), "не отданы") || !strings.Contains(err.Error(), "writable-cgroups") {
		t.Fatalf("папка без групп ОС: %v", err)
	}
}

// Две установки разом под одной группой: проба каждой — в своей папке. Одна на двоих — первая, кончив, убирает её под рождающейся программой второй,
// и годная машина получает отказ (коробка w659, 22 дек. 2026: два места из сорока).
func TestGroupProbesDoNotShareGroup(t *testing.T) {
	t.Setenv("KEEPER_TEST_CHILD", "1")
	group, fails := subGroup(t, "probes"), make(chan error, 2*200)
	var all sync.WaitGroup
	for range 2 {
		all.Go(func() {
			for range 200 {
				if err := groupProbe(group); err != nil {
					fails <- err
				}
			}
		})
	}
	all.Wait()
	close(fails)
	if n := len(fails); n > 0 {
		t.Fatalf("отказов %d из %d, первый: %v", n, 2*200, <-fails)
	}
}
