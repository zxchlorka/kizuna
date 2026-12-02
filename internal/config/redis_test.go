package config

import "testing"

func TestRedisFlavorNormalize(t *testing.T) {
	tests := []struct {
		name   string
		flavor RedisFlavor
		want   RedisFlavor
	}{
		{"dragonfly kept", RedisFlavorDragonfly, RedisFlavorDragonfly},
		{"plain redis stays empty", "", ""},
		{"redis spelled out is the default", "redis", ""},
		{"unknown dropped", "keydb", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := (RedisConfig{Flavor: tt.flavor}).Normalize().Flavor; got != tt.want {
				t.Fatalf("flavor = %q, want %q", got, tt.want)
			}
		})
	}
}
