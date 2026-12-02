package handlers

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/zxchlorka/kizuna/internal/config"
	"github.com/zxchlorka/kizuna/internal/connector"
)

type registryCheckConnector struct {
	testHealthConnector
	err error
}

func (c *registryCheckConnector) CheckSchemaRegistry(context.Context) error { return c.err }

func TestTestConfigReportsRegistryFailure(t *testing.T) {
	handler := newTestConnectionsHandler(t, nil)
	manager := connector.NewConnectionManager(handler.cfg)
	fake := &registryCheckConnector{err: errors.New("schema registry: connection refused")}
	manager.RegisterFactory("kafka", func(context.Context, config.ConnectionConfig, string) (connector.Connector, error) {
		return fake, nil
	})
	handler.manager = manager

	err := handler.testTransientConnection(context.Background(), config.ConnectionConfig{Type: "kafka", Host: "localhost", Port: 9092})
	if err == nil || !strings.Contains(err.Error(), "schema registry:") {
		t.Fatalf("got %v, want the registry failure", err)
	}

	fake.err = nil
	if err := handler.testTransientConnection(context.Background(), config.ConnectionConfig{Type: "kafka", Host: "localhost", Port: 9092}); err != nil {
		t.Fatalf("healthy registry: %v", err)
	}
}
