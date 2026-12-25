package postgres

import "strings"

// normalizeCanonicalUUID takes any version, like Postgres: a stricter check
// refuses v7 and the zero uuid, and a row with such a key cannot be saved.
func normalizeCanonicalUUID(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	if !uuidValue.MatchString(s) {
		return "", false
	}
	return strings.ToLower(s), true
}
