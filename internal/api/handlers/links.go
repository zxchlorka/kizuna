package handlers

import (
	"log/slog"
	"net/http"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/zxchlorka/kizuna/internal/config"
)

type LinksHandler struct {
	cfg *config.AppConfig
}

func NewLinksHandler(cfg *config.AppConfig) *LinksHandler {
	return &LinksHandler{cfg: cfg}
}

type linkRequest struct {
	Name          string           `json:"name"`
	SourceConnID  string           `json:"source_conn_id"`
	SourceKind    string           `json:"source_kind"`
	SourceScope   string           `json:"source_scope"`
	SourceField   string           `json:"source_field"`
	SourceExtract string           `json:"source_extract"`
	TargetConnID  string           `json:"target_conn_id"`
	TargetKind    string           `json:"target_kind"`
	TargetTopic   string           `json:"target_topic"`
	TargetField   string           `json:"target_field"`
	KeyPattern    string           `json:"key_pattern"`
	KeyField      string           `json:"key_field"`
	KeyCases      []config.KeyCase `json:"key_cases"`
	Table         string           `json:"table"`
	Column        string           `json:"column"`
}

func (h *LinksHandler) List(w http.ResponseWriter, r *http.Request) {
	sourceConnID := r.URL.Query().Get("source_conn_id")
	scope := r.URL.Query().Get("scope")
	if scope == "" {
		scope = r.URL.Query().Get("topic")
	}

	var links []config.LinkConfig
	if sourceConnID != "" && scope != "" {
		links = h.cfg.GetLinksFor(sourceConnID, scope)
	} else {
		links = h.cfg.GetLinks()
	}
	writeJSON(w, http.StatusOK, links)
}

func (h *LinksHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req linkRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := h.validate(req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	link := config.LinkConfig{
		ID:            generateID(),
		Name:          strings.TrimSpace(req.Name),
		SourceConnID:  req.SourceConnID,
		SourceKind:    req.SourceKind,
		SourceScope:   strings.TrimSpace(req.SourceScope),
		SourceField:   strings.TrimSpace(req.SourceField),
		SourceExtract: req.SourceExtract,
		TargetConnID:  req.TargetConnID,
		TargetKind:    req.TargetKind,
		TargetTopic:   strings.TrimSpace(req.TargetTopic),
		TargetField:   strings.TrimSpace(req.TargetField),
		KeyPattern:    strings.TrimSpace(req.KeyPattern),
		KeyField:      strings.TrimSpace(req.KeyField),
		KeyCases:      req.KeyCases,
		Table:         strings.TrimSpace(req.Table),
		Column:        strings.TrimSpace(req.Column),
	}
	h.cfg.AddLink(link)

	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}
	writeJSON(w, http.StatusCreated, link)
}

func (h *LinksHandler) Update(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req linkRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := h.validate(req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	link := config.LinkConfig{
		ID:            id,
		Name:          strings.TrimSpace(req.Name),
		SourceConnID:  req.SourceConnID,
		SourceKind:    req.SourceKind,
		SourceScope:   strings.TrimSpace(req.SourceScope),
		SourceField:   strings.TrimSpace(req.SourceField),
		SourceExtract: req.SourceExtract,
		TargetConnID:  req.TargetConnID,
		TargetKind:    req.TargetKind,
		TargetTopic:   strings.TrimSpace(req.TargetTopic),
		TargetField:   strings.TrimSpace(req.TargetField),
		KeyPattern:    strings.TrimSpace(req.KeyPattern),
		KeyField:      strings.TrimSpace(req.KeyField),
		KeyCases:      req.KeyCases,
		Table:         strings.TrimSpace(req.Table),
		Column:        strings.TrimSpace(req.Column),
	}
	if !h.cfg.UpdateLink(id, link) {
		writeError(w, http.StatusNotFound, "link not found")
		return
	}
	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}
	writeJSON(w, http.StatusOK, link)
}

func (h *LinksHandler) Delete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if !h.cfg.RemoveLink(id) {
		writeError(w, http.StatusNotFound, "link not found")
		return
	}
	if err := h.cfg.Save(h.cfg.GetPath()); err != nil {
		slog.Error("failed to save config", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to save configuration")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *LinksHandler) validate(req linkRequest) error {
	if strings.TrimSpace(req.SourceConnID) == "" || strings.TrimSpace(req.SourceScope) == "" {
		return errBadLink("source_conn_id and source_scope are required")
	}
	if _, ok := h.cfg.ResolveConnection(req.SourceConnID); !ok {
		return errBadLink("source connection not found")
	}
	if _, ok := h.cfg.ResolveConnection(req.TargetConnID); !ok {
		return errBadLink("target connection not found")
	}

	switch req.SourceKind {
	case "kafka", "postgres":
		if strings.TrimSpace(req.SourceField) == "" {
			return errBadLink("source_field is required for kafka/postgres source")
		}
	case "redis":
		switch req.SourceExtract {
		case "value_field":
			if strings.TrimSpace(req.SourceField) == "" {
				return errBadLink("source_field is required for redis value_field extract")
			}
		case "key_capture":
			if strings.Count(req.SourceScope, "*") != 1 {
				return errBadLink("redis key_capture requires a source_scope with exactly one '*'")
			}
		case "string_value":
		case "member":
		// selection: значение выбирает пользователь в UI (выделение или токен под
		// курсором), поэтому source_field необязателен — если он задан, линк
		// сужается до одного хэш-поля.
		case "selection":
		default:
			return errBadLink("source_extract must be value_field, key_capture, string_value, member or selection")
		}
	default:
		return errBadLink("source_kind must be kafka, redis or postgres")
	}

	switch req.TargetKind {
	case "redis":
		if req.KeyField != "" || len(req.KeyCases) > 0 {
			return validateKeyCases(req)
		}
		// A Kafka message can fill several parts of the key: device:{id_type}:{id}.
		// Other sources hand over one value, so for them only the * form exists.
		if req.SourceKind == "kafka" && strings.ContainsAny(req.KeyPattern, "{}") {
			if err := validateKeyTemplate(req.KeyPattern); err != nil {
				return err
			}
		} else if strings.Count(req.KeyPattern, "*") != 1 {
			return errBadLink("redis key_pattern must contain exactly one '*'")
		}
	case "postgres":
		if strings.TrimSpace(req.Table) == "" || strings.TrimSpace(req.Column) == "" {
			return errBadLink("postgres target requires table and column")
		}
	case "kafka":
		if strings.TrimSpace(req.TargetTopic) == "" || strings.TrimSpace(req.TargetField) == "" {
			return errBadLink("kafka target requires target_topic and target_field")
		}
	default:
		return errBadLink("target_kind must be kafka, redis or postgres")
	}
	return nil
}

var keyPlaceholder = regexp.MustCompile(`\{[^{}]+\}`)

// validateKeyTemplate accepts a key built from message fields, one {path} per
// field. A * next to placeholders would leave unclear which field fills it.
func validateKeyTemplate(pattern string) error {
	if strings.Contains(pattern, "*") {
		return errBadLink("redis key_pattern uses either one '*' or {field} placeholders, not both")
	}
	if !keyPlaceholder.MatchString(pattern) || strings.ContainsAny(keyPlaceholder.ReplaceAllString(pattern, ""), "{}") {
		return errBadLink("redis key_pattern placeholders must look like {field.path}")
	}
	return nil
}

// validateKeyCases checks a key that depends on a message field: each value of
// the field has one pattern of its own.
func validateKeyCases(req linkRequest) error {
	if req.SourceKind != "kafka" {
		return errBadLink("only a kafka source can have key_cases")
	}
	if strings.TrimSpace(req.KeyField) == "" || len(req.KeyCases) == 0 {
		return errBadLink("key_field and key_cases go together")
	}
	if req.KeyPattern != "" {
		return errBadLink("a link has either key_pattern or key_cases, not both")
	}
	seen := make(map[string]bool, len(req.KeyCases))
	for _, item := range req.KeyCases {
		if item.Value == "" || seen[item.Value] {
			return errBadLink("key_cases need a different value each")
		}
		seen[item.Value] = true
		if strings.Count(item.Pattern, "*") != 1 {
			return errBadLink("each key_cases pattern must contain exactly one '*'")
		}
		if strings.ContainsAny(keyPlaceholder.ReplaceAllString(item.Pattern, ""), "{}") {
			return errBadLink("key_cases placeholders must look like {field}")
		}
	}
	return nil
}

type badLinkError struct{ msg string }

func (e badLinkError) Error() string { return e.msg }

func errBadLink(msg string) error { return badLinkError{msg: msg} }
