package handlers

import (
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/zxchlorka/kizuna/internal/config"
)

// trashEntryResponse names a deleted connection; its settings, password
// included, stay on the server until it is restored.
type trashEntryResponse struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Type      string    `json:"type"`
	Flavor    string    `json:"flavor,omitempty"`
	Tags      []string  `json:"tags,omitempty"`
	Links     int       `json:"links"`
	DeletedAt time.Time `json:"deleted_at"`
	PurgeAt   time.Time `json:"purge_at"`
}

func (h *ConnectionsHandler) ListTrash(w http.ResponseWriter, r *http.Request) {
	trash := h.cfg.ListTrash(time.Now())
	list := make([]trashEntryResponse, 0, len(trash))
	for _, entry := range trash {
		list = append(list, trashEntryResponse{
			ID:        entry.Connection.ID,
			Name:      entry.Connection.Name,
			Type:      entry.Connection.Type,
			Flavor:    redisFlavor(entry.Connection),
			Tags:      slices.Clone(entry.Connection.Tags),
			Links:     len(entry.Links),
			DeletedAt: entry.DeletedAt,
			PurgeAt:   entry.PurgeAt(),
		})
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *ConnectionsHandler) RestoreTrashed(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	restored, err := h.cfg.RestoreConnection(id, time.Now())
	if errors.Is(err, config.ErrNotInTrash) {
		writeError(w, http.StatusNotFound, "the connection is not in Recently deleted")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}
	slog.Info("connection restored", "connection_id", id)
	writeJSON(w, http.StatusOK, buildConnectionResponse(restored))
}

func (h *ConnectionsHandler) PurgeTrashed(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if !h.cfg.PurgeTrashed(id) {
		writeError(w, http.StatusNotFound, "the connection is not in Recently deleted")
		return
	}
	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}
	slog.Info("connection deleted forever", "connection_id", id)
	w.WriteHeader(http.StatusNoContent)
}

func redisFlavor(conn config.ConnectionConfig) string {
	if conn.RedisConfig == nil {
		return ""
	}
	return string(conn.RedisConfig.Flavor)
}
