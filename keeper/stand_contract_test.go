package main

// Стенд по договору: что стенд отдаёт Keeper, сверено с формами договора (пакет wire).
import (
	"bytes"
	"encoding/json"
	"reflect"
	"testing"

	"switchboard/keeper/wire"
)

// strictPlan — план разобран структурой договора строго: поле, которого в договоре нет, — ошибка.
func strictPlan(b []byte) (wire.WirePlan, error) {
	var p wire.WirePlan
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return p, d.Decode(&p)
}

// План стенда — план договора: и план со сборкой Host, и план с частями и названной программой разбираются структурой договора строго
// и без потерь — обратно тот же разобранный JSON; ревизия названа. Поле мимо договора строгий разбор не пропускает.
func TestStandPlanIsContractPlan(t *testing.T) {
	f := newFleet(t)
	me := []byte("keeper")
	node := f.program("node", "24.23.0")
	plans := map[string]map[string]any{
		"план со сборкой Host":        f.hostPlan(3, "ok", nil),
		"план с частями и программой": f.partsPlan(7, f.keeperPart("k", 4, me), f.hostPart("h", 4, "ok", node), node),
	}
	for name, m := range plans {
		b, _ := json.Marshal(m)
		p, err := strictPlan(b)
		if err != nil {
			t.Fatalf("%s: план стенда не разобран структурой договора: %v", name, err)
		}
		back, _ := json.Marshal(p)
		var want, got map[string]any
		json.Unmarshal(b, &want)
		json.Unmarshal(back, &got)
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("%s: план стенда %s, структурой договора — %s", name, b, back)
		}
		if p.Rev == 0 || len(p.Parts) != 2 || len(p.Programs) == 0 {
			t.Fatalf("%s: ревизия %d, частей %d, программ %d", name, p.Rev, len(p.Parts), len(p.Programs))
		}
	}
	plans["план со сборкой Host"]["tag"] = "7"
	b, _ := json.Marshal(plans["план со сборкой Host"])
	if _, err := strictPlan(b); err == nil {
		t.Fatal("план с полем мимо договора разобран строго без ошибки")
	}
}
