package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/zxchlorka/kizuna/internal/config"
)

func TestTrashAPI(t *testing.T) {
	handler := newTestConnectionsHandler(t, []config.ConnectionConfig{
		{ID: "kafka-1", Name: "events", Type: "kafka", Password: "cipher-text", Tags: []string{"dev"}},
	})
	call := func(fn http.HandlerFunc, method, id string) *httptest.ResponseRecorder {
		req := withRouteParams(httptest.NewRequest(method, "/", nil), map[string]string{"id": id})
		rec := httptest.NewRecorder()
		fn(rec, req)
		return rec
	}

	if rec := call(handler.Delete, http.MethodDelete, "kafka-1"); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", rec.Code)
	}
	rec := call(handler.ListTrash, http.MethodGet, "")
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "cipher-text") || strings.Contains(rec.Body.String(), "password") {
		t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	var list []trashEntryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || len(list) != 1 || list[0].ID != "kafka-1" || list[0].Name != "events" || list[0].PurgeAt.Sub(list[0].DeletedAt) != config.TrashRetention {
		t.Fatalf("list = %+v, %v", list, err)
	}

	rec = call(handler.RestoreTrashed, http.MethodPost, "kafka-1")
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "cipher-text") {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	if _, ok := handler.cfg.GetConnection("kafka-1"); !ok {
		t.Fatal("connection not back")
	}
	if rec := call(handler.RestoreTrashed, http.MethodPost, "kafka-1"); rec.Code != http.StatusNotFound {
		t.Fatalf("second restore: %d", rec.Code)
	}

	call(handler.Delete, http.MethodDelete, "kafka-1")
	if rec := call(handler.PurgeTrashed, http.MethodDelete, "kafka-1"); rec.Code != http.StatusNoContent {
		t.Fatalf("purge: %d", rec.Code)
	}
	if rec := call(handler.PurgeTrashed, http.MethodDelete, "kafka-1"); rec.Code != http.StatusNotFound {
		t.Fatalf("second purge: %d", rec.Code)
	}
}

func TestPutTopicProtoFromRecent(t *testing.T) {
	handler, cfg := newTopicProtoHandler(t, &testDataConnector{})
	if rec := serve(handler.PutTopicProto, protoRequest(http.MethodPut, "conn-1", "events", `{"file_name":"e.proto","source":`+jsonString(testProto)+`,"message":"demo.v1.Item"}`)); rec.Code != http.StatusOK {
		t.Fatalf("attach: %d %s", rec.Code, rec.Body)
	}
	if rec := serve(handler.DeleteTopicProto, protoRequest(http.MethodDelete, "conn-1", "events", "")); rec.Code != http.StatusNoContent {
		t.Fatalf("remove: %d", rec.Code)
	}
	recent := cfg.GetRecentProtos()
	if len(recent) != 1 {
		t.Fatalf("recent = %+v", recent)
	}

	rec := serve(handler.PutTopicProto, protoRequest(http.MethodPut, "conn-1", "other", `{"recent_id":"`+recent[0].ID+`"}`))
	if rec.Code != http.StatusOK {
		t.Fatalf("attach from recent: %d %s", rec.Code, rec.Body)
	}
	attached, ok := cfg.GetTopicProto("conn-1", "other")
	if !ok || attached.FileName != "e.proto" || attached.Message != "demo.v1.Item" || attached.Source != testProto {
		t.Fatalf("attached %+v %v", attached, ok)
	}

	if rec := serve(handler.PutTopicProto, protoRequest(http.MethodPut, "conn-1", "third", `{"recent_id":"missing"}`)); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown recent id: %d", rec.Code)
	}

	cfg.RememberProto(config.TopicProtoConfig{FileName: "broken.proto", Source: "syntax = \"proto3\"; message {"}, recent[0].UsedAt)
	broken := cfg.GetRecentProtos()[0].ID
	if rec := serve(handler.PutTopicProto, protoRequest(http.MethodPut, "conn-1", "fourth", `{"recent_id":"`+broken+`"}`)); rec.Code != http.StatusBadRequest {
		t.Fatalf("broken recent: %d", rec.Code)
	}
	if _, ok := cfg.GetTopicProto("conn-1", "fourth"); ok {
		t.Fatal("a broken recent file was attached")
	}
}

func TestRecentProtosAPIOmitsSource(t *testing.T) {
	handler, cfg := newTopicProtoHandler(t, &testDataConnector{})
	cfg.RememberProto(config.TopicProtoConfig{ConnID: "conn-1", Topic: "events", FileName: "e.proto", Source: "secret-source-text", Message: "demo.v1.Event"}, trashTestTime)
	rec := serve(handler.ListRecentProtos, httptest.NewRequest(http.MethodGet, "/api/protos/recent", nil))
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "secret-source-text") {
		t.Fatalf("recent: %d %s", rec.Code, rec.Body)
	}
	var list []recentProtoResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || len(list) != 1 || list[0].Topic != "events" || list[0].FileName != "e.proto" {
		t.Fatalf("list = %+v, %v", list, err)
	}
}

var trashTestTime = mustTime("2026-03-01T12:00:00Z")

func mustTime(value string) (t time.Time) {
	t, err := time.Parse(time.RFC3339, value)
	if err != nil {
		panic(err)
	}
	return t
}

func TestTrashListShowsRedisFlavor(t *testing.T) {
	handler := newTestConnectionsHandler(t, []config.ConnectionConfig{
		{ID: "cache-1", Name: "cache", Type: "redis", RedisConfig: &config.RedisConfig{Flavor: config.RedisFlavorDragonfly}},
	})
	req := withRouteParams(httptest.NewRequest(http.MethodDelete, "/", nil), map[string]string{"id": "cache-1"})
	handler.Delete(httptest.NewRecorder(), req)

	rec := httptest.NewRecorder()
	handler.ListTrash(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	var list []trashEntryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || len(list) != 1 || list[0].Flavor != "dragonfly" {
		t.Fatalf("list = %+v, %v", list, err)
	}
}
