package main

import (
	"strings"
	"testing"
)

// Группы процессов ОС не отданы: отказ до приёма приглашения называет папку группы и чем её открыть.
func TestGroupProbeRefusesWithoutRights(t *testing.T) {
	if err := groupProbe(t.TempDir()); err == nil || !strings.Contains(err.Error(), "не отданы") || !strings.Contains(err.Error(), "writable-cgroups") {
		t.Fatalf("папка без групп ОС: %v", err)
	}
}
