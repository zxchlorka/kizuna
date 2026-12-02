package handlers

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/zxchlorka/kizuna/internal/config"
	"github.com/zxchlorka/kizuna/internal/connector"
)

type ConnectionsHandler struct {
	cfg     *config.AppConfig
	manager *connector.ConnectionManager
}

type connectionRequest struct {
	ID             string                 `json:"id"`
	Name           string                 `json:"name"`
	Type           string                 `json:"type"`
	Host           string                 `json:"host"`
	Port           int                    `json:"port"`
	Database       string                 `json:"database"`
	Username       string                 `json:"username"`
	Tags           []string               `json:"tags"`
	Password       string                 `json:"password"`
	VisibleSchemas []string               `json:"visible_schemas"`
	ReadOnly       bool                   `json:"read_only"`
	PostgresConfig *config.PostgresConfig `json:"postgres_config"`
	RedisConfig    *config.RedisConfig    `json:"redis_config"`
	KafkaConfig    *config.KafkaConfig    `json:"kafka_config"`
}

type connectionResponse struct {
	ID               string                 `json:"id"`
	Name             string                 `json:"name"`
	Type             string                 `json:"type"`
	Host             string                 `json:"host"`
	Port             int                    `json:"port"`
	Database         string                 `json:"database"`
	Username         string                 `json:"username"`
	Tags             []string               `json:"tags,omitempty"`
	VisibleSchemas   []string               `json:"visible_schemas"`
	ReadOnly         bool                   `json:"read_only"`
	FolderID         string                 `json:"folder_id,omitempty"`
	Position         int                    `json:"position,omitempty"`
	PostgresConfig   *config.PostgresConfig `json:"postgres_config,omitempty"`
	RedisConfig      *config.RedisConfig    `json:"redis_config,omitempty"`
	KafkaConfig      *config.KafkaConfig    `json:"kafka_config,omitempty"`
	Mode             config.RedisMode       `json:"mode,omitempty"`
	Separator        string                 `json:"separator,omitempty"`
	TLSEnabled       bool                   `json:"tlsEnabled,omitempty"`
	MasterName       string                 `json:"masterName,omitempty"`
	ClusterAddresses []string               `json:"clusterAddresses,omitempty"`
	SentinelAddrs    []string               `json:"sentinelAddresses,omitempty"`
}

func NewConnectionsHandler(cfg *config.AppConfig, manager *connector.ConnectionManager) *ConnectionsHandler {
	return &ConnectionsHandler{cfg: cfg, manager: manager}
}

func (h *ConnectionsHandler) List(w http.ResponseWriter, r *http.Request) {
	conns := h.cfg.GetConnections()

	result := make([]connectionResponse, len(conns))
	for i, c := range conns {
		result[i] = buildConnectionResponse(c)
	}

	writeJSON(w, http.StatusOK, result)
}

func (h *ConnectionsHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req connectionRequest
	if !decodeJSON(w, r, &req) {
		return
	}

	if err := validateConnectionRequest(req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// Encrypt password
	encPassword := ""
	if req.Password != "" {
		encrypted, err := config.Encrypt(h.cfg.EncryptionKey, req.Password)
		if err != nil {
			slog.Error("failed to encrypt password", "error", err)
			writeError(w, http.StatusInternalServerError, "failed to encrypt password")
			return
		}
		encPassword = encrypted
	}

	if err := h.prepareClientKey(req.PostgresConfig, ""); err != nil {
		slog.Error("failed to encrypt ssl client key", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to encrypt ssl client key")
		return
	}
	if err := h.prepareRegistryPassword(req.KafkaConfig, ""); err != nil {
		slog.Error("failed to encrypt schema registry password", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to encrypt schema registry password")
		return
	}

	// Generate UUID
	id := generateID()

	conn := buildConnectionConfig(req, encPassword)
	conn.ID = id

	h.cfg.AddConnection(conn)

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	writeJSON(w, http.StatusCreated, buildConnectionResponse(conn))
}

func (h *ConnectionsHandler) TestConfig(w http.ResponseWriter, r *http.Request) {
	var req connectionRequest
	if !decodeJSON(w, r, &req) {
		return
	}

	if err := validateConnectionRequest(req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	password := req.Password
	if password == "" && req.ID != "" {
		existing, ok := h.cfg.GetConnection(req.ID)
		if !ok {
			writeError(w, http.StatusNotFound, "connection not found")
			return
		}
		password = existing.Password
	} else if password != "" {
		encrypted, err := config.Encrypt(h.cfg.EncryptionKey, password)
		if err != nil {
			slog.Error("failed to encrypt transient password", "error", err)
			writeError(w, http.StatusInternalServerError, "failed to encrypt password")
			return
		}
		password = encrypted
	}

	if err := h.prepareClientKey(req.PostgresConfig, h.storedClientKey(req.ID)); err != nil {
		slog.Error("failed to encrypt ssl client key", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to encrypt ssl client key")
		return
	}
	if err := h.prepareRegistryPassword(req.KafkaConfig, h.storedRegistryPassword(req.ID)); err != nil {
		slog.Error("failed to encrypt schema registry password", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to encrypt schema registry password")
		return
	}

	cfg := buildConnectionConfig(req, password)

	start := time.Now()
	if err := h.testTransientConnection(r.Context(), cfg); err != nil {
		writeConnectorError(w, err)
		return
	}

	latency := time.Since(start).Milliseconds()
	logSlowConnectionCheck("test-config", req.Type, req.Host, req.Database, latency)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"latency_ms": latency,
	})
}

func (h *ConnectionsHandler) Update(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	existing, ok := h.cfg.GetConnection(id)
	if !ok {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}

	var req struct {
		Name           *string                `json:"name"`
		Type           *string                `json:"type"`
		Host           *string                `json:"host"`
		Port           *int                   `json:"port"`
		Database       *string                `json:"database"`
		Username       *string                `json:"username"`
		Tags           *[]string              `json:"tags"`
		Password       *string                `json:"password"`
		ReadOnly       *bool                  `json:"read_only"`
		PostgresConfig *config.PostgresConfig `json:"postgres_config"`
		RedisConfig    *config.RedisConfig    `json:"redis_config"`
		KafkaConfig    *config.KafkaConfig    `json:"kafka_config"`
	}

	if !decodeJSON(w, r, &req) {
		return
	}

	if req.Name != nil {
		existing.Name = *req.Name
	}
	if req.Type != nil {
		existing.Type = *req.Type
	}
	if req.Host != nil {
		existing.Host = *req.Host
	}
	if req.Port != nil {
		existing.Port = *req.Port
	}
	if req.Database != nil {
		existing.Database = *req.Database
	}
	if req.Username != nil {
		existing.Username = *req.Username
	}
	if req.Tags != nil {
		existing.Tags = normalizeTags(*req.Tags)
	}
	if req.Password != nil && *req.Password != "" {
		encrypted, err := config.Encrypt(h.cfg.EncryptionKey, *req.Password)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt password")
			return
		}
		existing.Password = encrypted
	}
	if req.PostgresConfig != nil {
		incoming := req.PostgresConfig.Clone()
		storedKey := ""
		storedCert := ""
		if existing.PostgresConfig != nil {
			storedKey = existing.PostgresConfig.SSLClientKey
			storedCert = existing.PostgresConfig.SSLClientCert
		}
		// A replaced certificate cannot be paired with the key kept from the old
		// one — the handshake would fail later with a mismatch nobody can place.
		if incoming.SSLClientCert != "" && incoming.SSLClientCert != storedCert && incoming.SSLClientKey == "" {
			writeError(w, http.StatusBadRequest, "a new ssl client certificate must be sent with its private key")
			return
		}
		if err := h.prepareClientKey(incoming, storedKey); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt ssl client key")
			return
		}
		normalized := incoming.Normalize()
		existing.PostgresConfig = &normalized
	}
	if req.RedisConfig != nil {
		existing.RedisConfig = req.RedisConfig.Clone()
		if existing.RedisConfig != nil {
			normalized := existing.RedisConfig.Normalize()
			existing.RedisConfig = &normalized
		}
	}
	if req.ReadOnly != nil {
		existing.ReadOnly = *req.ReadOnly
	}
	if req.KafkaConfig != nil {
		incoming := req.KafkaConfig.Clone()
		if err := h.prepareRegistryPassword(incoming, h.storedRegistryPassword(id)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encrypt schema registry password")
			return
		}
		normalized := incoming.Normalize()
		existing.KafkaConfig = &normalized
	}
	if existing.Type != "postgres" {
		existing.PostgresConfig = nil
	}
	if existing.Type != "redis" {
		existing.RedisConfig = nil
	}
	if existing.Type != "kafka" {
		existing.KafkaConfig = nil
	}

	h.cfg.UpdateConnection(id, existing)

	// Remove cached connector so it reconnects with new config
	h.manager.RemoveWithDatabases(id)

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	writeJSON(w, http.StatusOK, buildConnectionResponse(existing))
}

func (h *ConnectionsHandler) UpdateVisibleSchemas(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	existing, ok := h.cfg.GetConnection(id)
	if !ok {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}

	var req struct {
		VisibleSchemas []string `json:"visible_schemas"`
	}

	if !decodeJSON(w, r, &req) {
		return
	}

	existing.VisibleSchemas = normalizeVisibleSchemas(req.VisibleSchemas)
	h.cfg.UpdateConnection(id, existing)

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"id":              existing.ID,
		"visible_schemas": existing.VisibleSchemas,
	})
}

// UpdateFolder moves a connection into a folder ("" = top level). Kept apart
// from Update so a drag on the connection list never touches credentials.
func (h *ConnectionsHandler) UpdateFolder(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	var req struct {
		FolderID string `json:"folder_id"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}

	if err := h.cfg.SetConnectionFolder(id, req.FolderID); err != nil {
		writeFolderError(w, err)
		return
	}

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"id": id, "folder_id": req.FolderID})
}

// Arrange sets the order of a folder's connections ("" = top level); a
// connection dragged in from elsewhere moves into the folder on the way.
func (h *ConnectionsHandler) Arrange(w http.ResponseWriter, r *http.Request) {
	var req struct {
		FolderID      string   `json:"folder_id"`
		ConnectionIDs []string `json:"connection_ids"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if len(req.ConnectionIDs) == 0 {
		writeError(w, http.StatusBadRequest, "connection_ids are required")
		return
	}

	if err := h.cfg.ArrangeConnections(req.FolderID, req.ConnectionIDs); err != nil {
		writeFolderError(w, err)
		return
	}

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (h *ConnectionsHandler) Delete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	// Cascade: a link whose source or target connection is gone can never resolve,
	// so it is removed in the same config mutation. Without this the link stayed in
	// config.json forever and came back on every restart. The connection and what
	// went with it stay in the trash, so a restore can bring them back.
	removed, removedLinkIDs := h.cfg.TrashConnection(id, time.Now())
	if !removed {
		writeError(w, http.StatusNotFound, "connection not found")
		return
	}

	h.manager.RemoveWithDatabases(id)

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}

	// Count only — link scopes/patterns can carry business identifiers, so the
	// values themselves are deliberately not logged.
	slog.Info("connection deleted", "connection_id", id, "removed_links", len(removedLinkIDs))

	w.WriteHeader(http.StatusNoContent)
}

func (h *ConnectionsHandler) Test(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	start := time.Now()

	pingCtx, pingCancel := context.WithTimeout(r.Context(), connectionAcquireTimeout)
	defer pingCancel()

	if err := h.manager.Check(pingCtx, id); err != nil {
		writeConnectorError(w, err)
		return
	}

	latency := time.Since(start).Milliseconds()
	connCfg, _ := h.cfg.ResolveConnection(id)
	logSlowConnectionCheck("test", connCfg.Type, connCfg.Host, connCfg.Database, latency)

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "latency_ms": latency})
}

func (h *ConnectionsHandler) Info(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	c, cancel, err := getConnector(r.Context(), h.manager, id)
	if err != nil {
		writeConnectorError(w, err)
		return
	}
	defer cancel()

	info, err := c.GetInfo(r.Context())
	if err != nil {
		writeConnectorError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, info)
}

// ServerStats reports what the server itself is doing. Only connectors that can
// answer implement the capability; the rest say so rather than returning an
// empty result that reads as "nothing to report".
func (h *ConnectionsHandler) ServerStats(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	section := connector.ServerStatsSection(r.URL.Query().Get("section"))
	if section == "" {
		writeError(w, http.StatusBadRequest, "section is required")
		return
	}

	c, cancel, err := getConnector(r.Context(), h.manager, id)
	if err != nil {
		writeConnectorError(w, err)
		return
	}
	defer cancel()

	provider, ok := c.(connector.ServerStatsProvider)
	if !ok {
		writeError(w, http.StatusBadRequest, "server statistics are not available for this connection type")
		return
	}

	result, err := provider.ServerStats(r.Context(), section)
	if err != nil {
		writeConnectorError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, result)
}

func generateID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func normalizeTags(tags []string) []string {
	if len(tags) == 0 {
		return nil
	}

	seen := make(map[string]struct{}, len(tags))
	out := make([]string, 0, len(tags))
	for _, tag := range tags {
		normalized := strings.ToLower(strings.TrimSpace(tag))
		if normalized == "" {
			continue
		}
		if _, ok := seen[normalized]; ok {
			continue
		}
		seen[normalized] = struct{}{}
		out = append(out, normalized)
	}
	slices.Sort(out)
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeVisibleSchemas(schemas []string) []string {
	if len(schemas) == 0 {
		return nil
	}

	seen := make(map[string]struct{}, len(schemas))
	out := make([]string, 0, len(schemas))
	for _, schema := range schemas {
		normalized := strings.TrimSpace(schema)
		if normalized == "" {
			continue
		}
		if _, ok := seen[normalized]; ok {
			continue
		}
		seen[normalized] = struct{}{}
		out = append(out, normalized)
	}
	slices.Sort(out)
	if len(out) == 0 {
		return nil
	}
	return out
}

func (h *ConnectionsHandler) testTransientConnection(ctx context.Context, cfg config.ConnectionConfig) error {
	factory, ok := h.managerFactory(cfg.Type)
	if !ok {
		return fmt.Errorf("unsupported connection type: %s", cfg.Type)
	}

	timeoutCtx, cancel := context.WithTimeout(ctx, connectionAcquireTimeout)
	defer cancel()

	conn, err := factory(timeoutCtx, cfg, h.cfg.EncryptionKey)
	if err != nil {
		return err
	}
	defer conn.Close()

	if checker, ok := conn.(connector.SchemaRegistryChecker); ok {
		return checker.CheckSchemaRegistry(timeoutCtx)
	}
	return nil
}

func (h *ConnectionsHandler) managerFactory(connType string) (connector.ConnectorFactory, bool) {
	return h.manager.Factory(connType)
}

// prepareClientKey encrypts the TLS client key for storage, in place.
//
// An empty key means "keep the stored one": the key never travels back to the
// browser, so a form the user did not re-fill has nothing to send. That is the
// same rule the password follows, and it is what stops an edit of the port from
// wiping the certificate.
func (h *ConnectionsHandler) prepareClientKey(pgCfg *config.PostgresConfig, storedKey string) error {
	if pgCfg == nil {
		return nil
	}
	if pgCfg.SSLClientKey == "" {
		pgCfg.SSLClientKey = storedKey
		return nil
	}

	encrypted, err := config.Encrypt(h.cfg.EncryptionKey, pgCfg.SSLClientKey)
	if err != nil {
		return err
	}
	pgCfg.SSLClientKey = encrypted
	return nil
}

// storedClientKey returns the encrypted client key already saved for a
// connection, or "" when there is none to carry over.
func (h *ConnectionsHandler) storedClientKey(id string) string {
	if id == "" {
		return ""
	}
	existing, ok := h.cfg.GetConnection(id)
	if !ok || existing.PostgresConfig == nil {
		return ""
	}
	return existing.PostgresConfig.SSLClientKey
}

// prepareRegistryPassword encrypts the Schema Registry password for storage, in
// place. An empty password keeps the stored one, as prepareClientKey does.
func (h *ConnectionsHandler) prepareRegistryPassword(kafkaCfg *config.KafkaConfig, stored string) error {
	if kafkaCfg == nil || kafkaCfg.SchemaRegistry == nil {
		return nil
	}
	if kafkaCfg.SchemaRegistry.Password == "" {
		kafkaCfg.SchemaRegistry.Password = stored
		return nil
	}
	encrypted, err := config.Encrypt(h.cfg.EncryptionKey, kafkaCfg.SchemaRegistry.Password)
	if err != nil {
		return err
	}
	kafkaCfg.SchemaRegistry.Password = encrypted
	return nil
}

// storedRegistryPassword returns the encrypted Registry password already saved
// for a connection, or "" when there is none to carry over.
func (h *ConnectionsHandler) storedRegistryPassword(id string) string {
	if id == "" {
		return ""
	}
	existing, ok := h.cfg.GetConnection(id)
	if !ok || existing.KafkaConfig == nil || existing.KafkaConfig.SchemaRegistry == nil {
		return ""
	}
	return existing.KafkaConfig.SchemaRegistry.Password
}

func buildConnectionConfig(req connectionRequest, password string) config.ConnectionConfig {
	cfg := config.ConnectionConfig{
		ID:             req.ID,
		Name:           req.Name,
		Type:           req.Type,
		Host:           req.Host,
		Port:           req.Port,
		Database:       req.Database,
		Username:       req.Username,
		Password:       password,
		Tags:           normalizeTags(req.Tags),
		VisibleSchemas: normalizeVisibleSchemas(req.VisibleSchemas),
		ReadOnly:       req.ReadOnly,
	}
	if req.PostgresConfig != nil {
		normalized := req.PostgresConfig.Normalize()
		cfg.PostgresConfig = &normalized
	}
	if req.RedisConfig != nil {
		cfg.RedisConfig = req.RedisConfig.Clone()
		if cfg.RedisConfig != nil {
			normalized := cfg.RedisConfig.Normalize()
			cfg.RedisConfig = &normalized
		}
	}
	if req.KafkaConfig != nil {
		cfg.KafkaConfig = req.KafkaConfig.Clone()
		if cfg.KafkaConfig != nil {
			normalized := cfg.KafkaConfig.Normalize()
			cfg.KafkaConfig = &normalized
		}
	}
	return cfg
}

func buildConnectionResponse(conn config.ConnectionConfig) connectionResponse {
	resp := connectionResponse{
		ID:             conn.ID,
		Name:           conn.Name,
		Type:           conn.Type,
		Host:           conn.Host,
		Port:           conn.Port,
		Database:       conn.Database,
		Username:       conn.Username,
		Tags:           slices.Clone(conn.Tags),
		VisibleSchemas: slices.Clone(conn.VisibleSchemas),
		ReadOnly:       conn.ReadOnly,
		FolderID:       conn.FolderID,
		Position:       conn.Position,
		PostgresConfig: conn.PostgresConfig.Clone(),
		RedisConfig:    conn.RedisConfig.Clone(),
		KafkaConfig:    conn.KafkaConfig.Clone(),
	}
	if resp.PostgresConfig != nil {
		// The private key stays on the server. The certificate does not: it is not
		// secret, and the form uses its presence to say a key is stored.
		resp.PostgresConfig.SSLClientKey = ""
	}
	if resp.KafkaConfig != nil && resp.KafkaConfig.SchemaRegistry != nil {
		resp.KafkaConfig.SchemaRegistry.Password = ""
	}
	if conn.RedisConfig != nil {
		resp.Mode = conn.RedisConfig.Mode
		resp.Separator = conn.RedisConfig.Separator
		resp.TLSEnabled = conn.RedisConfig.TLSEnabled
		resp.MasterName = conn.RedisConfig.MasterName
		resp.ClusterAddresses = slices.Clone(conn.RedisConfig.Addresses)
		resp.SentinelAddrs = slices.Clone(conn.RedisConfig.SentinelAddrs)
	}
	return resp
}

func validateConnectionRequest(req connectionRequest) error {
	if strings.TrimSpace(req.Name) == "" {
		return fmt.Errorf("name is required")
	}
	if strings.TrimSpace(req.Type) == "" {
		return fmt.Errorf("type is required")
	}

	switch req.Type {
	case "postgres":
		if strings.TrimSpace(req.Host) == "" || req.Port <= 0 || strings.TrimSpace(req.Database) == "" || strings.TrimSpace(req.Username) == "" {
			return fmt.Errorf("postgres requires host, port, database, and username")
		}
		// A CA is deliberately not required by verify-ca/verify-full: with none
		// given the system trust store is used, which is the whole configuration
		// for a managed database whose certificate is publicly signed.
		if req.PostgresConfig != nil && !config.ValidSSLMode(req.PostgresConfig.Normalize().SSLMode) {
			return fmt.Errorf("unsupported postgres ssl mode: %s", req.PostgresConfig.SSLMode)
		}
	case "redis":
		redisCfg := config.RedisConfig{}
		if req.RedisConfig != nil {
			redisCfg = req.RedisConfig.Normalize()
		}
		switch redisCfg.Mode {
		case "", config.RedisModeStandalone:
			if strings.TrimSpace(req.Host) == "" || req.Port <= 0 {
				return fmt.Errorf("redis standalone requires host and port")
			}
		case config.RedisModeCluster:
			if len(redisCfg.Addresses) == 0 && (strings.TrimSpace(req.Host) == "" || req.Port <= 0) {
				return fmt.Errorf("redis cluster requires broker addresses")
			}
		case config.RedisModeSentinel:
			if strings.TrimSpace(redisCfg.MasterName) == "" {
				return fmt.Errorf("redis sentinel requires master_name")
			}
			if len(redisCfg.SentinelAddrs) == 0 && (strings.TrimSpace(req.Host) == "" || req.Port <= 0) {
				return fmt.Errorf("redis sentinel requires sentinel addresses")
			}
		default:
			return fmt.Errorf("unsupported redis mode: %s", redisCfg.Mode)
		}
	case "kafka":
		kafkaCfg := config.KafkaConfig{}
		if req.KafkaConfig != nil {
			kafkaCfg = req.KafkaConfig.Normalize()
		}
		if len(kafkaCfg.Brokers) == 0 && (strings.TrimSpace(req.Host) == "" || req.Port <= 0) {
			return fmt.Errorf("kafka requires at least one broker address")
		}
		switch kafkaCfg.SASLMechanism {
		case "", config.KafkaSASLPlain, config.KafkaSASLScramSHA256, config.KafkaSASLScramSHA512:
		default:
			return fmt.Errorf("unsupported kafka sasl mechanism: %s", kafkaCfg.SASLMechanism)
		}
		if kafkaCfg.SASLMechanism != "" && strings.TrimSpace(req.Username) == "" {
			return fmt.Errorf("kafka sasl authentication requires a username")
		}
	default:
		return fmt.Errorf("unsupported connection type: %s", req.Type)
	}

	return nil
}

func logSlowConnectionCheck(kind, connType, host, database string, latencyMs int64) {
	if latencyMs < 250 {
		return
	}

	slog.Info("slow connection check",
		"kind", kind,
		"type", connType,
		"host", host,
		"database", database,
		"latency_ms", latencyMs,
	)
}
