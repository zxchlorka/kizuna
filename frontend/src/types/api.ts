export type ConnectionType = 'postgres' | 'redis' | 'kafka'
export type RedisMode = 'standalone' | 'cluster' | 'sentinel'
// Dragonfly speaks the Redis protocol; the flavor only changes how the connection looks.
export type RedisFlavor = 'redis' | 'dragonfly'

export interface KafkaConfig {
  brokers: string[]
  sasl_mechanism?: string
  tls_enabled?: boolean
  tls_ca_pem?: string
  // The server never sends the password back; blank on edit keeps it.
  schema_registry?: { url: string; username?: string; password?: string }
}
export type PostgresSSLMode = 'disable' | 'prefer' | 'require' | 'verify-ca' | 'verify-full'

export interface PostgresConfig {
  ssl_mode?: PostgresSSLMode
  ssl_root_cert?: string
  ssl_client_cert?: string
  // Write-only: the server never sends the key back, so an empty value on an
  // edit means "keep the stored one".
  ssl_client_key?: string
  ssl_server_name?: string
}

export interface RedisConfig {
  mode?: RedisMode
  flavor?: RedisFlavor
  address?: string
  addresses?: string[]
  sentinel_addrs?: string[]
  master_name?: string
  separator?: string
  database?: number
  username?: string
  tls_enabled?: boolean
}

export type RedisObjectType =
  | 'redis_string'
  | 'redis_hash'
  | 'redis_list'
  | 'redis_set'
  | 'redis_zset'
  | 'redis_stream'
  | 'redis_json'

export type KafkaObjectType = 'kafka_topic' | 'kafka_partition' | 'kafka_consumer_group'

export type ObjectType = 'table' | 'view' | 'index' | 'namespace' | RedisObjectType | KafkaObjectType
export type ObjectItemType = ObjectType | 'schema'

export interface Connection {
  id: string
  name: string
  type: ConnectionType
  host?: string
  port?: number
  database?: string | number
  username?: string
  password?: string
  mode?: RedisMode
  separator?: string
  tlsEnabled?: boolean
  masterName?: string
  clusterAddresses?: string[]
  sentinelAddresses?: string[]
  postgres_config?: PostgresConfig
  redis_config?: RedisConfig
  kafka_config?: KafkaConfig
  tags?: string[]
  read_only?: boolean
  // Folder on the connection list; absent at top level.
  folder_id?: string
  // Order inside the folder, from 1; absent until arranged (sorts last).
  position?: number
  visible_schemas: string[] | null
}

export interface Folder {
  id: string
  name: string
  // Absent at top level.
  parent_id?: string
  // Order among sibling folders, from 1.
  position?: number
}

export interface PostgresConnectionInput {
  name: string
  type: 'postgres'
  host: string
  port: number
  database: string
  username: string
  password: string
  tags: string[]
  read_only?: boolean
  visible_schemas?: string[] | null
  postgres_config?: PostgresConfig
}

export interface RedisConnectionInput {
  name: string
  type: 'redis'
  host: string
  port: number
  database: string
  username: string
  password: string
  tags: string[]
  read_only?: boolean
  redis_config: RedisConfig
}

export interface KafkaProduceMessage {
  key?: string
  value: string
  headers?: Record<string, string>
}

export interface KafkaProduceRequest {
  topic: string
  partition?: number | null
  messages: KafkaProduceMessage[]
}

export interface KafkaProduceResult {
  produced: number
  failed: number
  errors?: string[]
  partitions?: Record<string, number>
}

export type KafkaOffsetResetMode = 'earliest' | 'latest' | 'timestamp'

export interface KafkaOffsetResetRequest {
  group: string
  topic: string
  mode: KafkaOffsetResetMode
  // Unix ms, only for mode 'timestamp'.
  timestamp?: number
}

export interface KafkaOffsetResetResult {
  partitions: { partition: number; offset: number }[]
}

export interface KafkaConnectionInput {
  name: string
  type: 'kafka'
  host: string
  port: number
  database: string
  username: string
  password: string
  tags: string[]
  read_only?: boolean
  kafka_config: KafkaConfig
}

export type ConnectionInput = PostgresConnectionInput | RedisConnectionInput | KafkaConnectionInput

export interface TestResult {
  ok: boolean
  error?: string
  latency_ms: number
}

export interface ObjectItem {
  name: string
  type: ObjectItemType
  schema: string
  row_count: number
  parent_name?: string
  path?: string
  ttl_seconds?: number
  meta?: Record<string, unknown>
}

export interface ObjectPageResponse {
  objects: ObjectItem[]
  next_cursor?: string
  truncated: boolean
}

export interface ObjectInfo {
  name: string
  schema: string
  object_type: ObjectType
  owner_table?: string
  columns: string[]
  method?: string
  is_unique: boolean
  predicate?: string | null
  definition: string
}

export interface ColumnMeta {
  name: string
  data_type: string
  nullable: boolean
  default: string | null
  is_pk: boolean
  is_fk: boolean
  fk_table: string
  fk_column: string
  editable?: boolean
}

/** One foreign key of a database, from GET /foreign-keys. */
export interface ForeignKey {
  name: string
  table: string
  columns: string[]
  ref_table: string
  ref_columns: string[]
}

export interface FKRef {
  table: string
  column: string
  ref_column: string
}

export interface Schema {
  object_type?: ObjectType
  columns: ColumnMeta[]
  referenced_by: FKRef[]
  meta?: Record<string, unknown>
}

export type TableRow = Record<string, unknown>

export interface DataResult {
  columns: ColumnMeta[]
  rows: TableRow[]
  total: number
  has_more: boolean
  meta?: Record<string, unknown>
}

export interface ColumnSource {
  table: string
  column: string
}

// Where a SQL console tab's server session stands after a run: 'open' keeps the
// tab on its own connection until COMMIT or ROLLBACK, 'failed' needs ROLLBACK,
// 'lost' means the connection dropped and the server rolled the transaction back.
export type TxState = 'idle' | 'open' | 'failed' | 'lost' | 'expired'

export interface ExecResult {
  columns: string[]
  column_types?: string[]
  rows: unknown[][]
  rows_affected: number
  statement?: string
  error?: string
  duration_ms: number
  rows_returned: number
  row_returning?: boolean
  truncated?: boolean
  applied_limit?: number
  column_sources?: (ColumnSource | null)[]
  // Only on single-statement runs made in a console session.
  transaction?: TxState
  skipped?: boolean
  canceled?: boolean
}

export interface SqlCatalogColumn {
  name: string
  type: string
}

export interface SqlCatalog {
  schemas: Record<string, Record<string, SqlCatalogColumn[]>>
  default_schema?: string
  truncated?: boolean
}

export interface ExecuteMultiResponse {
  results: ExecResult[]
  transaction?: TxState
}

export interface ExplainNode {
  node_type: string
  relation_name?: string
  alias?: string
  startup_cost: number
  total_cost: number
  plan_rows: number
  actual_rows: number
  actual_time_ms: number
  shared_hit_blocks: number
  shared_read_blocks: number
  is_bottleneck?: boolean
  children?: ExplainNode[]
}

export interface ExplainResult {
  plan: ExplainNode
  duration_ms: number
  mode: 'explain' | 'analyze'
}

export interface CompletionItem {
  label: string
  type: 'table' | 'column' | 'function' | 'keyword' | 'command' | 'key'
  detail?: string
}

export interface HistoryEntry {
  id: string
  command: string
  duration_ms: number
  rows_returned: number
  rows_affected: number
  error?: string
  executed_at: string
  canceled?: boolean
}

export interface DataOpts {
  offset: number
  limit: number
  order_by: string
  order_dir: 'asc' | 'desc'
  filters: FilterExpr[]
}

export interface FilterExpr {
  column: string
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'contains' | 'is_null' | 'is_not_null'
  value: string
}

export interface MutateOp {
  // 'copy' duplicates a key under a new name and 'rename' moves it to one;
  // both are Redis only.
  type: 'insert' | 'update' | 'delete' | 'copy' | 'rename'
  schema: string
  object: string
  where?: Record<string, unknown>
  data?: Record<string, unknown>
}

export interface BulkMutateOp {
  schema: string
  object: string
  operations: MutateOp[]
  pattern?: string
  preview?: boolean
  execute?: boolean
  confirm_all?: boolean
  batch_size?: number
}

export interface BulkMutateResult {
  applied: number
  rows_affected: number
  message: string
}

export type DDLType =
  | 'create_table'
  | 'drop_table'
  | 'add_column'
  | 'drop_column'
  | 'create_index'
  | 'drop_index'

export interface DDLColumnInput {
  name: string
  type: string
  nullable: boolean
  primary_key: boolean
  default?: unknown
}

export interface DDLOp {
  type: DDLType
  schema: string
  object: string
  params: Record<string, unknown>
}

export type LinkKind = 'kafka' | 'redis' | 'postgres'
export type LinkTargetKind = LinkKind
export type RedisExtract = 'value_field' | 'key_capture' | 'string_value' | 'member' | 'selection'

/** The key to open when key_field holds `value`. One * for the id, {field} for a field beside it. */
/** Which indexed columns of a database hold a value. */
export interface ValueSearch {
  matches: { object: string; column: string; is_pk: boolean }[]
  asked: number
  truncated: boolean
}

export interface KeyCase {
  value: string
  pattern: string
}

export interface LinkRecord {
  id: string
  name?: string
  source_conn_id: string
  source_kind: LinkKind
  source_scope: string
  source_field?: string
  source_extract?: RedisExtract
  target_conn_id: string
  target_kind: LinkTargetKind
  target_topic?: string
  target_field?: string
  key_pattern?: string
  /** The key depends on this field of the message: key_cases replace key_pattern. */
  key_field?: string
  key_cases?: KeyCase[]
  table?: string
  column?: string
}

export type LinkInput = Omit<LinkRecord, 'id'>

// GET /api/connections/:id/info. Extra is connector-specific: everything past
// the four common fields is whatever that source reports about itself, so it is
// read defensively rather than typed per connector.
export interface ConnectionInfo {
  version: string
  database: string
  host: string
  port: string
  extra?: Record<string, unknown>
}
