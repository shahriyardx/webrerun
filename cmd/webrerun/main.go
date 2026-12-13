package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/api"
	"webrerun/internal/auth"
	"webrerun/internal/blob"
	"webrerun/internal/ch"
	"webrerun/internal/config"
	"webrerun/internal/httpx"
	"webrerun/internal/ingest"
	"webrerun/internal/janitor"
	"webrerun/internal/kv"
	"webrerun/internal/writer"
	"webrerun/web"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		if err := runResetPassword(ctx, os.Args[2:], os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "reset-password:", err)
			os.Exit(1)
		}
		return
	}
	if err := run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		slog.Error("WebRerun stopped", "error", err)
		os.Exit(1)
	}
}

func run(parent context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	var nc *nats.Conn
	err = retry(ctx, "NATS connection", func() error {
		var err error
		nc, err = nats.Connect(cfg.NATSURL, nats.Name("webrerun-"+cfg.NodeID), nats.Timeout(3*time.Second), nats.MaxReconnects(-1), nats.RetryOnFailedConnect(false))
		return err
	})
	if err != nil {
		return err
	}
	defer nc.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		return err
	}
	var state *kv.Store
	if err = retry(ctx, "JetStream setup", func() error {
		var err error
		state, err = kv.Open(ctx, js, cfg.NATSReplicas)
		return err
	}); err != nil {
		return err
	}
	defer state.Close()

	ingestRole := cfg.Role == "all" || cfg.Role == "ingest"
	writes := cfg.Role == "all" || cfg.Role == "writer"
	apiRole := cfg.Role == "all" || cfg.Role == "api"
	// The public port serves intake, the API, sign-in and the dashboard; the
	// private port keeps only health and writer failover.
	public := http.NewServeMux()
	if ingestRole {
		intake := ingest.New(state, cfg.Partitions, cfg.IngestRate, cfg.TrustProxy, web.Recorder())
		public.Handle("/v1/", intake)
		public.Handle("/r.js", intake)
	}
	private := http.NewServeMux()
	private.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if !nc.IsConnected() {
			httpx.Error(w, 503, "recording queue disconnected")
			return
		}
		httpx.JSON(w, 200, map[string]string{"status": "ok"})
	})

	var jobs []func(context.Context)
	var storage blob.Store
	var wr *writer.Writer
	if writes || apiRole {
		storage, err = blob.Open(cfg.BlobURL)
		if err != nil {
			return err
		}
		defer storage.Close()
		index, err := ch.Open(cfg.ClickHouseURL)
		if err != nil {
			return err
		}
		if err = retry(ctx, "ClickHouse migration", func() error {
			call, done := context.WithTimeout(ctx, 10*time.Second)
			defer done()
			return index.Migrate(call, state.Settings().RetentionDays)
		}); err != nil {
			return err
		}
		key, err := state.Secret(ctx, "internal")
		if err != nil {
			return err
		}
		if writes {
			advisories, err := writer.WatchMaxDeliveries(nc)
			if err != nil {
				return err
			}
			defer advisories.Unsubscribe()
			wr, err = writer.New(cfg.SpoolDir, storage, index, state.Settings, state)
			if err != nil {
				return err
			}
			defer wr.Close()
			private.Handle("/internal/live/", wr.LiveHandler(key))
			incoming := make(chan jetstream.Msg, 16)
			leases := writer.NewBalancer(state, cfg.NodeID, cfg.InternalURL, cfg.Partitions, incoming)
			wr.BindRegistration(leases)
			jobs = append(jobs, leases.Run, wr.RunUploads, func(ctx context.Context) { wr.Run(ctx, incoming) })
		}
		if apiRole {
			sessionKey, err := state.Secret(ctx, "session")
			if err != nil {
				return err
			}
			data := api.NewData(state, storage, index, key, cfg.Partitions)
			dashboard := api.New(state, index, index, data, api.Options{Origin: cfg.UIOrigin, IngestURL: cfg.PublicIngestURL,
				TrustProxy: cfg.TrustProxy, Signer: auth.NewSigner([]byte(sessionKey))}).Handler()
			public.Handle("/api/", dashboard)
			public.Handle("/auth/", dashboard)
			public.Handle("/mcp", dashboard)
			public.Handle("/oauth/", dashboard)
			public.Handle("/.well-known/", dashboard)
			public.Handle("/", web.UI())
			jobs = append(jobs, janitor.New(state, storage).Run)
			alerts, err := api.NewAlerts(state, index, cfg.UIOrigin, cfg.AlertWebhooks)
			if err != nil {
				return err
			}
			alerts, err = api.ConfigureAlertEmail(alerts, state, index, cfg.UIOrigin, cfg.AlertEmails, cfg.AlertSMTPURL, cfg.AlertEmailFrom)
			if err != nil {
				return err
			}
			if alerts != nil {
				jobs = append(jobs, alerts.Run)
			}
		}
	}

	privateServer := &http.Server{Addr: cfg.APIAddr, Handler: private, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 5 * time.Minute, IdleTimeout: 60 * time.Second}
	servers := []*http.Server{privateServer}
	if ingestRole || apiRole {
		// Recording exports from the API can take minutes to stream.
		write := 20 * time.Second
		if apiRole {
			write = 5 * time.Minute
		}
		servers = append(servers, &http.Server{Addr: cfg.Addr, Handler: public,
			ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: write, IdleTimeout: 60 * time.Second})
	}

	listeners := make([]net.Listener, 0, len(servers))
	for _, server := range servers {
		l, err := net.Listen("tcp", server.Addr)
		if err != nil {
			for _, open := range listeners {
				_ = open.Close()
			}
			return fmt.Errorf("listen on %s: %w", server.Addr, err)
		}
		listeners = append(listeners, l)
	}

	var wg sync.WaitGroup
	for _, job := range jobs {
		wg.Go(func() { job(ctx) })
	}
	errs := make(chan error, len(servers))
	for i, server := range servers {
		listener := listeners[i]
		wg.Go(func() {
			slog.Info("HTTP listener", "role", cfg.Role, "address", listener.Addr())
			if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errs <- err
			}
		})
	}

	select {
	case <-ctx.Done():
	case err = <-errs:
	}
	cancel()
	shutdown, done := context.WithTimeout(context.Background(), 20*time.Second)
	defer done()
	for _, server := range servers {
		if err := server.Shutdown(shutdown); err != nil {
			_ = server.Close()
		}
	}
	wg.Wait()
	if wr != nil {
		wr.Seal()
		if err := wr.Upload(shutdown); err != nil && shutdown.Err() == nil {
			slog.Warn("upload closed recordings", "error", err)
		}
	}
	return err
}

func retry(ctx context.Context, action string, operation func() error) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := operation(); err == nil {
			return nil
		} else {
			slog.Warn("startup retry", "action", action, "error", err)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
