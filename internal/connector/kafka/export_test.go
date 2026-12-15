package kafka

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/zxchlorka/kizuna/internal/connector"
)

func TestExtractExportCells(t *testing.T) {
	tests := []struct {
		name      string
		value     string
		fields    []string
		wantCells []string
		wantFound bool
	}{
		{name: "int64 above 2^53 keeps its digits", value: `{"user_id":2091885016401416192}`, fields: []string{"user_id"}, wantCells: []string{"2091885016401416192"}, wantFound: true},
		{name: "nested key", value: `{"user":{"id":"u-1"}}`, fields: []string{"user.id"}, wantCells: []string{"u-1"}, wantFound: true},
		{name: "array path collects every element into one cell", value: `{"items":[{"id":1},{"id":2},{"id":3}]}`, fields: []string{"items[].id"}, wantCells: []string{"[1,2,3]"}, wantFound: true},
		{name: "array path with one element is still an array", value: `{"items":[{"id":1}]}`, fields: []string{"items[].id"}, wantCells: []string{"[1]"}, wantFound: true},
		{name: "array path over an empty array finds nothing", value: `{"items":[]}`, fields: []string{"items[].id"}, wantCells: []string{""}, wantFound: false},
		{name: "array path keeps large ints exact", value: `{"items":[{"id":9007199254740993}]}`, fields: []string{"items[].id"}, wantCells: []string{"[9007199254740993]"}, wantFound: true},
		{name: "object is written as compact JSON", value: `{"meta": {"a": 1}}`, fields: []string{"meta"}, wantCells: []string{`{"a":1}`}, wantFound: true},
		{name: "null counts as found with an empty cell", value: `{"user_id":null,"x":1}`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: true},
		{name: "bool", value: `{"ok":true}`, fields: []string{"ok"}, wantCells: []string{"true"}, wantFound: true},
		{name: "one of two fields missing", value: `{"a":1}`, fields: []string{"user_id", "a"}, wantCells: []string{"", "1"}, wantFound: true},
		{name: "all fields missing", value: `{"a":1}`, fields: []string{"user_id", "b"}, wantCells: []string{"", ""}, wantFound: false},
		{name: "bracket key with a dot", value: `{"a.b":{"id":7}}`, fields: []string{`["a.b"].id`}, wantCells: []string{"7"}, wantFound: true},
		{name: "key segment does not walk into an array", value: `{"user":[{"id":1}]}`, fields: []string{"user.id"}, wantCells: []string{""}, wantFound: false},
		{name: "path is anchored at the root", value: `{"outer":{"user_id":5}}`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
		{name: "top-level array is reached through []", value: `[{"user_id":5}]`, fields: []string{"[].user_id"}, wantCells: []string{"[5]"}, wantFound: true},
		{name: "top-level array without [] finds nothing", value: `[1,2]`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
		{name: "broken JSON", value: `{bad json`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
		{name: "plain text", value: `plain text`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
		{name: "empty value", value: ``, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
		{name: "string is written raw, escaping is the CSV writer's job", value: `{"s":"a,b \"q\"\nline"}`, fields: []string{"s"}, wantCells: []string{"a,b \"q\"\nline"}, wantFound: true},
		{name: "trailing garbage after the document is rejected", value: `{"user_id":1} {"user_id":2}`, fields: []string{"user_id"}, wantCells: []string{""}, wantFound: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fields, err := parseExportFields(tt.fields)
			if err != nil {
				t.Fatalf("parseExportFields(%q): %v", tt.fields, err)
			}
			cells, found := extractExportCells([]byte(tt.value), fields)
			if found != tt.wantFound {
				t.Errorf("found = %v, want %v", found, tt.wantFound)
			}
			if !slices.Equal(cells, tt.wantCells) {
				t.Errorf("cells = %q, want %q", cells, tt.wantCells)
			}
		})
	}
}

func TestParseExportFields(t *testing.T) {
	tests := []struct {
		name       string
		fields     []string
		wantErr    bool
		wantFanOut []bool
	}{
		{name: "no fields", fields: nil, wantErr: true},
		{name: "blank field", fields: []string{""}, wantErr: true},
		{name: "separators only", fields: []string{" . "}, wantErr: true},
		{name: "plain and array paths", fields: []string{"user_id", "items[].id"}, wantFanOut: []bool{false, true}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fields, err := parseExportFields(tt.fields)
			if tt.wantErr {
				if !errors.Is(err, connector.ErrBadRequest) {
					t.Fatalf("err = %v, want ErrBadRequest", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			got := make([]bool, len(fields))
			for i, field := range fields {
				got[i] = field.fanOut
			}
			if !slices.Equal(got, tt.wantFanOut) {
				t.Errorf("fanOut = %v, want %v", got, tt.wantFanOut)
			}
		})
	}
}

func TestRangeWindows(t *testing.T) {
	fixed := func(start, end int64) func(int32) (int64, int64) {
		return func(int32) (int64, int64) { return start, end }
	}
	tests := []struct {
		name     string
		scoped   []int32
		bounds   func(int32) (int64, int64)
		floors   map[int32]int64
		ceilings map[int32]int64
		want     map[int32]partitionWindow
	}{
		{name: "no bounds reads the whole partition", scoped: []int32{0}, bounds: fixed(10, 50), want: map[int32]partitionWindow{0: {from: 10, upper: 50}}},
		{name: "floor", scoped: []int32{0}, bounds: fixed(10, 50), floors: map[int32]int64{0: 30}, want: map[int32]partitionWindow{0: {from: 30, upper: 50}}},
		{name: "ceiling", scoped: []int32{0}, bounds: fixed(10, 50), ceilings: map[int32]int64{0: 40}, want: map[int32]partitionWindow{0: {from: 10, upper: 40}}},
		{name: "floor and ceiling give a window between two points", scoped: []int32{0}, bounds: fixed(10, 50), floors: map[int32]int64{0: 20}, ceilings: map[int32]int64{0: 40}, want: map[int32]partitionWindow{0: {from: 20, upper: 40}}},
		{name: "floor past the end leaves nothing", scoped: []int32{0}, bounds: fixed(10, 50), floors: map[int32]int64{0: 60}, want: map[int32]partitionWindow{}},
		{name: "ceiling below the start leaves nothing", scoped: []int32{0}, bounds: fixed(10, 50), ceilings: map[int32]int64{0: 5}, want: map[int32]partitionWindow{}},
		{name: "floor below the start starts at the start", scoped: []int32{0}, bounds: fixed(10, 50), floors: map[int32]int64{0: 2}, want: map[int32]partitionWindow{0: {from: 10, upper: 50}}},
		{name: "ceiling past the end covers the partition", scoped: []int32{0}, bounds: fixed(10, 50), ceilings: map[int32]int64{0: 90}, want: map[int32]partitionWindow{0: {from: 10, upper: 50}}},
		{name: "ceiling before the floor leaves nothing", scoped: []int32{0}, bounds: fixed(10, 50), floors: map[int32]int64{0: 40}, ceilings: map[int32]int64{0: 20}, want: map[int32]partitionWindow{}},
		{name: "empty partition has no window", scoped: []int32{0}, bounds: fixed(7, 7), want: map[int32]partitionWindow{}},
		{name: "partition without a bound is read whole", scoped: []int32{0, 1}, bounds: fixed(10, 50), floors: map[int32]int64{0: 30}, want: map[int32]partitionWindow{0: {from: 30, upper: 50}, 1: {from: 10, upper: 50}}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := rangeWindows(tt.scoped, tt.bounds, tt.floors, tt.ceilings)
			if len(got) != len(tt.want) {
				t.Fatalf("windows = %v, want %v", got, tt.want)
			}
			for id, window := range tt.want {
				if got[id] != window {
					t.Errorf("partition %d = %+v, want %+v", id, got[id], window)
				}
			}
		})
	}
}

func TestParseBoundTo(t *testing.T) {
	tests := []struct {
		name    string
		filters []connector.FilterExpr
		want    time.Time
		set     bool
		wantErr bool
	}{
		{name: "absent", filters: nil},
		{name: "blank is absent", filters: []connector.FilterExpr{{Column: "to_timestamp", Op: "eq", Value: " "}}},
		{name: "rfc3339", filters: []connector.FilterExpr{{Column: "to_timestamp", Op: "eq", Value: "2026-01-02T03:04:05Z"}}, want: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), set: true},
		{name: "epoch millis", filters: []connector.FilterExpr{{Column: "to_timestamp", Op: "eq", Value: "1000"}}, want: time.UnixMilli(1000), set: true},
		{name: "from_timestamp is not to", filters: []connector.FilterExpr{{Column: "from_timestamp", Op: "eq", Value: "1000"}}},
		{name: "garbage", filters: []connector.FilterExpr{{Column: "to_timestamp", Op: "eq", Value: "soon"}}, wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := parseBound(tt.filters, "to")
			if (err != nil) != tt.wantErr {
				t.Fatalf("err = %v, wantErr %v", err, tt.wantErr)
			}
			if got.hasTime != tt.set || (tt.set && !got.at.Equal(tt.want)) {
				t.Errorf("got %+v, want at %v set %v", got, tt.want, tt.set)
			}
		})
	}
}
