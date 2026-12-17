package handlers

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/zxchlorka/kizuna/internal/connector"
)

// fieldExportFlushRows is how many rows go out per flush. The browser shows the
// download growing, and a cancelled one is noticed within a batch.
const fieldExportFlushRows = 1000

var unsafeFilenameChars = regexp.MustCompile(`[^A-Za-z0-9._-]`)

// ExportFields streams chosen JSON fields of a topic as a CSV download:
// GET /objects/{name}/fields.csv?fields=["user_id"]&filters=[...], with filters
// in the same shape GetData takes.
//
// The status line goes out with the first row. Until then any failure is an
// ordinary JSON error. After it the response is aborted instead, so the browser
// marks the download as failed rather than saving a truncated file that looks
// whole.
func (h *DataHandler) ExportFields(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	object, err := url.PathUnescape(chi.URLParam(r, "name"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid object name")
		return
	}
	if strings.TrimSpace(object) == "" {
		writeError(w, http.StatusBadRequest, "object is required")
		return
	}
	q := r.URL.Query()
	// The page names the export so its progress row exists before the request
	// lands; a script calling the endpoint directly gets one made up.
	exportID := q.Get("export_id")
	if exportID == "" {
		exportID = newExportID()
	} else if !exportIDPattern.MatchString(exportID) {
		writeError(w, http.StatusBadRequest, "export_id must be 1-64 letters, digits or dashes")
		return
	}
	fields, filters, queryErr := parseFieldExportQuery(q)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	job, err := h.exports.start(exportID, id, object, fields, cancel)
	if err != nil {
		writeError(w, http.StatusConflict, err.Error())
		return
	}
	// Registered first so that a request refused below still shows up in the
	// panel with its reason: the browser only says "Failed".
	refuse := func(status int, msg string) {
		h.exports.finish(job, errors.New(msg), false)
		writeError(w, status, msg)
	}

	if queryErr != nil {
		refuse(http.StatusBadRequest, queryErr.Error())
		return
	}

	conn, release, err := getConnector(ctx, h.manager, id)
	if err != nil {
		h.exports.finish(job, err, false)
		writeConnectorError(w, err)
		return
	}
	defer release()

	exporter, ok := conn.(connector.KafkaFieldExporter)
	if !ok {
		refuse(http.StatusBadRequest, "this source cannot export fields")
		return
	}
	decoder, err := h.topicValueDecoder(ctx, id, object)
	if err != nil {
		refuse(http.StatusInternalServerError, err.Error())
		return
	}

	out := csv.NewWriter(w)
	started := false
	start := func() error {
		started = true
		filename := fmt.Sprintf("%s-%s.csv", unsafeFilenameChars.ReplaceAllString(object, "_"), time.Now().Format("20060102-150405"))
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
		w.WriteHeader(http.StatusOK)
		return out.Write(fields)
	}

	// A failed write means the browser stopped reading, which is not the
	// broker's fault and should not read as a failure.
	writeFailed := false
	write := func(cells []string) error {
		if !started {
			if err := start(); err != nil {
				writeFailed = true
				return err
			}
		}
		if err := out.Write(cells); err != nil {
			writeFailed = true
			return err
		}
		return nil
	}
	err = exporter.ExportFields(ctx, object, fields, filters, decoder, func(cells []string) error {
		if err := write(cells); err != nil {
			return err
		}
		if job.rows.Add(1)%fieldExportFlushRows == 0 {
			out.Flush()
			if err := out.Error(); err != nil {
				writeFailed = true
				return err
			}
		}
		return nil
	}, func(read, total int64) {
		job.read.Store(read)
		job.total.Store(total)
	})
	if err == nil && !started {
		err = start()
		writeFailed = err != nil
	}
	if err == nil {
		out.Flush()
		err = out.Error()
		writeFailed = err != nil
	}
	status := h.exports.finish(job, err, writeFailed || r.Context().Err() != nil)
	if err == nil {
		return
	}
	if !started {
		writeConnectorError(w, err)
		return
	}
	level := slog.LevelInfo
	if status == exportFailed {
		level = slog.LevelError
	}
	slog.Log(r.Context(), level, "field export stopped", "status", status, "connection", id, "topic", object, "rows", job.rows.Load(), "error", err)
	panic(http.ErrAbortHandler)
}

// parseFieldExportQuery reads the fields and filters an export or its preview
// is asked for.
func parseFieldExportQuery(q url.Values) ([]string, []connector.FilterExpr, error) {
	var fields []string
	if err := json.Unmarshal([]byte(q.Get("fields")), &fields); err != nil || len(fields) == 0 {
		return nil, nil, errors.New("fields must be a non-empty JSON array of field paths")
	}
	var filters []connector.FilterExpr
	if raw := q.Get("filters"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &filters); err != nil {
			return nil, nil, errors.New("invalid filters JSON: " + err.Error())
		}
	}
	return fields, filters, nil
}

// fieldPreviewRows is how many messages the export dialog shows before the
// download: enough to see what the file will look like.
const fieldPreviewRows = 5

var errPreviewFull = errors.New("preview has its rows")

// fieldPreviewBudget is how long the preview reads before it answers with the
// rows it has. A rare condition on a large topic can need minutes to find five
// rows, and the dialog must not sit on a spinner for that.
const fieldPreviewBudget = 4 * time.Second

// previewPartialHeader marks a preview cut by the budget: the file may still
// have rows the preview did not reach.
const previewPartialHeader = "X-Kizuna-Preview-Partial"

// PreviewFields answers with the start of the file ExportFields would write for
// the same query: the header and the first fieldPreviewRows rows, as CSV. It
// runs the same exporter and the same CSV writer, so the preview is the file.
// It is not a download and does not show in the export panel. It reads for at
// most the preview budget and then answers with what it has, marked partial;
// the dialog also cancels it by dropping the request.
func (h *DataHandler) PreviewFields(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	object, err := url.PathUnescape(chi.URLParam(r, "name"))
	if err != nil || strings.TrimSpace(object) == "" {
		writeError(w, http.StatusBadRequest, "invalid object name")
		return
	}
	fields, filters, err := parseFieldExportQuery(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	conn, release, err := getConnector(r.Context(), h.manager, id)
	if err != nil {
		writeConnectorError(w, err)
		return
	}
	defer release()
	exporter, ok := conn.(connector.KafkaFieldExporter)
	if !ok {
		writeError(w, http.StatusBadRequest, "this source cannot export fields")
		return
	}
	decoder, err := h.topicValueDecoder(r.Context(), id, object)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	// Writes to a bytes.Buffer cannot fail; csv.Writer reports none here.
	budget := h.previewBudget
	if budget == 0 {
		budget = fieldPreviewBudget
	}
	ctx, cancel := context.WithTimeout(r.Context(), budget)
	defer cancel()

	var buf bytes.Buffer
	out := csv.NewWriter(&buf)
	_ = out.Write(fields)
	rows := 0
	err = exporter.ExportFields(ctx, object, fields, filters, decoder, func(cells []string) error {
		_ = out.Write(cells)
		rows++
		if rows >= fieldPreviewRows {
			return errPreviewFull
		}
		return nil
	}, nil)
	// The connector rewraps a context error, so the budget is read off ctx: it
	// ran out while the request itself is still alive.
	partial := err != nil && ctx.Err() != nil && r.Context().Err() == nil
	if err != nil && !errors.Is(err, errPreviewFull) && !partial {
		writeConnectorError(w, err)
		return
	}
	out.Flush()
	if partial {
		w.Header().Set(previewPartialHeader, "1")
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}
