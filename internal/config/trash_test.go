package config

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

var trashNow = time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)

func trashFixture() *AppConfig {
	return &AppConfig{
		Connections: []ConnectionConfig{
			{ID: "kafka-1", Name: "events", Type: "kafka", FolderID: "f-1", Password: "cipher"},
			{ID: "redis-1", Name: "cache", Type: "redis"},
			{ID: "pg-1", Name: "orders", Type: "postgres"},
		},
		Folders: []FolderConfig{{ID: "f-1", Name: "team", Position: 1}},
		Links: []LinkConfig{
			{ID: "l-kr", SourceConnID: "kafka-1", SourceKind: "kafka", TargetConnID: "redis-1", TargetKind: "redis"},
			{ID: "l-kp", SourceConnID: "kafka-1", SourceKind: "kafka", TargetConnID: "pg-1", TargetKind: "postgres"},
			{ID: "l-rp", SourceConnID: "redis-1", SourceKind: "redis", TargetConnID: "pg-1", TargetKind: "postgres"},
		},
		TopicProtos: []TopicProtoConfig{{ConnID: "kafka-1", Topic: "events", FileName: "e.proto", Source: "syntax", Message: "demo.E"}},
	}
}

func linkIDs(links []LinkConfig) string { return fmt.Sprint(len(links), links) }

func TestTrashRoundTrip(t *testing.T) {
	cfg := trashFixture()
	for round := range 2 {
		if ok, _ := cfg.TrashConnection("kafka-1", trashNow); !ok {
			t.Fatalf("round %d: trash failed", round)
		}
		if _, ok := cfg.GetConnection("kafka-1"); ok {
			t.Fatal("connection still listed")
		}
		if len(cfg.Links) != 1 || len(cfg.TopicProtos) != 0 {
			t.Fatalf("cascade left links %v protos %v", cfg.Links, cfg.TopicProtos)
		}
		trash := cfg.ListTrash(trashNow)
		if len(trash) != 1 || trash[0].Connection.ID != "kafka-1" || len(trash[0].Links) != 2 {
			t.Fatalf("trash = %+v", trash)
		}
		restored, err := cfg.RestoreConnection("kafka-1", trashNow)
		if err != nil {
			t.Fatal(err)
		}
		if restored.FolderID != "f-1" || restored.Password != "cipher" {
			t.Fatalf("restored %+v", restored)
		}
		if n := len(cfg.GetConnections()); n != 3 {
			t.Fatalf("%d connections after restore, want 3", n)
		}
		if len(cfg.Links) != 3 || len(cfg.TopicProtos) != 1 || len(cfg.ListTrash(trashNow)) != 0 {
			t.Fatalf("after restore: links %d protos %d trash %d", len(cfg.Links), len(cfg.TopicProtos), len(cfg.ListTrash(trashNow)))
		}
	}
}

func TestRestoreDropsLinksToMissingConnections(t *testing.T) {
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", trashNow)
	cfg.TrashConnection("pg-1", trashNow) // l-kp went with kafka-1, l-rp goes with pg-1

	if _, err := cfg.RestoreConnection("kafka-1", trashNow); err != nil {
		t.Fatal(err)
	}
	if len(cfg.Links) != 1 || cfg.Links[0].ID != "l-kr" {
		t.Fatalf("links after restoring kafka-1: %s", linkIDs(cfg.Links))
	}
	if _, err := cfg.RestoreConnection("pg-1", trashNow); err != nil {
		t.Fatal(err)
	}
	// l-kp was dropped when kafka-1 came back without pg-1; only l-rp returns.
	if len(cfg.Links) != 2 {
		t.Fatalf("links after restoring both: %s", linkIDs(cfg.Links))
	}
}

func TestRestoreFolderGone(t *testing.T) {
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", trashNow)
	cfg.RemoveFolder("f-1")
	restored, err := cfg.RestoreConnection("kafka-1", trashNow)
	if err != nil {
		t.Fatal(err)
	}
	if restored.FolderID != "" {
		t.Fatalf("restored into missing folder %q", restored.FolderID)
	}
}

func TestTrashExpiry(t *testing.T) {
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", trashNow)
	if n := len(cfg.ListTrash(trashNow.Add(29 * 24 * time.Hour))); n != 1 {
		t.Fatalf("day 29: %d entries, want 1", n)
	}
	later := trashNow.Add(31 * 24 * time.Hour)
	if n := len(cfg.ListTrash(later)); n != 0 {
		t.Fatalf("day 31: %d entries, want 0", n)
	}
	if _, err := cfg.RestoreConnection("kafka-1", later); !errors.Is(err, ErrNotInTrash) {
		t.Fatalf("restore after expiry: %v", err)
	}
}

func TestTrashPurgeForever(t *testing.T) {
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", trashNow)
	if !cfg.PurgeTrashed("kafka-1") || cfg.PurgeTrashed("kafka-1") {
		t.Fatal("purge should succeed once")
	}
	if _, err := cfg.RestoreConnection("kafka-1", trashNow); !errors.Is(err, ErrNotInTrash) {
		t.Fatalf("restore after purge: %v", err)
	}
}

func TestTrashPersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", time.Now())
	cfg.RememberProto(TopicProtoConfig{ConnID: "kafka-1", Topic: "events", FileName: "e.proto", Source: "syntax", Message: "demo.E"}, time.Now())
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	reloaded, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(reloaded.ListTrash(time.Now())) != 1 || len(reloaded.GetRecentProtos()) != 1 {
		t.Fatalf("lost on reload: trash %d recent %d", len(reloaded.Trash), len(reloaded.RecentProtos))
	}
}

func TestLoadPurgesExpiredTrash(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	cfg := trashFixture()
	cfg.TrashConnection("kafka-1", time.Now().Add(-31*24*time.Hour))
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	reloaded, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(reloaded.Trash) != 0 {
		t.Fatalf("expired entry survived Load: %+v", reloaded.Trash)
	}
}

func TestRecentProtos(t *testing.T) {
	cfg := &AppConfig{}
	proto := func(name, source string) TopicProtoConfig {
		return TopicProtoConfig{ConnID: "k", Topic: "t-" + name, FileName: name + ".proto", Source: source, Message: "demo." + name}
	}
	for i := range 12 {
		cfg.RememberProto(proto(fmt.Sprintf("p%d", i), "v1"), trashNow.Add(time.Duration(i)*time.Minute))
	}
	recent := cfg.GetRecentProtos()
	if len(recent) != recentProtoLimit || recent[0].FileName != "p11.proto" {
		t.Fatalf("got %d, first %q", len(recent), recent[0].FileName)
	}

	// The same file again moves to the front and takes the new topic and message.
	again := proto("p5", "v1")
	again.Topic, again.Message = "other", "demo.Other"
	cfg.RememberProto(again, trashNow.Add(time.Hour))
	recent = cfg.GetRecentProtos()
	if len(recent) != recentProtoLimit || recent[0].FileName != "p5.proto" || recent[0].Topic != "other" || recent[0].Message != "demo.Other" {
		t.Fatalf("dedup failed: %+v", recent[0])
	}
	if got, ok := cfg.RecentProto(recent[0].ID); !ok || got.Source != "v1" {
		t.Fatalf("lookup by id: %+v %v", got, ok)
	}

	// Another source under the same name is another entry.
	cfg.RememberProto(proto("p5", "v2"), trashNow.Add(2*time.Hour))
	if recent = cfg.GetRecentProtos(); recent[0].ID == recent[1].ID {
		t.Fatal("different sources share an id")
	}
}
