package postgres

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestDatesAsText(t *testing.T) {
	t.Parallel()

	m := pgtype.NewMap()
	registerDatesAsText(m)

	tests := []struct {
		name string
		oid  uint32
		text string
		want string
	}{
		{"date", pgtype.DateOID, "2026-12-26", `"2026-12-26"`},
		{"timestamp", pgtype.TimestampOID, "2026-12-26 00:00:00", `"2026-12-26 00:00:00"`},
		{"timestamp with a fraction", pgtype.TimestampOID, "2026-12-26 10:11:12.5", `"2026-12-26 10:11:12.5"`},
		{"timestamptz keeps its zone", pgtype.TimestamptzOID, "2026-12-25 19:00:00+00", `"2026-12-25T19:00:00Z"`},
		{"date array", pgtype.DateArrayOID, "{2026-12-26,NULL}", `["2026-12-26",null]`},
		{"timestamp array", pgtype.TimestampArrayOID, `{"2026-12-26 01:00:00"}`, `["2026-12-26 01:00:00"]`},
		{"time", pgtype.TimeOID, "10:11:12", `"10:11:12"`},
		{"time with a fraction", pgtype.TimeOID, "00:00:00.05", `"00:00:00.05"`},
		{"end of the day", pgtype.TimeOID, "24:00:00", `"24:00:00"`},
		{"time array", pgtype.TimeArrayOID, "{10:00:00}", `["10:00:00"]`},
		{"interval", pgtype.IntervalOID, "1 year 2 mons 3 days 04:05:06.7", `"1 year 2 mons 3 days 04:05:06.7"`},
		{"zero interval", pgtype.IntervalOID, "00:00:00", `"00:00:00"`},
		{"one day", pgtype.IntervalOID, "1 day", `"1 day"`},
		{"more hours than a day", pgtype.IntervalOID, "100:00:00", `"100:00:00"`},
		{"sign after a negative part", pgtype.IntervalOID, "-1 days +02:03:00", `"-1 days +02:03:00"`},
		{"negative clock", pgtype.IntervalOID, "1 day -00:01:00", `"1 day -00:01:00"`},
		{"infinity", pgtype.DateOID, "infinity", `"infinity"`},
		{"negative infinity", pgtype.TimestamptzOID, "-infinity", `"-infinity"`},
		{"before our era", pgtype.DateOID, "0044-03-15 BC", `"0044-03-15 BC"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			typ, ok := m.TypeForOID(tt.oid)
			if !ok {
				t.Fatalf("no type for oid %d", tt.oid)
			}
			value, err := typ.Codec.DecodeValue(m, tt.oid, pgtype.TextFormatCode, []byte(tt.text))
			if err != nil {
				t.Fatal(err)
			}
			got, err := json.Marshal(value)
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != tt.want {
				t.Errorf("got %s, want %s", got, tt.want)
			}
		})
	}

	// pgx reads such a year in the binary format only, the one queries use.
	for oid, want := range map[uint32]string{
		pgtype.DateOID:        "12026-01-02",
		pgtype.TimestampOID:   "12026-01-02 00:00:00",
		pgtype.TimestamptzOID: "12026-01-02 00:00:00+00",
	} {
		data, err := m.Encode(oid, pgtype.BinaryFormatCode, time.Date(12026, 1, 2, 0, 0, 0, 0, time.UTC), nil)
		if err != nil {
			t.Fatal(err)
		}
		typ, _ := m.TypeForOID(oid)
		if got, err := typ.Codec.DecodeValue(m, oid, pgtype.BinaryFormatCode, data); got != want || err != nil {
			t.Errorf("oid %d: got %v, %v, want %s", oid, got, err, want)
		}
	}

	typ, _ := m.TypeForOID(pgtype.DateOID)
	if value, err := typ.Codec.DecodeValue(m, pgtype.DateOID, pgtype.TextFormatCode, nil); value != nil || err != nil {
		t.Errorf("NULL = %v, %v", value, err)
	}
}

func TestCoerceIntervalIsNotAnInteger(t *testing.T) {
	t.Parallel()

	for udt, value := range map[string]string{"interval": "-1 days +02:03:00", "int4range": "[1,5)"} {
		got, err := coerceValue(value, columnDef{Name: "c", UDTName: udt, DataType: udt})
		if err != nil || got != value {
			t.Errorf("%s: got %v, %v, want %q", udt, got, err, value)
		}
	}
	if _, err := coerceValue("1 day", columnDef{Name: "c", UDTName: "int4"}); err == nil {
		t.Error("int4 took a word")
	}
}
