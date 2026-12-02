package config

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"slices"
	"time"
)

// TrashRetention is how long a deleted connection can be restored. It counts
// from the delete, not from a container start: an update recreates the
// container, and the trash must outlive that.
const TrashRetention = 30 * 24 * time.Hour

// recentProtoLimit bounds the .proto files kept for attaching again.
const recentProtoLimit = 10

var ErrNotInTrash = errors.New("connection is not in the trash")

// TrashedConnection is a deleted connection with what was deleted with it.
type TrashedConnection struct {
	Connection  ConnectionConfig   `json:"connection"`
	Links       []LinkConfig       `json:"links,omitempty"`
	TopicProtos []TopicProtoConfig `json:"topic_protos,omitempty"`
	DeletedAt   time.Time          `json:"deleted_at"`
}

// PurgeAt is when the entry stops being restorable.
func (t TrashedConnection) PurgeAt() time.Time { return t.DeletedAt.Add(TrashRetention) }

// RecentProto is a .proto file attached to or removed from a topic, kept so it
// can be attached again without the file at hand.
type RecentProto struct {
	ID       string    `json:"id"`
	FileName string    `json:"file_name"`
	Source   string    `json:"source"`
	Message  string    `json:"message"`
	ConnID   string    `json:"conn_id"`
	Topic    string    `json:"topic"`
	UsedAt   time.Time `json:"used_at"`
}

// TrashConnection deletes the connection like RemoveConnectionCascade and keeps
// it, its links and its topic contracts for TrashRetention.
func (c *AppConfig) TrashConnection(id string, at time.Time) (bool, []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.purgeExpiredTrashLocked(at)
	conn, links, protos, ok := c.removeConnectionLocked(id)
	if !ok {
		return false, nil
	}
	c.Trash = append(c.Trash, TrashedConnection{Connection: conn, Links: links, TopicProtos: protos, DeletedAt: at})
	return true, linkIDsOf(links)
}

// ListTrash returns the restorable entries, newest first.
func (c *AppConfig) ListTrash(now time.Time) []TrashedConnection {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.purgeExpiredTrashLocked(now)
	list := make([]TrashedConnection, 0, len(c.Trash))
	for _, entry := range slices.Backward(c.Trash) {
		entry.Connection = cloneConnection(entry.Connection)
		list = append(list, entry)
	}
	return list
}

// RestoreConnection puts the connection back. A link comes back only when its
// other end exists now, and a folder that is gone leaves the connection at the
// top level.
func (c *AppConfig) RestoreConnection(id string, now time.Time) (ConnectionConfig, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.purgeExpiredTrashLocked(now)
	index := slices.IndexFunc(c.Trash, func(entry TrashedConnection) bool { return entry.Connection.ID == id })
	if index < 0 || slices.ContainsFunc(c.Connections, func(conn ConnectionConfig) bool { return conn.ID == id }) {
		return ConnectionConfig{}, ErrNotInTrash
	}
	entry := c.Trash[index]
	c.Trash = slices.Delete(c.Trash, index, index+1)

	conn := entry.Connection
	if conn.FolderID != "" && !c.folderExists(conn.FolderID) {
		conn.FolderID = ""
	}
	c.Connections = append(c.Connections, conn)

	for _, link := range entry.Links {
		if c.connectionExistsLocked(link.SourceConnID) && c.connectionExistsLocked(link.TargetConnID) {
			c.Links = append(c.Links, link)
		}
	}
	for _, proto := range entry.TopicProtos {
		taken := slices.ContainsFunc(c.TopicProtos, func(existing TopicProtoConfig) bool {
			return existing.ConnID == proto.ConnID && existing.Topic == proto.Topic
		})
		if !taken {
			c.TopicProtos = append(c.TopicProtos, proto)
		}
	}
	return cloneConnection(conn), nil
}

// PurgeTrashed deletes the entry for good.
func (c *AppConfig) PurgeTrashed(id string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	before := len(c.Trash)
	c.Trash = slices.DeleteFunc(c.Trash, func(entry TrashedConnection) bool { return entry.Connection.ID == id })
	return len(c.Trash) != before
}

func (c *AppConfig) purgeExpiredTrash(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.purgeExpiredTrashLocked(now)
}

func (c *AppConfig) purgeExpiredTrashLocked(now time.Time) {
	c.Trash = slices.DeleteFunc(c.Trash, func(entry TrashedConnection) bool { return !now.Before(entry.PurgeAt()) })
}

// connectionExistsLocked accepts runtime database ids of a connection too.
func (c *AppConfig) connectionExistsLocked(id string) bool {
	return slices.ContainsFunc(c.Connections, func(conn ConnectionConfig) bool {
		return conn.ID == id || IsDatabaseOf(id, conn.ID)
	})
}

// RememberProto records a file a topic used. The same file under the same name
// is one entry, moved to the front with its latest topic and message.
func (c *AppConfig) RememberProto(proto TopicProtoConfig, at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	id := recentProtoID(proto.FileName, proto.Source)
	c.RecentProtos = slices.DeleteFunc(c.RecentProtos, func(recent RecentProto) bool { return recent.ID == id })
	c.RecentProtos = slices.Insert(c.RecentProtos, 0, RecentProto{
		ID:       id,
		FileName: proto.FileName,
		Source:   proto.Source,
		Message:  proto.Message,
		ConnID:   proto.ConnID,
		Topic:    proto.Topic,
		UsedAt:   at,
	})
	if len(c.RecentProtos) > recentProtoLimit {
		c.RecentProtos = c.RecentProtos[:recentProtoLimit]
	}
}

func (c *AppConfig) RecentProto(id string) (RecentProto, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	index := slices.IndexFunc(c.RecentProtos, func(recent RecentProto) bool { return recent.ID == id })
	if index < 0 {
		return RecentProto{}, false
	}
	return c.RecentProtos[index], true
}

// GetRecentProtos returns the files newest first.
func (c *AppConfig) GetRecentProtos() []RecentProto {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return slices.Clone(c.RecentProtos)
}

func recentProtoID(fileName, source string) string {
	sum := sha256.Sum256([]byte(fileName + "\x00" + source))
	return hex.EncodeToString(sum[:8])
}
