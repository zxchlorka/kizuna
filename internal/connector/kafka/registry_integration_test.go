package kafka

import (
	"context"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sr"
	"github.com/zxchlorka/kizuna/internal/config"
	"github.com/zxchlorka/kizuna/internal/connector"
	"google.golang.org/protobuf/encoding/protowire"
)

// A topic written by the Confluent serializer, with a JSON value and a value
// under an ID the Registry does not have mixed in. Browse, search and export
// read the framed values through the Registry and leave the rest as they were.
func TestRegistryTopicIntegration(t *testing.T) {
	broker, registryURL := os.Getenv("KAFKA_TEST_BROKER"), os.Getenv("SCHEMA_REGISTRY_TEST_URL")
	if broker == "" || registryURL == "" {
		t.Skip("set KAFKA_TEST_BROKER and SCHEMA_REGISTRY_TEST_URL to run the Registry integration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	seedClient, err := kgo.NewClient(kgo.SeedBrokers(broker))
	if err != nil {
		t.Fatal(err)
	}
	defer seedClient.Close()
	topic := createExportTopic(ctx, t, kadm.NewClient(seedClient), 1)

	registry, err := sr.NewClient(sr.URLs(registryURL))
	if err != nil {
		t.Fatal(err)
	}
	commonSubject := topic + "-common"
	if _, err := registry.RegisterSchema(ctx, commonSubject, sr.Schema{Schema: registryCommonProto, Type: sr.TypeProtobuf}, -1, -1); err != nil {
		t.Fatalf("register common: %v", err)
	}
	id, err := registry.RegisterSchema(ctx, topic+"-value", sr.Schema{
		Schema:     registryEventProto,
		Type:       sr.TypeProtobuf,
		References: []sr.SchemaReference{{Name: "common.proto", Subject: commonSubject, Version: 1}},
	}, -1, -1)
	if err != nil {
		t.Fatalf("register event: %v", err)
	}

	event := func(cabinet string) []byte {
		var b []byte
		b = protowire.AppendTag(b, 1, protowire.BytesType)
		b = protowire.AppendBytes(b, protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "t-"+cabinet))
		b = protowire.AppendTag(b, 2, protowire.BytesType)
		return protowire.AppendString(b, cabinet)
	}
	values := [][]byte{
		framed(t, id, []int{1}, event("CAB-1")),
		framed(t, id, []int{1}, event("CAB-2")),
		[]byte(`{"cabinet":"CAB-9"}`),
		framed(t, 987654, []int{1}, event("CAB-X")),
		framed(t, id, []int{1}, event("CAB-3")),
	}
	for _, value := range values {
		if err := seedClient.ProduceSync(ctx, &kgo.Record{Topic: topic, Value: value}).FirstErr(); err != nil {
			t.Fatalf("produce: %v", err)
		}
	}

	conn, err := New(ctx, config.ConnectionConfig{Type: "kafka", KafkaConfig: &config.KafkaConfig{
		Brokers:        []string{broker},
		SchemaRegistry: &config.SchemaRegistryConfig{URL: registryURL},
	}}, "")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	if err := conn.CheckSchemaRegistry(ctx); err != nil {
		t.Fatalf("check: %v", err)
	}

	t.Run("browse", func(t *testing.T) {
		result, err := conn.GetData(ctx, topic, connector.DataOpts{Limit: 10, Filters: eqFilters("order", "oldest")})
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, row := range result.Rows {
			got = append(got, row["format"].(string))
		}
		want := []string{"protobuf", "protobuf", "json", "text", "protobuf"}
		if !slices.Equal(got, want) {
			t.Fatalf("formats %q, want %q", got, want)
		}
		if value := result.Rows[0]["value"]; value != `{"meta":{"trace":"t-CAB-1"},"cabinet":"CAB-1"}` {
			t.Fatalf("first value %v", value)
		}
	})

	t.Run("search", func(t *testing.T) {
		filters := eqFilters("order", "oldest", "match_field", "cabinet", "match_value", "CAB-2")
		result, err := conn.GetData(ctx, topic, connector.DataOpts{Limit: 10, Filters: filters})
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Rows) != 1 {
			t.Fatalf("matched %d rows, want 1", len(result.Rows))
		}
	})

	t.Run("export", func(t *testing.T) {
		var cabinets []string
		err := conn.ExportFields(ctx, topic, []string{"meta.trace"}, nil, nil, func(cells []string) error {
			if cells[0] != "" {
				cabinets = append(cabinets, cells[0])
			}
			return nil
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		slices.Sort(cabinets)
		if want := []string{"t-CAB-1", "t-CAB-2", "t-CAB-3"}; !slices.Equal(cabinets, want) {
			t.Fatalf("exported %q, want %q", cabinets, want)
		}
	})
}
