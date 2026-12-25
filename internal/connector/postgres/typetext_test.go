package postgres

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestTypesAsText(t *testing.T) {
	t.Parallel()

	m := pgtype.NewMap()
	registerTypesAsText(m)

	for _, name := range textTypes {
		typ, ok := m.TypeForName(name)
		if !ok {
			t.Errorf("pgx knows no type %q", name)
			continue
		}
		if m.FormatCodeForOID(typ.OID) != pgtype.TextFormatCode {
			t.Errorf("%s is not requested as text", name)
		}
		if array, ok := m.TypeForName("_" + name); ok && m.FormatCodeForOID(array.OID) != pgtype.TextFormatCode {
			t.Errorf("%s[] is not requested as text", name)
		}
	}

	tests := []struct {
		name string
		oid  uint32
		text string
		want string
	}{
		{"interval", pgtype.IntervalOID, "-1 days +02:03:00", `"-1 days +02:03:00"`},
		{"range", pgtype.Int4rangeOID, "[1,5)", `"[1,5)"`},
		{"range array", pgtype.Int4rangeArrayOID, `{"[1,5)",NULL}`, `["[1,5)",null]`},
		{"box array", pgtype.BoxArrayOID, "{(3,4),(1,2);(5,6),(1,2)}", `"{(3,4),(1,2);(5,6),(1,2)}"`},
		{"bytea", pgtype.ByteaOID, `\x01ff`, `"\\x01ff"`},
		{"numeric", pgtype.NumericOID, "1.50", `1.50`},
		{"infinite numeric", pgtype.NumericOID, "-Infinity", `"-Infinity"`},
		{"float", pgtype.Float8OID, "0.1", `0.1`},
		{"float array", pgtype.Float8ArrayOID, "{1.5,NaN,Infinity}", `[1.5,"NaN","Infinity"]`},
		{"float4", pgtype.Float4OID, "NaN", `"NaN"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			typ, _ := m.TypeForOID(tt.oid)
			value, err := typ.Codec.DecodeValue(m, tt.oid, pgtype.TextFormatCode, []byte(tt.text))
			if err != nil {
				t.Fatal(err)
			}
			got, err := json.Marshal(value)
			if err != nil || string(got) != tt.want {
				t.Errorf("got %s, %v, want %s", got, err, tt.want)
			}
		})
	}

	// Queries read floats in the binary format.
	data, err := m.Encode(pgtype.Float8OID, pgtype.BinaryFormatCode, math.NaN(), nil)
	if err != nil {
		t.Fatal(err)
	}
	typ, _ := m.TypeForOID(pgtype.Float8OID)
	if got, err := typ.Codec.DecodeValue(m, pgtype.Float8OID, pgtype.BinaryFormatCode, data); got != "NaN" || err != nil {
		t.Errorf("binary NaN: got %v, %v", got, err)
	}
}

func TestCoerceLargeNumberWithoutExponent(t *testing.T) {
	t.Parallel()

	if got, err := coerceValue(float64(4000000000), columnDef{Name: "c", UDTName: "oid"}); got != "4000000000" || err != nil {
		t.Errorf("got %v, %v", got, err)
	}
}
