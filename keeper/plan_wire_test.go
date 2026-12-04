package main

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// План Keeper — форма договора: каждый образец Plan из эталонов договора разбирается типом плана Keeper и пишется обратно без потери
// полей. Поле, добавленное в договор, доходит до Keeper порождённым типом, а не рукописной копией.
func TestPlanIsWirePlan(t *testing.T) {
	b, err := os.ReadFile("../protocol/golden/wire.json")
	if err != nil {
		t.Fatal(err)
	}
	var golden struct {
		Structs struct{ Plan []json.RawMessage } `json:"structs"`
	}
	if err := json.Unmarshal(b, &golden); err != nil || len(golden.Structs.Plan) == 0 {
		t.Fatalf("в эталонах договора нет образцов Plan: %v", err)
	}
	for _, sample := range golden.Structs.Plan {
		var p plan
		if err := json.Unmarshal(sample, &p); err != nil {
			t.Fatalf("%s: %v", sample, err)
		}
		back, _ := json.Marshal(p)
		var want, got any
		json.Unmarshal(sample, &want)
		json.Unmarshal(back, &got)
		if !reflect.DeepEqual(want, got) {
			t.Errorf("было %s, стало %s", sample, back)
		}
	}
}
