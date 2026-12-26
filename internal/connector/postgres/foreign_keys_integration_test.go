package postgres

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/zxchlorka/kizuna/internal/connector"
)

// Runs under the same gate and against the same local fixture as the cancel test.
func TestForeignKeys(t *testing.T) {
	p := newLocalCancelTestConnector(t)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	drop := `DROP SCHEMA IF EXISTS fk_shop, "fk Billing" CASCADE`
	t.Cleanup(func() { _, _ = p.pool.Exec(context.Background(), drop) })
	if _, err := p.pool.Exec(ctx, drop+`;
		CREATE SCHEMA fk_shop;
		CREATE SCHEMA "fk Billing";
		CREATE TABLE fk_shop.lonely (id int PRIMARY KEY);
		CREATE TABLE fk_shop.users (id int PRIMARY KEY, boss_id int CONSTRAINT boss REFERENCES fk_shop.users);
		CREATE TABLE fk_shop.orders (region int, number int, PRIMARY KEY (region, number));
		CREATE TABLE "fk Billing"."Invoices" (
			id int PRIMARY KEY,
			order_number int,
			order_region int,
			CONSTRAINT invoice_order FOREIGN KEY (order_region, order_number) REFERENCES fk_shop.orders (region, number)
		);
		CREATE TABLE fk_shop.visits (id int, user_id int CONSTRAINT visitor REFERENCES fk_shop.users) PARTITION BY RANGE (id);
		CREATE TABLE fk_shop.visits_1 PARTITION OF fk_shop.visits FOR VALUES FROM (0) TO (10);
		CREATE TABLE fk_shop.visits_2 PARTITION OF fk_shop.visits FOR VALUES FROM (10) TO (20);`); err != nil {
		t.Fatal(err)
	}

	boss := connector.ForeignKey{Name: "boss", Table: "fk_shop.users", Columns: []string{"boss_id"}, RefTable: "fk_shop.users", RefColumns: []string{"id"}}
	visitor := connector.ForeignKey{Name: "visitor", Table: "fk_shop.visits", Columns: []string{"user_id"}, RefTable: "fk_shop.users", RefColumns: []string{"id"}}
	// The order of the key, not of the columns in the table.
	invoice := connector.ForeignKey{Name: "invoice_order", Table: "fk Billing.Invoices", Columns: []string{"order_region", "order_number"}, RefTable: "fk_shop.orders", RefColumns: []string{"region", "number"}}

	tests := []struct {
		name    string
		visible []string
		want    []connector.ForeignKey
	}{
		{name: "several schemas", visible: []string{"fk_shop", "fk Billing"}, want: []connector.ForeignKey{invoice, boss, visitor}},
		{name: "a hidden schema hides its keys", visible: []string{"fk_shop"}, want: []connector.ForeignKey{boss, visitor}},
		{name: "none", visible: []string{"no_such_schema"}, want: []connector.ForeignKey{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p.config.VisibleSchemas = tt.visible
			got, err := p.ForeignKeys(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if got == nil || !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}
