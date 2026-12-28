package postgres

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/zxchlorka/kizuna/internal/connector"
)

// Runs under the same gate and against the same local fixture as the cancel test.
func TestSchemaKeys(t *testing.T) {
	p := newLocalCancelTestConnector(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	drop := `DROP SCHEMA IF EXISTS keys_shop CASCADE; DROP ROLE IF EXISTS keys_reader`
	t.Cleanup(func() { _, _ = p.pool.Exec(context.Background(), drop) })
	// Both tables name their key "owner", which Postgres allows.
	if _, err := p.pool.Exec(ctx, drop+`;
		CREATE SCHEMA keys_shop;
		CREATE TABLE keys_shop.users (id int PRIMARY KEY);
		CREATE TABLE keys_shop.orders (region int, number int, PRIMARY KEY (region, number));
		CREATE TABLE keys_shop.carts (id int PRIMARY KEY, user_id int CONSTRAINT owner REFERENCES keys_shop.users);
		CREATE TABLE keys_shop.parcels (
			id int PRIMARY KEY,
			order_number int,
			order_region int,
			CONSTRAINT owner FOREIGN KEY (order_region, order_number) REFERENCES keys_shop.orders (region, number)
		);
		CREATE ROLE keys_reader LOGIN PASSWORD 'reader';
		GRANT USAGE ON SCHEMA keys_shop TO keys_reader;
		GRANT SELECT ON ALL TABLES IN SCHEMA keys_shop TO keys_reader;`); err != nil {
		t.Fatal(err)
	}

	type fk struct{ column, table, ref string }
	check := func(t *testing.T, p *PostgresConnector) {
		tests := []struct {
			table        string
			pk           []string
			fks          []fk
			referencedBy []connector.FKRef
		}{
			{table: "keys_shop.carts", pk: []string{"id"}, fks: []fk{{"user_id", "keys_shop.users", "id"}}, referencedBy: []connector.FKRef{}},
			{table: "keys_shop.parcels", pk: []string{"id"}, fks: []fk{{"order_number", "keys_shop.orders", "number"}, {"order_region", "keys_shop.orders", "region"}}, referencedBy: []connector.FKRef{}},
			{table: "keys_shop.orders", pk: []string{"region", "number"}, referencedBy: []connector.FKRef{
				{Table: "keys_shop.parcels", Column: "order_number", RefColumn: "number"},
				{Table: "keys_shop.parcels", Column: "order_region", RefColumn: "region"},
			}},
			{table: "keys_shop.users", pk: []string{"id"}, referencedBy: []connector.FKRef{{Table: "keys_shop.carts", Column: "user_id", RefColumn: "id"}}},
		}
		for _, tt := range tests {
			t.Run(tt.table, func(t *testing.T) {
				schema, err := p.loadSchema(ctx, tt.table)
				if err != nil {
					t.Fatal(err)
				}
				var pk []string
				var fks []fk
				for _, column := range schema.Columns {
					if column.IsPK {
						pk = append(pk, column.Name)
					}
					if column.IsFK {
						fks = append(fks, fk{column.Name, column.FKTable, column.FKColumn})
					}
				}
				if !reflect.DeepEqual(pk, tt.pk) || !reflect.DeepEqual(fks, tt.fks) || !reflect.DeepEqual(schema.ReferencedBy, tt.referencedBy) {
					t.Errorf("got pk %v, fks %v, referenced by %v", pk, fks, schema.ReferencedBy)
				}
			})
		}
	}
	t.Run("owner", func(t *testing.T) { check(t, p) })
	t.Run("a role that may only read", func(t *testing.T) {
		cfg := p.config
		cfg.Username, cfg.Password = "keys_reader", "reader"
		reader, err := New(ctx, cfg, "")
		if err != nil {
			t.Fatal(err)
		}
		defer reader.Close()
		check(t, reader)
	})
}
