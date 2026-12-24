package postgres

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/zxchlorka/kizuna/internal/connector"
)

// One search asks at most this many columns. The ones named like the id go first.
const maxValueProbes = 300

var (
	uuidValue    = regexp.MustCompile(`(?i)^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	integerValue = regexp.MustCompile(`^(0|-?[1-9][0-9]*)$`)
)

type valueColumn struct {
	schema, table, column, typeName string
	isPK                            bool
}

// valueTypes lists the column types that can hold the value, so no probe fails
// on a cast: 3000000000 is never compared with an int4 column.
func valueTypes(value string) []string {
	types := []string{"text", "varchar", "bpchar"}
	if uuidValue.MatchString(value) {
		return append(types, "uuid")
	}
	if !integerValue.MatchString(value) || len(value) > 40 {
		return types
	}
	types = append(types, "numeric")
	for _, size := range []struct {
		name string
		bits int
	}{{"int8", 64}, {"int4", 32}, {"int2", 16}} {
		if _, err := strconv.ParseInt(value, 10, size.bits); err == nil {
			types = append(types, size.name)
		}
	}
	return types
}

// FindValue implements connector.ValueFinder. Only columns that an index starts
// with are asked, one row each, so no table is read through.
func (p *PostgresConnector) FindValue(ctx context.Context, value, name string) (*connector.ValueSearch, error) {
	if value == "" || strings.ContainsRune(value, 0) {
		return nil, fmt.Errorf("%w: value is required", connector.ErrBadRequest)
	}

	tx, err := p.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, normalizePostgresError(err)
	}
	// Rolling back must work after a cancel too, or the connection is lost to the pool.
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()

	columns, err := p.valueColumns(ctx, tx, valueTypes(value), name)
	if err != nil {
		return nil, normalizePostgresError(fmt.Errorf("failed to list indexed columns: %w", err))
	}
	search := &connector.ValueSearch{Matches: []connector.ValueMatch{}}
	if len(columns) > maxValueProbes {
		columns = columns[:maxValueProbes]
		search.Truncated = true
	}

	// With stale statistics the planner may still prefer to read a large table.
	if _, err := tx.Exec(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		return nil, normalizePostgresError(err)
	}
	for _, item := range columns {
		// typeName comes from the fixed list in valueTypes.
		query := fmt.Sprintf("SELECT EXISTS (SELECT 1 FROM %s WHERE %s = $1::text::%s)",
			pgx.Identifier{item.schema, item.table}.Sanitize(), pgx.Identifier{item.column}.Sanitize(), item.typeName)
		var found bool
		// Every query is a different one, so none is worth a prepared statement.
		if err := tx.QueryRow(ctx, query, pgx.QueryExecModeExec, value).Scan(&found); err != nil {
			return nil, normalizePostgresError(fmt.Errorf("failed to look in %s.%s: %w", item.schema, item.table, err))
		}
		search.Asked++
		if found {
			search.Matches = append(search.Matches, connector.ValueMatch{
				Object: item.schema + "." + item.table,
				Column: item.column,
				IsPK:   item.isPK,
			})
		}
	}
	return search, nil
}

func (p *PostgresConnector) valueColumns(ctx context.Context, tx pgx.Tx, types []string, name string) ([]valueColumn, error) {
	visibleSchemas := p.config.VisibleSchemas
	if visibleSchemas == nil {
		visibleSchemas = []string{}
	}
	// A partition is covered by its parent. A partial index does not hold every row.
	rows, err := tx.Query(ctx, `
		SELECT n.nspname, c.relname, a.attname, t.typname, bool_or(i.indisprimary AND i.indnkeyatts = 1) AS is_pk
		FROM pg_catalog.pg_index i
		JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
		JOIN pg_catalog.pg_am am ON am.oid = ic.relam
		JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
		JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
		JOIN pg_catalog.pg_namespace tn ON tn.oid = t.typnamespace
		WHERE i.indisvalid
		  AND i.indpred IS NULL
		  AND am.amname IN ('btree', 'hash')
		  AND c.relkind IN ('r', 'p', 'm')
		  AND NOT c.relispartition
		  AND tn.nspname = 'pg_catalog'
		  AND t.typname = ANY($1::text[])
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND n.nspname NOT LIKE 'pg\_%'
		  AND (cardinality($2::text[]) = 0 OR n.nspname = ANY($2::text[]))
		  AND has_schema_privilege(n.oid, 'USAGE')
		  AND has_column_privilege(c.oid, a.attnum, 'SELECT')
		GROUP BY n.nspname, c.relname, a.attname, t.typname
		ORDER BY ($3::text <> '' AND strpos(lower(c.relname || '.' || a.attname), lower($3::text)) > 0) DESC,
		         is_pk DESC, n.nspname, c.relname, a.attname
		LIMIT $4
	`, types, visibleSchemas, name, maxValueProbes+1)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (valueColumn, error) {
		var item valueColumn
		err := row.Scan(&item.schema, &item.table, &item.column, &item.typeName, &item.isPK)
		return item, err
	})
}
