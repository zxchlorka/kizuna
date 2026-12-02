package config

import "testing"

func TestKafkaConfigNormalizeRegistry(t *testing.T) {
	tests := []struct {
		name     string
		registry *SchemaRegistryConfig
		want     *SchemaRegistryConfig
	}{
		{"absent", nil, nil},
		{"trimmed", &SchemaRegistryConfig{URL: " http://sr:8081/ ", Username: " u ", Password: "p"}, &SchemaRegistryConfig{URL: "http://sr:8081", Username: "u", Password: "p"}},
		{"blank url drops the block", &SchemaRegistryConfig{URL: "  ", Username: "u"}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := KafkaConfig{SchemaRegistry: tt.registry}.Normalize().SchemaRegistry
			if (got == nil) != (tt.want == nil) || (got != nil && *got != *tt.want) {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestKafkaConfigCloneCopiesRegistry(t *testing.T) {
	original := &KafkaConfig{SchemaRegistry: &SchemaRegistryConfig{URL: "http://sr:8081"}}
	clone := original.Clone()
	clone.SchemaRegistry.URL = "http://other:8081"
	if original.SchemaRegistry.URL != "http://sr:8081" {
		t.Fatalf("clone shares the registry block: %q", original.SchemaRegistry.URL)
	}
}
