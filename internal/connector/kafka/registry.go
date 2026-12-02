package kafka

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/twmb/franz-go/pkg/sr"
	"github.com/zxchlorka/kizuna/internal/config"
	"github.com/zxchlorka/kizuna/internal/connector"
	"github.com/zxchlorka/kizuna/internal/protoschema"
	"golang.org/x/sync/singleflight"
)

const (
	// registryErrorTTL keeps a search over a large topic from asking the
	// Registry once per message about an ID it cannot serve.
	registryErrorTTL    = time.Minute
	registryHTTPTimeout = 5 * time.Second
)

// schemaRegistry reads protobuf schemas from a Confluent-compatible Schema
// Registry by the ID in each value's header. A schema under an ID never
// changes, so a compiled one is kept for the life of the connector, which is
// rebuilt whenever the connection is edited.
type schemaRegistry struct {
	client *sr.Client
	now    func() time.Time
	group  singleflight.Group

	mu      sync.Mutex
	schemas map[int]*protoschema.Schema
	failed  map[int]registryFailure
}

type registryFailure struct {
	at  time.Time
	err error
}

// newSchemaRegistry takes the password already decrypted. It makes no request.
func newSchemaRegistry(cfg config.SchemaRegistryConfig, password string) (*schemaRegistry, error) {
	return newSchemaRegistryTimeout(cfg, password, registryHTTPTimeout)
}

func newSchemaRegistryTimeout(cfg config.SchemaRegistryConfig, password string, timeout time.Duration) (*schemaRegistry, error) {
	opts := []sr.ClientOpt{sr.URLs(cfg.URL), sr.HTTPClient(&http.Client{Timeout: timeout})}
	if cfg.Username != "" {
		opts = append(opts, sr.BasicAuth(cfg.Username, password))
	}
	client, err := sr.NewClient(opts...)
	if err != nil {
		return nil, fmt.Errorf("schema registry: %w", err)
	}
	return &schemaRegistry{
		client:  client,
		now:     time.Now,
		schemas: map[int]*protoschema.Schema{},
		failed:  map[int]registryFailure{},
	}, nil
}

// check makes one request, enough to tell a reachable Registry with working
// credentials from the rest.
func (r *schemaRegistry) check(ctx context.Context) error {
	_, err := r.client.SupportedTypes(ctx)
	return err
}

// schema returns the compiled schema for id, asking the Registry once however
// many decodes want it at the same time.
func (r *schemaRegistry) schema(ctx context.Context, id int) (*protoschema.Schema, error) {
	r.mu.Lock()
	if schema, ok := r.schemas[id]; ok {
		r.mu.Unlock()
		return schema, nil
	}
	if failure, ok := r.failed[id]; ok && r.now().Sub(failure.at) < registryErrorTTL {
		r.mu.Unlock()
		return nil, failure.err
	}
	r.mu.Unlock()

	value, err, _ := r.group.Do(strconv.Itoa(id), func() (any, error) {
		schema, err := r.fetch(ctx, id)
		r.mu.Lock()
		defer r.mu.Unlock()
		switch {
		case err == nil:
			r.schemas[id] = schema
			delete(r.failed, id)
		case ctx.Err() == nil:
			// A cancelled request says nothing about the schema.
			r.failed[id] = registryFailure{at: r.now(), err: err}
		}
		return schema, err
	})
	if err != nil {
		return nil, err
	}
	return value.(*protoschema.Schema), nil
}

// fetch downloads the schema and every file it references, depth first.
func (r *schemaRegistry) fetch(ctx context.Context, id int) (*protoschema.Schema, error) {
	root, err := r.client.SchemaByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if root.Type != sr.TypeProtobuf {
		return nil, fmt.Errorf("schema %d is %s; only protobuf is read", id, root.Type)
	}
	fileName := fmt.Sprintf("schema-%d.proto", id)
	files := map[string]string{fileName: root.Schema}
	var add func(refs []sr.SchemaReference) error
	add = func(refs []sr.SchemaReference) error {
		for _, ref := range refs {
			// The compiler carries the well-known types itself.
			if _, seen := files[ref.Name]; seen || strings.HasPrefix(ref.Name, "google/protobuf/") {
				continue
			}
			referenced, err := r.client.SchemaByVersion(ctx, ref.Subject, ref.Version)
			if err != nil {
				return fmt.Errorf("reference %s: %w", ref.Name, err)
			}
			files[ref.Name] = referenced.Schema.Schema
			if err := add(referenced.References); err != nil {
				return err
			}
		}
		return nil
	}
	if err := add(root.References); err != nil {
		return nil, err
	}
	return protoschema.CompileFiles(ctx, fileName, files)
}

// valueDecoder puts the Registry in front of the .proto attached to the topic.
// It is nil when there is neither, so callers keep their fast path.
func valueDecoder(ctx context.Context, registry *schemaRegistry, attached connector.PayloadDecoder) connector.PayloadDecoder {
	if registry == nil && attached == nil {
		return nil
	}
	return &registryDecoder{ctx: ctx, registry: registry, attached: attached}
}

// registryDecoder holds the request context because PayloadDecoder.Decode has
// none; it lives for one request.
type registryDecoder struct {
	ctx      context.Context
	registry *schemaRegistry
	attached connector.PayloadDecoder
}

// Decode reads a value framed by the Confluent serializer: a zero byte, a
// 4-byte schema ID, the message index, then protobuf. Plain protobuf never
// starts with a zero byte, since field number 0 is not allowed, so the header
// cannot be mistaken for data. When the Registry cannot read the value, the
// attached .proto gets it, without the header.
func (d *registryDecoder) Decode(value []byte) (string, bool) {
	body, id, index, err := splitConfluentHeader(value)
	if err == nil && d.registry != nil {
		if decoded, ok := d.decodeWithRegistry(id, index, body); ok {
			return decoded, true
		}
	}
	if d.attached == nil {
		return "", false
	}
	return d.attached.Decode(body)
}

func (d *registryDecoder) decodeWithRegistry(id int, index []int, body []byte) (string, bool) {
	schema, err := d.registry.schema(d.ctx, id)
	if err != nil {
		return "", false
	}
	decoder, err := schema.MessageAt(index)
	if err != nil {
		return "", false
	}
	return decoder.Decode(body)
}

// splitConfluentHeader returns the value itself, with an error, when it has no
// header.
func splitConfluentHeader(value []byte) (body []byte, id int, index []int, err error) {
	var header sr.ConfluentHeader
	id, rest, err := header.DecodeID(value)
	if err != nil {
		return value, 0, nil, err
	}
	index, rest, err = header.DecodeIndex(rest, 0)
	if err != nil {
		return value, 0, nil, errors.Join(sr.ErrBadHeader, err)
	}
	return rest, id, index, nil
}
