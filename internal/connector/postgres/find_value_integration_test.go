package postgres

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/zxchlorka/kizuna/internal/connector"
)

// Runs under the same gate and against the same local fixture as the cancel test.
func TestFindValue(t *testing.T) {
	p := newLocalCancelTestConnector(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	drop := `DROP SCHEMA IF EXISTS "find Value" CASCADE`
	t.Cleanup(func() { _, _ = p.pool.Exec(context.Background(), drop) })
	if _, err := p.pool.Exec(ctx, drop+`;
		CREATE SCHEMA "find Value";
		SET LOCAL search_path = "find Value";
		CREATE TABLE users (id uuid PRIMARY KEY, code text UNIQUE, note text);
		CREATE TABLE "Odd ""Orders" (id bigint PRIMARY KEY, "user Id" uuid, small int2, state text);
		CREATE INDEX ON "Odd ""Orders" ("user Id");
		CREATE INDEX ON "Odd ""Orders" (small);
		CREATE INDEX ON "Odd ""Orders" (id) WHERE state = 'new';
		CREATE TABLE logs (id int, user_id uuid, at date) PARTITION BY RANGE (at);
		CREATE TABLE logs_1 PARTITION OF logs FOR VALUES FROM ('2020-01-01') TO ('2021-01-01');
		CREATE INDEX ON logs (user_id);
		CREATE TABLE plain (user_id uuid);
		INSERT INTO users VALUES ('0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b', '42', '0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b');
		INSERT INTO "Odd ""Orders" VALUES (42, '0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b', 42, 'new');
		INSERT INTO logs VALUES (1, '0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b', '2020-02-02');
		INSERT INTO plain VALUES ('0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b');
	`); err != nil {
		t.Fatalf("seed: %v", err)
	}
	p.config.VisibleSchemas = []string{"find Value"}

	tests := []struct {
		name, value, like string
		want              []connector.ValueMatch
	}{
		{
			name:  "uuid, the named table first, partitions once, no unindexed columns",
			value: "0b9f6a52-1c3d-4e5f-8a7b-9c0d1e2f3a4b", like: "users",
			want: []connector.ValueMatch{
				{Object: "find Value.users", Column: "id", IsPK: true},
				{Object: `find Value.Odd "Orders`, Column: "user Id"},
				{Object: "find Value.logs", Column: "user_id"},
			},
		},
		{
			name: "number in columns of every fitting type", value: "42", like: "order",
			want: []connector.ValueMatch{
				{Object: `find Value.Odd "Orders`, Column: "id", IsPK: true},
				{Object: `find Value.Odd "Orders`, Column: "small"},
				{Object: "find Value.users", Column: "code"},
			},
		},
		{name: "larger than the small columns", value: "3000000000", want: []connector.ValueMatch{}},
		{name: "quotes are data", value: `x' OR '1'='1`, want: []connector.ValueMatch{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := p.FindValue(ctx, tt.value, tt.like)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.Matches, tt.want) || got.Asked == 0 || got.Truncated {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}

	t.Run("a cancel stops it and leaves the pool usable", func(t *testing.T) {
		// A lock another session holds is what a search can wait on.
		lock, err := p.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := lock.Exec(ctx, `LOCK TABLE "find Value".users IN ACCESS EXCLUSIVE MODE`); err != nil {
			t.Fatal(err)
		}
		short, stop := context.WithCancel(ctx)
		time.AfterFunc(200*time.Millisecond, stop)
		if _, err := p.FindValue(short, "42", ""); !errors.Is(err, connector.ErrCanceled) {
			t.Errorf("err = %v, want ErrCanceled", err)
		}
		_ = lock.Rollback(ctx)
		if _, err := p.FindValue(ctx, "42", ""); err != nil {
			t.Errorf("after cancel: %v", err)
		}
	})
}
