package postgres

import (
	"reflect"
	"testing"
)

func TestValueTypes(t *testing.T) {
	t.Parallel()

	text := []string{"text", "varchar", "bpchar"}
	tests := []struct {
		name  string
		value string
		want  []string
	}{
		{"uuid", "0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b", append(text[:3:3], "uuid")},
		{"small number", "42", append(text[:3:3], "numeric", "int8", "int4", "int2")},
		{"too large for int4", "3000000000", append(text[:3:3], "numeric", "int8")},
		{"too large for int8", "99999999999999999999", append(text[:3:3], "numeric")},
		{"leading zero is not the number", "007", text},
		{"word", "ab-12", text},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := valueTypes(tt.value); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("valueTypes(%q) = %v, want %v", tt.value, got, tt.want)
			}
		})
	}
}
