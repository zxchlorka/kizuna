package postgres

import (
	"math"
	"strconv"

	"github.com/jackc/pgx/v5/pgtype"
)

// textTypes are shown as Postgres prints them. pgx decodes them into structs
// and byte slices, which reach the browser as objects and base64: unreadable,
// and written back as different data.
var textTypes = []string{
	"time", "interval", "uuid", "bytea", "bit", "varbit", "xml", "char", "tid", "tsvector", "record",
	"inet", "cidr", "macaddr", "macaddr8",
	"point", "line", "lseg", "box", "path", "polygon", "circle",
	"int4range", "int8range", "numrange", "daterange", "tsrange", "tstzrange",
	"int4multirange", "int8multirange", "nummultirange", "datemultirange", "tsmultirange", "tstzmultirange",
}

func registerTypesAsText(m *pgtype.Map) {
	text := &pgtype.TextFormatOnlyCodec{Codec: pgtype.TextCodec{}}
	for _, name := range textTypes {
		element, ok := m.TypeForName(name)
		if !ok {
			continue
		}
		element = &pgtype.Type{Name: name, OID: element.OID, Codec: text}
		m.RegisterType(element)

		// The default array type would still ask for binary elements.
		if array, ok := m.TypeForName("_" + name); ok {
			var codec pgtype.Codec = &pgtype.ArrayCodec{ElementType: element}
			if name == "box" {
				// Its elements are separated by a semicolon, which ArrayCodec cannot read.
				codec = text
			}
			m.RegisterType(&pgtype.Type{Name: array.Name, OID: array.OID, Codec: codec})
		}
	}

	m.RegisterType(&pgtype.Type{Name: "float4", OID: pgtype.Float4OID, Codec: numberCodec{pgtype.Float4Codec{}}})
	m.RegisterType(&pgtype.Type{Name: "float8", OID: pgtype.Float8OID, Codec: numberCodec{pgtype.Float8Codec{}}})
	m.RegisterType(&pgtype.Type{Name: "numeric", OID: pgtype.NumericOID, Codec: numberCodec{pgtype.NumericCodec{}}})
}

// numberCodec gives NaN and the infinities as text. JSON has no such numbers:
// a float fails the whole result, and an infinite numeric turns into 0.
type numberCodec struct {
	pgtype.Codec
}

func (c numberCodec) DecodeValue(m *pgtype.Map, oid uint32, format int16, src []byte) (any, error) {
	value, err := c.Codec.DecodeValue(m, oid, format, src)
	if err != nil {
		return nil, err
	}
	number := 0.0
	switch v := value.(type) {
	case float32:
		number = float64(v)
	case float64:
		number = v
	case pgtype.Numeric:
		number = math.Inf(int(v.InfinityModifier))
		if v.InfinityModifier == pgtype.Finite {
			return value, nil
		}
	}
	switch {
	case math.IsNaN(number):
		return "NaN", nil
	case math.IsInf(number, 1):
		return "Infinity", nil
	case math.IsInf(number, -1):
		return "-Infinity", nil
	}
	return value, nil
}

// plainNumber avoids the exponent of %v: an oid column refuses "4e+09".
func plainNumber(f float64) string {
	return strconv.FormatFloat(f, 'f', -1, 64)
}
