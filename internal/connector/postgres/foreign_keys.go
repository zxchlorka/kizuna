package postgres

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/zxchlorka/kizuna/internal/connector"
)

// ForeignKeys implements connector.ForeignKeyLister with one query for the
// whole database. A partition repeats the keys of its parent and is left out.
func (p *PostgresConnector) ForeignKeys(ctx context.Context) ([]connector.ForeignKey, error) {
	visibleSchemas := p.config.VisibleSchemas
	if visibleSchemas == nil {
		visibleSchemas = []string{}
	}
	rows, err := p.pool.Query(ctx, `
		SELECT con.conname, n.nspname || '.' || c.relname, rn.nspname || '.' || r.relname,
		       ARRAY(SELECT a.attname::text
		             FROM unnest(con.conkey) WITH ORDINALITY AS k(num, pos)
		             JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num
		             ORDER BY k.pos),
		       ARRAY(SELECT a.attname::text
		             FROM unnest(con.confkey) WITH ORDINALITY AS k(num, pos)
		             JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.num
		             ORDER BY k.pos)
		FROM pg_catalog.pg_constraint con
		JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_catalog.pg_class r ON r.oid = con.confrelid
		JOIN pg_catalog.pg_namespace rn ON rn.oid = r.relnamespace
		WHERE con.contype = 'f'
		  AND NOT c.relispartition
		  AND NOT r.relispartition
		  AND (cardinality($1::text[]) = 0 OR (n.nspname = ANY($1::text[]) AND rn.nspname = ANY($1::text[])))
		  AND has_schema_privilege(n.oid, 'USAGE')
		  AND has_schema_privilege(rn.oid, 'USAGE')
		ORDER BY n.nspname, c.relname, con.conname
	`, visibleSchemas)
	if err != nil {
		return nil, normalizePostgresError(fmt.Errorf("failed to list foreign keys: %w", err))
	}
	keys, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (connector.ForeignKey, error) {
		var key connector.ForeignKey
		err := row.Scan(&key.Name, &key.Table, &key.RefTable, &key.Columns, &key.RefColumns)
		return key, err
	})
	if err != nil {
		return nil, normalizePostgresError(fmt.Errorf("failed to list foreign keys: %w", err))
	}
	return keys, nil
}
