package api

import (
	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/zxchlorka/kizuna/internal/api/handlers"
	apimiddleware "github.com/zxchlorka/kizuna/internal/api/middleware"
	"github.com/zxchlorka/kizuna/internal/config"
	"github.com/zxchlorka/kizuna/internal/connector"
)

func NewRouter(cfg *config.AppConfig, manager *connector.ConnectionManager) chi.Router {
	r := chi.NewRouter()

	r.Use(chimiddleware.RequestID)
	r.Use(apimiddleware.Recovery)
	r.Use(apimiddleware.Logging)
	// Runs before Audit so a rejected cross-site write is never recorded as a
	// real operation, and before every handler because the API is unauthenticated
	// by design — see OriginGuard for what it does and does not cover.
	r.Use(apimiddleware.OriginGuard(apimiddleware.AllowedHostsFromEnv()))
	r.Use(apimiddleware.Audit)

	connHandler := handlers.NewConnectionsHandler(cfg, manager)
	objHandler := handlers.NewObjectsHandler(cfg, manager)
	dataHandler := handlers.NewDataHandler(cfg, manager)
	ddlHandler := handlers.NewDDLHandler(cfg, manager)
	sqlHandler := handlers.NewSQLHandler(cfg, manager)
	linksHandler := handlers.NewLinksHandler(cfg)
	foldersHandler := handlers.NewFoldersHandler(cfg)

	r.Get("/api/health", handlers.Health)

	r.Route("/api/connections", func(r chi.Router) {
		r.Get("/", connHandler.List)
		r.Post("/", connHandler.Create)
		r.Post("/test-config", connHandler.TestConfig)
		r.Put("/arrange", connHandler.Arrange)

		r.Route("/{id}", func(r chi.Router) {
			r.Put("/", connHandler.Update)
			r.Put("/visible-schemas", connHandler.UpdateVisibleSchemas)
			r.Put("/folder", connHandler.UpdateFolder)
			r.Delete("/", connHandler.Delete)
			r.Post("/test", connHandler.Test)
			r.Get("/info", connHandler.Info)
			r.Get("/stats", connHandler.ServerStats)
			r.Get("/databases", connHandler.Databases)
			r.Get("/objects", objHandler.ListObjects)
			r.Get("/find-value", objHandler.FindValue)
			r.Get("/foreign-keys", objHandler.ForeignKeys)
			r.Post("/keys", dataHandler.CreateKey)
			r.Get("/objects/{name}/info", objHandler.GetObjectInfo)
			r.Get("/objects/{name}/schema", objHandler.GetSchema)
			r.Get("/objects/{name}/ddl", objHandler.GetDDL)
			r.Get("/objects/{name}/data", dataHandler.GetData)
			r.Post("/mutate", dataHandler.Mutate)
			r.Post("/objects/{name}/copy-to", dataHandler.CopyObject)
			r.Get("/objects/{name}/export", dataHandler.ExportObject)
			r.Get("/objects/{name}/fields.csv", dataHandler.ExportFields)
			r.Get("/objects/{name}/fields-preview.csv", dataHandler.PreviewFields)
			r.Get("/objects/{name}/proto", dataHandler.GetTopicProto)
			r.Put("/objects/{name}/proto", dataHandler.PutTopicProto)
			r.Delete("/objects/{name}/proto", dataHandler.DeleteTopicProto)
			r.Post("/mutate/bulk", dataHandler.MutateBulk)
			r.Post("/produce", dataHandler.Produce)
			r.Post("/consumer-groups/reset", dataHandler.ResetGroupOffsets)
			r.Post("/ddl", ddlHandler.Execute)
			r.Post("/execute", sqlHandler.Execute)
			r.Post("/execute-multi", sqlHandler.ExecuteMulti)
			r.Get("/sessions/{session}", sqlHandler.SessionState)
			r.Delete("/sessions/{session}", sqlHandler.EndSession)
			r.Post("/explain", sqlHandler.Explain)
			r.Post("/analyze", sqlHandler.Analyze)
			r.Get("/completions", sqlHandler.Completions)
			r.Get("/sql-catalog", sqlHandler.SQLCatalog)
			r.Get("/history", sqlHandler.History)
			r.Delete("/history", sqlHandler.ClearHistory)
		})
	})

	r.Route("/api/exports", func(r chi.Router) {
		r.Get("/", dataHandler.ListExports)
		r.Delete("/{exportID}", dataHandler.CancelExport)
	})

	r.Route("/api/links", func(r chi.Router) {
		r.Get("/", linksHandler.List)
		r.Post("/", linksHandler.Create)
		r.Delete("/{id}", linksHandler.Delete)
		r.Put("/{id}", linksHandler.Update)
	})

	r.Route("/api/trash", func(r chi.Router) {
		r.Get("/", connHandler.ListTrash)
		r.Post("/{id}/restore", connHandler.RestoreTrashed)
		r.Delete("/{id}", connHandler.PurgeTrashed)
	})

	r.Get("/api/protos/recent", dataHandler.ListRecentProtos)

	r.Route("/api/folders", func(r chi.Router) {
		r.Get("/", foldersHandler.List)
		r.Post("/", foldersHandler.Create)
		r.Put("/arrange", foldersHandler.Arrange)
		r.Put("/{id}", foldersHandler.Update)
		r.Delete("/{id}", foldersHandler.Delete)
	})

	return r
}
