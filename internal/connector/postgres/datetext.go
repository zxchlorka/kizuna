package postgres

import (
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	dateLayout      = "2006-01-02"
	timestampLayout = "2006-01-02 15:04:05.999999"
)

// date and timestamp columns are read as the text Postgres prints.
//
// By default pgx decodes them into a time.Time in UTC, which reaches the
// browser as 2026-12-26T00:00:00Z. Neither type has a time zone, so that Z
// claims something the column does not say, and a date could not be written back
// as it was shown. timestamptz is a moment and stays a time.Time.
//
// Only `any` targets are affected, as with registerJSONAsText. Arrays decode
// their elements through the same map, so they follow.
func registerDatesAsText(m *pgtype.Map) {
	m.RegisterType(&pgtype.Type{
		Name:  "date",
		OID:   pgtype.DateOID,
		Codec: timeTextCodec{Codec: pgtype.DateCodec{}, layout: dateLayout},
	})
	m.RegisterType(&pgtype.Type{
		Name:  "timestamp",
		OID:   pgtype.TimestampOID,
		Codec: timeTextCodec{Codec: &pgtype.TimestampCodec{}, layout: timestampLayout},
	})
	m.RegisterType(&pgtype.Type{
		Name:  "timestamptz",
		OID:   pgtype.TimestamptzOID,
		Codec: timeTextCodec{Codec: &pgtype.TimestamptzCodec{}},
	})
}

type timeTextCodec struct {
	pgtype.Codec
	// Empty for timestamptz, which keeps the time.Time whenever JSON can hold it.
	layout string
}

func (c timeTextCodec) DecodeValue(m *pgtype.Map, oid uint32, format int16, src []byte) (any, error) {
	value, err := c.Codec.DecodeValue(m, oid, format, src)
	if err != nil {
		return nil, err
	}
	switch t := value.(type) {
	case pgtype.InfinityModifier:
		// As a number it would read as 1 or -1.
		return t.String(), nil
	case time.Time:
		if c.layout != "" {
			return timeText(t, c.layout), nil
		}
		// encoding/json fails on such a year, and the whole result with it.
		if year := t.Year(); year < 1 || year > 9999 {
			return timeText(t.UTC(), timestampLayout+"-07"), nil
		}
	}
	return value, nil
}

func timeText(t time.Time, layout string) string {
	if t.Year() > 0 {
		return t.Format(layout)
	}
	// Go counts 1 BC as year 0.
	return fmt.Sprintf("%04d%s BC", 1-t.Year(), t.Format(layout[len("2006"):]))
}
