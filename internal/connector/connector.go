package connector

import (
	"context"
	"encoding/json"
)

// Connector is the core interface that all data source connectors implement.
type Connector interface {
	Ping(ctx context.Context) error
	GetInfo(ctx context.Context) (*ConnInfo, error)
	ListObjects(ctx context.Context, path string) ([]Object, error)
	GetObjectInfo(ctx context.Context, object string) (*ObjectInfo, error)
	GetSchema(ctx context.Context, object string) (*Schema, error)
	GetData(ctx context.Context, object string, opts DataOpts) (*DataResult, error)
	Execute(ctx context.Context, command string) (*ExecResult, error)
	ExecuteBatch(ctx context.Context, commands []string) ([]ExecResult, error)
	Explain(ctx context.Context, query string) (*ExplainResult, error)
	Analyze(ctx context.Context, query string) (*ExplainResult, error)
	Completions(ctx context.Context, req CompletionRequest) ([]CompletionItem, error)
	Mutate(ctx context.Context, op MutateOp) (*MutateResult, error)
	MutateBulk(ctx context.Context, op BulkMutateOp) (*BulkMutateResult, error)
	DDL(ctx context.Context, op DDLOp) error
	Close() error
}

type ConnInfo struct {
	Version  string         `json:"version"`
	Database string         `json:"database"`
	Host     string         `json:"host"`
	Port     string         `json:"port"`
	Extra    map[string]any `json:"extra,omitempty"`
}

type Object struct {
	Name       string         `json:"name"`
	Type       string         `json:"type"`
	Schema     string         `json:"schema"`
	RowCount   int64          `json:"row_count"`
	ParentName string         `json:"parent_name,omitempty"`
	Path       string         `json:"path,omitempty"`
	TTLSeconds *int64         `json:"ttl_seconds,omitempty"`
	Meta       map[string]any `json:"meta,omitempty"`
}

// ObjectPageOpts selects one page of an incremental object listing.
// Cursor is an opaque token from a previous page ("" = first page).
// Node optionally pins the listing to a single cluster node.
// Match optionally narrows the page to names matching a glob, scoped to Path.
// Flat returns the page's objects as they are, without grouping them into
// namespaces — the caller builds whatever hierarchy it wants from the names, so
// one scan answers for the whole tree instead of one scan per level.
type ObjectPageOpts struct {
	Path   string
	Cursor string
	Node   string
	Match  string
	Flat   bool
}

type ObjectPage struct {
	Objects    []Object `json:"objects"`
	NextCursor string   `json:"next_cursor,omitempty"`
	Truncated  bool     `json:"truncated"`
}

// PagedObjectLister is an optional capability for connectors whose keyspace is
// too large to list in one shot (e.g. Redis). Connectors that implement it get
// cursor-based tree loading; others keep the plain ListObjects contract.
type PagedObjectLister interface {
	ListObjectsPage(ctx context.Context, opts ObjectPageOpts) (*ObjectPage, error)
}

// ServerStatsSection names one view of what a server is doing right now.
type ServerStatsSection string

const (
	// StatsActivity: running queries, what blocks what, and connections left
	// open inside a transaction.
	StatsActivity ServerStatsSection = "activity"
	// StatsStatements: the workload by cost, from pg_stat_statements.
	StatsStatements ServerStatsSection = "statements"
	// StatsTables: size, dead tuples and when autovacuum last ran.
	StatsTables ServerStatsSection = "tables"
	// StatsReplication: how far each replica is behind.
	StatsReplication ServerStatsSection = "replication"
	// StatsIndexes: indexes nothing has read, with what they cost to keep.
	StatsIndexes ServerStatsSection = "indexes"
	// StatsSequences: sequences approaching the ceiling of the column they feed.
	StatsSequences ServerStatsSection = "sequences"
)

// MarshalJSON always sends columns and rows as arrays. A failed or skipped
// statement leaves both nil, and null on the wire broke the console, which
// reads them as arrays: clicking a failed statement blanked the whole page.
func (r ExecResult) MarshalJSON() ([]byte, error) {
	type plain ExecResult
	out := plain(r)
	if out.Columns == nil {
		out.Columns = []string{}
	}
	if out.Rows == nil {
		out.Rows = [][]any{}
	}
	return json.Marshal(out)
}

// TxState is where a console session stands after a run.
type TxState string

const (
	// TxIdle: no transaction; the session went back to the pool.
	TxIdle TxState = "idle"
	// TxOpen: a transaction is open and the session stays with the console tab.
	TxOpen TxState = "open"
	// TxFailed: the open transaction hit an error; only ROLLBACK gets it out.
	TxFailed TxState = "failed"
	// TxLost: the connection dropped (a cancel closes it) while a transaction
	// was open, so the server rolled everything in it back.
	TxLost TxState = "lost"
	// TxExpired: the transaction sat idle past the session idle timeout and
	// was rolled back to free its locks and its pool connection.
	TxExpired TxState = "expired"
)

// SessionExecutor is an optional capability for connectors with server-side
// transactions. Statements run under a session id (one per SQL console tab):
// while that session has a transaction open it keeps its own connection, so a
// BEGIN in one run, any number of runs after it, and a COMMIT in a later run
// all reach the same server session. Outside a transaction the connection
// goes back to the pool after every run, exactly as Execute does.
type SessionExecutor interface {
	ExecuteInSession(ctx context.Context, sessionID, command string) (*ExecResult, TxState, error)
	ExecuteBatchInSession(ctx context.Context, sessionID string, commands []string) ([]ExecResult, TxState, error)
	SessionState(ctx context.Context, sessionID string) (TxState, error)
	// EndSession rolls back whatever the session left open and frees its connection.
	EndSession(ctx context.Context, sessionID string) error
}

// ServerStatsProvider is an optional capability for connectors that can report
// what the server itself is doing, as opposed to what is stored in it.
//
// Each section answers in the same shape the data grid already renders, so the
// screen showing them needs no per-section table code. A section the server
// cannot answer — an extension that is not installed, a role without the
// privilege to see other sessions — must come back as a plain error explaining
// which, not as an empty table that reads as "nothing is happening".
type ServerStatsProvider interface {
	ServerStats(ctx context.Context, section ServerStatsSection) (*DataResult, error)
}

// SQLCatalogColumn is one column of a table in the SQL catalog snapshot.
type SQLCatalogColumn struct {
	Name string `json:"name"`
	Type string `json:"type"`
}

// SQLCatalog is a schema → table → columns snapshot of a SQL database, used by
// editors for schema-aware autocomplete. Truncated is set when the database has
// more columns than the connector's cap and the snapshot is incomplete.
type SQLCatalog struct {
	Schemas       map[string]map[string][]SQLCatalogColumn `json:"schemas"`
	DefaultSchema string                                   `json:"default_schema,omitempty"`
	Truncated     bool                                     `json:"truncated,omitempty"`
}

// SQLCatalogProvider is an optional capability for connectors that can expose
// a full SQL schema catalog (currently Postgres only).
type SQLCatalogProvider interface {
	SQLCatalog(ctx context.Context) (*SQLCatalog, error)
}

// KafkaProduceMessage is one already-expanded message to publish. Loop/multi
// template expansion happens client-side; the backend just publishes the batch.
type KafkaProduceMessage struct {
	Key     string            `json:"key,omitempty"`
	Value   string            `json:"value"`
	Headers map[string]string `json:"headers,omitempty"`
}

// KafkaProduceRequest publishes a batch to one topic. Partition pins all
// messages to a single partition; nil uses the default key-hash partitioner.
type KafkaProduceRequest struct {
	Topic     string                `json:"topic"`
	Partition *int32                `json:"partition,omitempty"`
	Messages  []KafkaProduceMessage `json:"messages"`
}

type KafkaProduceResult struct {
	Produced   int            `json:"produced"`
	Failed     int            `json:"failed"`
	Errors     []string       `json:"errors,omitempty"`
	Partitions map[string]int `json:"partitions,omitempty"`
}

// KafkaProducer is an optional capability for connectors that can publish
// messages (Kafka). The API exposes it via POST /produce.
type KafkaProducer interface {
	Produce(ctx context.Context, req KafkaProduceRequest) (*KafkaProduceResult, error)
}

// DDLSourceProvider is an optional capability for connectors that can show the
// statement that would recreate an object (Postgres tables and views). The API
// exposes it via GET /objects/{name}/ddl.
type DDLSourceProvider interface {
	ObjectDDL(ctx context.Context, object string) (string, error)
}

// ValueMatch is a column that holds a value.
type ValueMatch struct {
	Object string `json:"object"`
	Column string `json:"column"`
	IsPK   bool   `json:"is_pk"`
}

// ValueSearch is what FindValue learned. Asked counts the columns looked in;
// Truncated means there were more of them than one search asks.
type ValueSearch struct {
	Matches   []ValueMatch `json:"matches"`
	Asked     int          `json:"asked"`
	Truncated bool         `json:"truncated"`
}

// ValueFinder is an optional capability for connectors that can say where a
// value is stored without reading whole tables (Postgres, through its indexes).
// name is what the value identifies, such as "user": places named so go first.
// The API exposes it via GET /find-value.
type ValueFinder interface {
	FindValue(ctx context.Context, value, name string) (*ValueSearch, error)
}

// ForeignKey is one foreign key of a database: Columns of Table point to
// RefColumns of RefTable, in the order of the key.
type ForeignKey struct {
	Name       string   `json:"name"`
	Table      string   `json:"table"`
	Columns    []string `json:"columns"`
	RefTable   string   `json:"ref_table"`
	RefColumns []string `json:"ref_columns"`
}

// ForeignKeyLister is an optional capability for connectors whose objects
// reference one another (Postgres). The API exposes it via GET /foreign-keys.
type ForeignKeyLister interface {
	ForeignKeys(ctx context.Context) ([]ForeignKey, error)
}

// KafkaOffsetResetRequest moves a consumer group's committed offsets for every
// partition of one topic. Mode is "earliest", "latest" or "timestamp"; for the
// last, Timestamp (unix ms) picks the first record at or after that instant.
type KafkaOffsetResetRequest struct {
	Group     string `json:"group"`
	Topic     string `json:"topic"`
	Mode      string `json:"mode"`
	Timestamp int64  `json:"timestamp,omitempty"`
}

type KafkaPartitionOffset struct {
	Partition int32 `json:"partition"`
	Offset    int64 `json:"offset"`
}

type KafkaOffsetResetResult struct {
	Partitions []KafkaPartitionOffset `json:"partitions"`
}

// KafkaOffsetResetter is an optional capability for connectors that can rewind
// or fast-forward a consumer group (Kafka). The API exposes it via
// POST /consumer-groups/reset.
type KafkaOffsetResetter interface {
	ResetGroupOffsets(ctx context.Context, req KafkaOffsetResetRequest) (*KafkaOffsetResetResult, error)
}

// KafkaFieldExporter is an optional capability for connectors that can stream
// chosen JSON fields of a topic's messages (Kafka). The API exposes it via
// GET /objects/{name}/fields.csv. filters take the same shape as GetData's;
// emit receives one row of cells per message that has at least one field.
// decoder, when set, reads values in the topic's binary format, as in DataOpts.
// progress, when set, reports offsets read against the total in range: once
// with read 0 before the first fetch, then after every fetch, ending at total.
type KafkaFieldExporter interface {
	ExportFields(
		ctx context.Context,
		topic string,
		fields []string,
		filters []FilterExpr,
		decoder PayloadDecoder,
		emit func(cells []string) error,
		progress func(read, total int64),
	) error
}

type ObjectInfo struct {
	Name       string   `json:"name"`
	Schema     string   `json:"schema"`
	ObjectType string   `json:"object_type"`
	OwnerTable string   `json:"owner_table,omitempty"`
	Columns    []string `json:"columns,omitempty"`
	Method     string   `json:"method,omitempty"`
	IsUnique   bool     `json:"is_unique"`
	Predicate  *string  `json:"predicate,omitempty"`
	Definition string   `json:"definition,omitempty"`
}

type Schema struct {
	ObjectType   string         `json:"object_type,omitempty"`
	Columns      []ColumnMeta   `json:"columns"`
	ReferencedBy []FKRef        `json:"referenced_by,omitempty"`
	Meta         map[string]any `json:"meta,omitempty"`
}

type FKRef struct {
	Table     string `json:"table"`
	Column    string `json:"column"`
	RefColumn string `json:"ref_column"`
}

type ColumnMeta struct {
	Name     string  `json:"name"`
	DataType string  `json:"data_type"`
	Nullable bool    `json:"nullable"`
	Default  *string `json:"default,omitempty"`
	IsPK     bool    `json:"is_pk"`
	IsFK     bool    `json:"is_fk"`
	FKTable  string  `json:"fk_table,omitempty"`
	FKColumn string  `json:"fk_column,omitempty"`
	Editable bool    `json:"editable,omitempty"`
}

type DataOpts struct {
	Offset   int          `json:"offset"`
	Limit    int          `json:"limit"`
	OrderBy  string       `json:"order_by"`
	OrderDir string       `json:"order_dir"`
	Filters  []FilterExpr `json:"filters"`
	// ValueDecoder reads Kafka values in the topic's binary format; nil when
	// the topic has none attached.
	ValueDecoder PayloadDecoder `json:"-"`
}

// SchemaRegistryChecker is implemented by connectors with a Schema Registry to
// check. The connection Test calls it; health checks do not.
type SchemaRegistryChecker interface {
	CheckSchemaRegistry(ctx context.Context) error
}

// PayloadDecoder turns a binary Kafka value, such as protobuf read with the
// .proto contract attached to the topic, into JSON. ok is false when the value
// is not of that type; it is then shown as it would be without the decoder.
type PayloadDecoder interface {
	Decode(value []byte) (json string, ok bool)
}

type FilterExpr struct {
	Column string `json:"column"`
	Op     string `json:"op"`
	Value  string `json:"value"`
}

type DataResult struct {
	Columns []ColumnMeta     `json:"columns"`
	Rows    []map[string]any `json:"rows"`
	Total   int64            `json:"total"`
	HasMore bool             `json:"has_more"`
	Meta    map[string]any   `json:"meta,omitempty"`
}

type MutateOp struct {
	Type   string         `json:"type"`
	Object string         `json:"object"`
	Schema string         `json:"schema"`
	Where  map[string]any `json:"where"`
	Data   map[string]any `json:"data"`
}

type DDLOp struct {
	Type   string         `json:"type"`
	Schema string         `json:"schema"`
	Object string         `json:"object"`
	Params map[string]any `json:"params"`
}

// ColumnSource is the origin table/column of a SQL result column, when it maps
// to a real table column (not an expression/aggregate).
type ColumnSource struct {
	Table  string `json:"table"` // schema.table
	Column string `json:"column"`
}

type ExecResult struct {
	Columns       []string        `json:"columns"`
	ColumnTypes   []string        `json:"column_types,omitempty"`
	Rows          [][]any         `json:"rows"`
	RowsAffected  int64           `json:"rows_affected"`
	Statement     string          `json:"statement,omitempty"`
	Error         string          `json:"error,omitempty"`
	DurationMs    int64           `json:"duration_ms"`
	RowsReturned  int             `json:"rows_returned"`
	RowReturning  bool            `json:"row_returning,omitempty"` // statement produced a result set (even with zero columns/rows)
	Truncated     bool            `json:"truncated,omitempty"`
	AppliedLimit  int             `json:"applied_limit,omitempty"`
	ColumnSources []*ColumnSource `json:"column_sources,omitempty"` // aligned to Columns; nil for expressions
	Skipped       bool            `json:"skipped,omitempty"`
	Canceled      bool            `json:"canceled,omitempty"` // stopped by an explicit Cancel, not a failure
	// Transaction is the console session's state after a run in a session
	// (SessionExecutor); empty for runs outside one.
	Transaction TxState `json:"transaction,omitempty"`
}

type MutateResult struct {
	RowsAffected int64 `json:"rows_affected"`
	Row          []any `json:"row,omitempty"`
}

type BulkMutateOp struct {
	Schema     string     `json:"schema"`
	Object     string     `json:"object"`
	Operations []MutateOp `json:"operations"`
	Pattern    string     `json:"pattern,omitempty"`
	Preview    bool       `json:"preview,omitempty"`
	Execute    bool       `json:"execute,omitempty"`
	ConfirmAll bool       `json:"confirm_all,omitempty"`
	BatchSize  int        `json:"batch_size,omitempty"`
}

type BulkMutateResult struct {
	Applied      int    `json:"applied"`
	RowsAffected int64  `json:"rows_affected"`
	Message      string `json:"message"`
}

type ExplainNode struct {
	NodeType         string        `json:"node_type"`
	RelationName     string        `json:"relation_name,omitempty"`
	Alias            string        `json:"alias,omitempty"`
	StartupCost      float64       `json:"startup_cost"`
	TotalCost        float64       `json:"total_cost"`
	PlanRows         int64         `json:"plan_rows"`
	ActualRows       float64       `json:"actual_rows"`
	ActualTimeMs     float64       `json:"actual_time_ms"`
	SharedHitBlocks  int64         `json:"shared_hit_blocks"`
	SharedReadBlocks int64         `json:"shared_read_blocks"`
	IsBottleneck     bool          `json:"is_bottleneck,omitempty"`
	Children         []ExplainNode `json:"children,omitempty"`
}

type ExplainResult struct {
	Plan       ExplainNode `json:"plan"`
	DurationMs int64       `json:"duration_ms"`
	Mode       string      `json:"mode"`
}

type CompletionRequest struct {
	Prefix  string `json:"prefix"`
	Context string `json:"context"`
	Table   string `json:"table,omitempty"`
}

type CompletionItem struct {
	Label  string `json:"label"`
	Type   string `json:"type"`
	Detail string `json:"detail,omitempty"`
}

type HistoryEntry struct {
	ID           string `json:"id"`
	Command      string `json:"command"`
	DurationMs   int64  `json:"duration_ms"`
	RowsReturned int    `json:"rows_returned"`
	RowsAffected int64  `json:"rows_affected"`
	Error        string `json:"error,omitempty"`
	ExecutedAt   string `json:"executed_at"`
	Canceled     bool   `json:"canceled,omitempty"` // stopped by an explicit Cancel, not a failure
}

// KeyExport is one object packaged so another connection of the same kind can
// recreate it.
//
// Two representations, because two things can be forbidden independently. Dump
// is the source's serialized form — exact, atomic, and the preferred one. Writes
// is the same object as ordinary write commands, for a destination that will not
// run RESTORE. A source that cannot DUMP fills Writes instead; a destination
// that cannot RESTORE asks for a second export that has them.
//
// Writes carry the object name at index 1 by construction, which is where every
// Redis write command puts its key. The importer rewrites that one argument, so
// the same export can land under any name.
type KeyExport struct {
	Type   string
	TTLMs  int64
	Dump   string
	Writes [][]any
}

// KeyCopier moves a single object between two connections of the same kind.
// Implemented by connectors where that is meaningful; the API asks for it with a
// type assertion rather than widening Connector, since "copy this key over
// there" has no sensible reading for a Postgres table or a Kafka topic.
type KeyCopier interface {
	// ExportKey reads the object. With plain set, the serialized form is skipped
	// and ordinary write commands are produced instead.
	ExportKey(ctx context.Context, key string, plain bool) (*KeyExport, error)
	ImportKey(ctx context.Context, key string, export *KeyExport) error
	// ExportDocument renders the object for a human to paste elsewhere. Reads
	// only, so it stays available on a read-only connection.
	ExportDocument(ctx context.Context, key string) (map[string]any, error)
}
