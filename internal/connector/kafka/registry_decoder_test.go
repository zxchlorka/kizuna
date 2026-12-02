package kafka

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/sr"
	"github.com/zxchlorka/kizuna/internal/config"
	"google.golang.org/protobuf/encoding/protowire"
)

// Synthetic schemas: an event that imports a shared file, and an Avro schema
// under an ID a protobuf reader must refuse.
const (
	registryCommonProto = `syntax = "proto3"; package demo.common; message Meta { string trace = 1; }`
	registryEventProto  = `syntax = "proto3"; package demo.v1; import "common.proto";
message Ping { int64 seq = 1; }
message Event { demo.common.Meta meta = 1; string cabinet = 2; int32 slot = 3; }`
)

type fakeRegistry struct {
	server *httptest.Server
	delay  time.Duration
	byID   atomic.Int64 // requests to /schemas/ids
}

func newFakeRegistry(t *testing.T) *fakeRegistry {
	t.Helper()
	fake := &fakeRegistry{}
	fake.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(fake.delay)
		write := func(v any) { _ = json.NewEncoder(w).Encode(v) }
		switch r.URL.Path {
		case "/schemas/ids/1":
			fake.byID.Add(1)
			write(map[string]any{"schema": registryEventProto, "schemaType": "PROTOBUF",
				"references": []map[string]any{{"name": "common.proto", "subject": "demo-common", "version": 1}}})
		case "/schemas/ids/2":
			fake.byID.Add(1)
			write(map[string]any{"schema": `{"type":"string"}`})
		case "/subjects/demo-common/versions/1":
			write(map[string]any{"subject": "demo-common", "version": 1, "id": 3, "schema": registryCommonProto, "schemaType": "PROTOBUF"})
		case "/schemas/types":
			write([]string{"AVRO", "PROTOBUF"})
		default:
			if strings.HasPrefix(r.URL.Path, "/schemas/ids/") {
				fake.byID.Add(1)
			}
			w.WriteHeader(http.StatusNotFound)
			write(map[string]any{"error_code": 40403, "message": "Schema not found"})
		}
	}))
	t.Cleanup(fake.server.Close)
	return fake
}

func (f *fakeRegistry) registry(t *testing.T, timeout time.Duration) *schemaRegistry {
	t.Helper()
	registry, err := newSchemaRegistryTimeout(config.SchemaRegistryConfig{URL: f.server.URL}, "", timeout)
	if err != nil {
		t.Fatal(err)
	}
	return registry
}

// eventBody is demo.v1.Event{meta{trace:"t-1"}, cabinet:"CAB-1", slot:3}.
func eventBody() []byte {
	var b []byte
	b = protowire.AppendTag(b, 1, protowire.BytesType)
	b = protowire.AppendBytes(b, protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "t-1"))
	b = protowire.AppendTag(b, 2, protowire.BytesType)
	b = protowire.AppendString(b, "CAB-1")
	b = protowire.AppendTag(b, 3, protowire.VarintType)
	return protowire.AppendVarint(b, 3)
}

func framed(t *testing.T, id int, index []int, body []byte) []byte {
	t.Helper()
	out, err := (&sr.ConfluentHeader{}).AppendEncode(nil, id, index)
	if err != nil {
		t.Fatal(err)
	}
	return append(out, body...)
}

// recordingDecoder stands in for the .proto attached to the topic.
type recordingDecoder struct {
	mu  sync.Mutex
	got [][]byte
}

func (d *recordingDecoder) Decode(value []byte) (string, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.got = append(d.got, append([]byte(nil), value...))
	return `{"attached":true}`, true
}

const wantEvent = `{"meta":{"trace":"t-1"},"cabinet":"CAB-1","slot":3}`

func TestRegistryDecoder(t *testing.T) {
	body := eventBody()
	tests := []struct {
		name        string
		noRegistry  bool
		attached    bool
		value       func(t *testing.T) []byte
		want        string
		wantOK      bool
		wantGot     []byte // what the attached decoder received
		wantByIDReq int64
	}{
		{name: "framed, index [1], with reference", value: func(t *testing.T) []byte { return framed(t, 1, []int{1}, body) }, want: wantEvent, wantOK: true, wantByIDReq: 1},
		{name: "framed, first message", value: func(t *testing.T) []byte {
			return framed(t, 1, []int{0}, protowire.AppendVarint(protowire.AppendTag(nil, 1, protowire.VarintType), 9))
		}, want: `{"seq":9}`, wantOK: true, wantByIDReq: 1},
		{name: "unknown id falls back to the attached proto", attached: true, value: func(t *testing.T) []byte { return framed(t, 99, []int{1}, body) }, want: `{"attached":true}`, wantOK: true, wantGot: body, wantByIDReq: 1},
		{name: "unknown id without attached proto", value: func(t *testing.T) []byte { return framed(t, 99, []int{1}, body) }, wantByIDReq: 1},
		{name: "avro schema is not read", value: func(t *testing.T) []byte { return framed(t, 2, nil, body) }, wantByIDReq: 1},
		{name: "unframed protobuf goes to the attached proto whole", attached: true, value: func(*testing.T) []byte { return body }, want: `{"attached":true}`, wantOK: true, wantGot: body},
		{name: "no registry: attached proto gets the body", noRegistry: true, attached: true, value: func(t *testing.T) []byte { return framed(t, 1, []int{1}, body) }, want: `{"attached":true}`, wantOK: true, wantGot: body},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fake := newFakeRegistry(t)
			var registry *schemaRegistry
			if !tt.noRegistry {
				registry = fake.registry(t, time.Second)
			}
			var attached *recordingDecoder
			decoder := valueDecoder(context.Background(), registry, nil)
			if tt.attached {
				attached = &recordingDecoder{}
				decoder = valueDecoder(context.Background(), registry, attached)
			}

			value := tt.value(t)
			for range 2 { // the second decode must come from the cache
				got, ok := decoder.Decode(value)
				if got != tt.want || ok != tt.wantOK {
					t.Fatalf("got %s %v, want %s %v", got, ok, tt.want, tt.wantOK)
				}
			}
			if n := fake.byID.Load(); n != tt.wantByIDReq {
				t.Fatalf("%d schema requests, want %d", n, tt.wantByIDReq)
			}
			if tt.wantGot != nil && (len(attached.got) == 0 || string(attached.got[0]) != string(tt.wantGot)) {
				t.Fatalf("attached decoder got %x, want %x", attached.got, tt.wantGot)
			}
		})
	}
}

func TestRegistryDecoderSingleRequestPerID(t *testing.T) {
	fake := newFakeRegistry(t)
	fake.delay = 20 * time.Millisecond
	decoder := valueDecoder(context.Background(), fake.registry(t, time.Second), nil)
	value := framed(t, 1, []int{1}, eventBody())

	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			if got, ok := decoder.Decode(value); !ok || got != wantEvent {
				t.Errorf("got %s %v", got, ok)
			}
		})
	}
	wg.Wait()
	if n := fake.byID.Load(); n != 1 {
		t.Fatalf("%d schema requests for one id, want 1", n)
	}
}

func TestRegistryDecoderErrorTTL(t *testing.T) {
	fake := newFakeRegistry(t)
	registry := fake.registry(t, time.Second)
	clock := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	registry.now = func() time.Time { return clock }
	decoder := valueDecoder(context.Background(), registry, nil)
	value := framed(t, 99, []int{0}, eventBody())

	steps := []struct {
		after time.Duration
		want  int64
	}{{0, 1}, {30 * time.Second, 1}, {61 * time.Second, 2}}
	for _, step := range steps {
		clock = clock.Add(step.after)
		decoder.Decode(value)
		if n := fake.byID.Load(); n != step.want {
			t.Fatalf("after +%v: %d requests, want %d", step.after, n, step.want)
		}
	}
}

func TestRegistryDecoderTimeoutFallsBack(t *testing.T) {
	fake := newFakeRegistry(t)
	fake.delay = 200 * time.Millisecond
	decoder := valueDecoder(context.Background(), fake.registry(t, 50*time.Millisecond), nil)
	value := framed(t, 1, []int{1}, eventBody())

	if _, ok := decoder.Decode(value); ok {
		t.Fatal("a registry past its timeout must not decode")
	}
	start := time.Now()
	decoder.Decode(value)
	if elapsed := time.Since(start); elapsed > 40*time.Millisecond {
		t.Fatalf("the timed-out id was asked again (%v)", elapsed)
	}
}

// A cancelled request says nothing about the schema: it is not remembered.
func TestRegistryDecoderCancelledContextNotCached(t *testing.T) {
	fake := newFakeRegistry(t)
	registry := fake.registry(t, time.Second)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	value := framed(t, 1, []int{1}, eventBody())

	if _, ok := valueDecoder(ctx, registry, nil).Decode(value); ok {
		t.Fatal("decoded with a cancelled context")
	}
	if got, ok := valueDecoder(context.Background(), registry, nil).Decode(value); !ok || got != wantEvent {
		t.Fatalf("got %s %v after a cancelled request", got, ok)
	}
}

func TestRegistryCheck(t *testing.T) {
	fake := newFakeRegistry(t)
	if err := fake.registry(t, time.Second).check(context.Background()); err != nil {
		t.Fatal(err)
	}
	down, err := newSchemaRegistryTimeout(config.SchemaRegistryConfig{URL: "http://127.0.0.1:1"}, "", time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if err := down.check(context.Background()); err == nil {
		t.Fatal("want an error for an unreachable registry")
	}
}

func TestValueDecoderNilWithoutRegistryAndProto(t *testing.T) {
	if decoder := valueDecoder(context.Background(), nil, nil); decoder != nil {
		t.Fatalf("got %T, want nil", decoder)
	}
}

func TestResolveKafkaSettingsDecryptsRegistryPassword(t *testing.T) {
	const key = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	encrypted, err := config.Encrypt(key, "sr-secret")
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.ConnectionConfig{Type: "kafka", KafkaConfig: &config.KafkaConfig{
		Brokers:        []string{"localhost:9092"},
		SchemaRegistry: &config.SchemaRegistryConfig{URL: "http://sr:8081", Username: "u", Password: encrypted},
	}}
	settings, err := resolveKafkaSettings(cfg, key)
	if err != nil {
		t.Fatal(err)
	}
	if settings.registry == nil || settings.registry.URL != "http://sr:8081" || settings.registryPassword != "sr-secret" {
		t.Fatalf("got registry %+v, password %q", settings.registry, settings.registryPassword)
	}

	cfg.KafkaConfig.SchemaRegistry.Password = "not-ciphertext"
	if _, err := resolveKafkaSettings(cfg, key); err == nil {
		t.Fatal("want an error for a registry password that does not decrypt")
	}
}

func TestCheckSchemaRegistry(t *testing.T) {
	if err := (&KafkaConnector{}).CheckSchemaRegistry(context.Background()); err != nil {
		t.Fatalf("no registry: %v", err)
	}
	down, err := newSchemaRegistryTimeout(config.SchemaRegistryConfig{URL: "http://127.0.0.1:1"}, "", time.Second)
	if err != nil {
		t.Fatal(err)
	}
	err = (&KafkaConnector{registry: down}).CheckSchemaRegistry(context.Background())
	if err == nil || !strings.HasPrefix(err.Error(), "schema registry: ") {
		t.Fatalf("got %v, want a schema registry error", err)
	}
}
