package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/zxchlorka/kizuna/internal/config"
)

const registryTestKey = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"

func newRegistryTestHandler(t *testing.T) *ConnectionsHandler {
	t.Helper()
	handler := newTestConnectionsHandler(t, nil)
	handler.cfg.EncryptionKey = registryTestKey
	return handler
}

func createKafkaWithRegistry(t *testing.T, handler *ConnectionsHandler, password string) connectionResponse {
	t.Helper()
	body := `{"name":"events","type":"kafka","host":"localhost","port":9092,
		"kafka_config":{"brokers":["localhost:9092"],"schema_registry":{"url":"http://sr:8081","username":"u","password":"` + password + `"}}}`
	rec := httptest.NewRecorder()
	handler.Create(rec, httptest.NewRequest(http.MethodPost, "/api/connections", strings.NewReader(body)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	var resp connectionResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	return resp
}

func storedRegistryPassword(t *testing.T, handler *ConnectionsHandler, id string) string {
	t.Helper()
	conn, ok := handler.cfg.GetConnection(id)
	if !ok || conn.KafkaConfig == nil || conn.KafkaConfig.SchemaRegistry == nil {
		t.Fatalf("connection %s has no registry block", id)
	}
	return conn.KafkaConfig.SchemaRegistry.Password
}

func TestKafkaRegistryPasswordNeverReturned(t *testing.T) {
	handler := newRegistryTestHandler(t)
	resp := createKafkaWithRegistry(t, handler, "p")

	if resp.KafkaConfig == nil || resp.KafkaConfig.SchemaRegistry == nil {
		t.Fatal("response lost the registry block")
	}
	if got := resp.KafkaConfig.SchemaRegistry.Password; got != "" {
		t.Fatalf("response carries the registry password %q", got)
	}
	plain, err := config.Decrypt(registryTestKey, storedRegistryPassword(t, handler, resp.ID))
	if err != nil || plain != "p" {
		t.Fatalf("stored password decrypts to %q, %v", plain, err)
	}
}

func TestKafkaRegistryPasswordKeptOnEdit(t *testing.T) {
	handler := newRegistryTestHandler(t)
	resp := createKafkaWithRegistry(t, handler, "p")
	stored := storedRegistryPassword(t, handler, resp.ID)

	update := func(password string) {
		body := `{"kafka_config":{"brokers":["localhost:9092"],"schema_registry":{"url":"http://sr:8081","username":"u","password":"` + password + `"}}}`
		req := withRouteParams(httptest.NewRequest(http.MethodPut, "/api/connections/"+resp.ID, strings.NewReader(body)), map[string]string{"id": resp.ID})
		rec := httptest.NewRecorder()
		handler.Update(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("update: %d %s", rec.Code, rec.Body)
		}
	}

	update("")
	if got := storedRegistryPassword(t, handler, resp.ID); got != stored {
		t.Fatalf("empty password replaced the stored one: %q -> %q", stored, got)
	}

	update("q")
	plain, err := config.Decrypt(registryTestKey, storedRegistryPassword(t, handler, resp.ID))
	if err != nil || plain != "q" {
		t.Fatalf("new password decrypts to %q, %v", plain, err)
	}
}
