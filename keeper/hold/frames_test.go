package hold

import (
	"encoding/hex"
	"encoding/json"
	"os"
	"testing"

	"switchboard/keeper/wire"
)

// Эталонные байты договора: каждый кадр, собранный кодом держателя из тех же данных, — байт в байт эталон; разобранный — те же данные.
func TestFramesGolden(t *testing.T) {
	b, err := os.ReadFile("../../protocol/golden/wire.json")
	if err != nil {
		t.Fatal(err)
	}
	var golden struct {
		Frames []struct {
			Name, Kind, Text, Hex string
			Seq                   int64
			JSON                  json.RawMessage `json:"json"`
		}
	}
	if err := json.Unmarshal(b, &golden); err != nil || len(golden.Frames) == 0 {
		t.Fatalf("эталоны не прочитаны: %v", err)
	}
	for _, f := range golden.Frames {
		var got []byte
		switch f.Kind {
		case "key":
			var v wire.WireHoldKey
			json.Unmarshal(f.JSON, &v)
			data, _ := json.Marshal(v)
			got = AppendFrame(nil, wire.WireHoldFrameKey, -1, data)
		case "greet":
			var v wire.WireHoldGreet
			json.Unmarshal(f.JSON, &v)
			data, _ := json.Marshal(v)
			got = AppendFrame(nil, wire.WireHoldFrameGreet, -1, data)
		case "exit":
			var v wire.WireHoldExit
			json.Unmarshal(f.JSON, &v)
			data, _ := json.Marshal(v)
			got = AppendFrame(nil, wire.WireHoldFrameExit, -1, data)
		case "output":
			got = AppendFrame(nil, wire.WireHoldFrameOutput, f.Seq, []byte(f.Text))
		case "input":
			got = AppendFrame(nil, wire.WireHoldFrameInput, f.Seq, []byte(f.Text))
		case "ack":
			got = AppendFrame(nil, wire.WireHoldFrameAck, f.Seq, nil)
		case "close":
			got = AppendFrame(nil, wire.WireHoldFrameClose, -1, nil)
		case "kill":
			got = AppendFrame(nil, wire.WireHoldFrameKill, -1, nil)
		case "refuse":
			got = AppendFrame(nil, wire.WireHoldFrameRefuse, -1, []byte(f.Text))
		default:
			t.Fatalf("кадр %s: вид %q коду держателя не знаком", f.Name, f.Kind)
		}
		if hex.EncodeToString(got) != f.Hex {
			t.Errorf("кадр %s: собран %x, эталон %s", f.Name, got, f.Hex)
		}
		if f.Kind == "output" || f.Kind == "input" || f.Kind == "ack" {
			raw, _ := hex.DecodeString(f.Hex)
			seq, text, ok := Unit(raw[5:])
			if !ok || seq != f.Seq || string(text) != f.Text {
				t.Errorf("кадр %s: разобран как %d %q", f.Name, seq, text)
			}
		}
	}
}

// Флаг --program делится по первым двум запятым: в пути запятые бывают.
func TestProgramFlag(t *testing.T) {
	s, ok := parse([]string{"--id", "host", "--owner", "keeper", "--program", "node,24.23.0,/opt/a,b/node", "--program", "claude,2.3,/x", "--", "cmd"})
	if !ok || len(s.programs) != 2 || s.programs[0].Path != "/opt/a,b/node" || s.programs[0].Version != "24.23.0" || s.programs[1].Name != "claude" {
		t.Fatalf("программы: %+v, принято: %v", s.programs, ok)
	}
	if _, ok := parse([]string{"--id", "host", "--owner", "keeper", "--program", "node,24", "--", "cmd"}); ok {
		t.Fatal("--program без пути принят")
	}
	if _, ok := parse([]string{"--id", "host", "--owner", "keeper", "--tag", "1", "--", "cmd"}); ok {
		t.Fatal("--tag принят: флага больше нет")
	}
}
