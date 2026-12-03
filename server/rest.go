package server

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"google.golang.org/protobuf/proto"

	cpupb "github.com/eWloYW8/PowerTelemetry/agent/modules/cpu/pb"
	gpupb "github.com/eWloYW8/PowerTelemetry/agent/modules/gpu/pb"
	processpb "github.com/eWloYW8/PowerTelemetry/agent/modules/process/pb"
	"github.com/eWloYW8/PowerTelemetry/api"
	pb "github.com/eWloYW8/PowerTelemetry/api/pb"
)

const maxProtoPayloadBytes = 1 << 20

func (s *Server) newRouter() http.Handler {
	r := chi.NewRouter()
	r.Use(s.httpLogMiddleware)
	if s.cfg.LocalHTTPOnly {
		r.Use(requireLocalHTTP)
	}
	uiStatic := s.newUIStaticHandler()

	r.Get("/api/healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeProto(w, http.StatusOK, &pb.HealthzResponse{Status: "ok", TimeUnixNano: time.Now().UnixNano()})
	})
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/api/healthz", http.StatusTemporaryRedirect)
	})

	r.Route("/api", func(r chi.Router) {
		r.Get("/nodes", s.handleListNodes)
		r.Get("/nodes/{nodeID}", s.handleGetNode)
		r.Get("/nodes/{nodeID}/modules", s.handleGetNodeModules)
		r.Get("/ws/metrics", s.handleWSMetrics)

		r.Post("/nodes/{nodeID}/commands", s.handleDispatchCommand)
		r.Post("/nodes/{nodeID}/commands/{commandType}", s.handleDispatchCommandByType)
	})

	r.Handle("/*", uiStatic)

	return r
}

func requireLocalHTTP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authority, err := url.Parse("http://" + r.Host)
		if err != nil || authority.Host != r.Host {
			http.Error(w, "loopback host required", http.StatusForbidden)
			return
		}
		hostname := strings.ToLower(authority.Hostname())
		if hostname != "localhost" && !net.ParseIP(hostname).IsLoopback() {
			http.Error(w, "loopback host required", http.StatusForbidden)
			return
		}
		if origins := r.Header.Values("Origin"); len(origins) > 0 {
			origin := strings.ToLower(origins[0])
			expected := "http://" + strings.ToLower(r.Host)
			if port := authority.Port(); port == "" || port == "80" {
				// Browsers omit the default HTTP port from the serialized origin.
				expected = strings.TrimSuffix(expected, ":80")
				origin = strings.TrimSuffix(origin, ":80")
			}
			if len(origins) != 1 || origin != expected {
				http.Error(w, "same HTTP origin required", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

type httpStatusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (r *httpStatusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func (r *httpStatusRecorder) Write(p []byte) (int, error) {
	n, err := r.ResponseWriter.Write(p)
	r.bytes += n
	return n, err
}

func (r *httpStatusRecorder) Flush() {
	if flusher, ok := r.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func (r *httpStatusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hijacker, ok := r.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, http.ErrNotSupported
	}
	return hijacker.Hijack()
}

func (r *httpStatusRecorder) Push(target string, opts *http.PushOptions) error {
	if pusher, ok := r.ResponseWriter.(http.Pusher); ok {
		return pusher.Push(target, opts)
	}
	return http.ErrNotSupported
}

func (s *Server) httpLogMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &httpStatusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)

		event := s.log.With().
			Str("method", r.Method).
			Str("path", r.URL.Path).
			Int("status", rec.status).
			Int("bytes", rec.bytes).
			Dur("duration", time.Since(start)).
			Str("remote_addr", r.RemoteAddr).
			Logger()

		switch {
		case rec.status >= 500:
			event.Error().Msg("http request")
		case rec.status >= 400:
			event.Warn().Msg("http request")
		case r.URL.Path == "/api/healthz":
			event.Debug().Msg("http request")
		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/api/nodes/"):
			event.Info().Msg("http request")
		default:
			event.Debug().Msg("http request")
		}
	})
}

func (s *Server) handleListNodes(w http.ResponseWriter, _ *http.Request) {
	snapshots := s.store.ListNodeSnapshots()
	out := &pb.ListNodesResponse{
		Nodes: make([]*pb.NodeSnapshot, 0, len(snapshots)),
	}
	for _, snapshot := range snapshots {
		out.Nodes = append(out.Nodes, toPBNodeSnapshot(snapshot))
	}
	writeProto(w, http.StatusOK, out)
}

func (s *Server) handleGetNode(w http.ResponseWriter, r *http.Request) {
	nodeID := chi.URLParam(r, "nodeID")
	snapshot, err := s.store.GetNodeSnapshot(nodeID)
	if err != nil {
		writeError(w, http.StatusNotFound, err)
		return
	}
	writeProto(w, http.StatusOK, toPBNodeSnapshot(snapshot))
}

func (s *Server) handleGetNodeModules(w http.ResponseWriter, r *http.Request) {
	nodeID := chi.URLParam(r, "nodeID")
	snapshot, err := s.store.GetNodeSnapshot(nodeID)
	if err != nil {
		writeError(w, http.StatusNotFound, err)
		return
	}
	modules := make([]*pb.ModuleRegistration, 0, 8)
	if regPB := api.ToPBRegistration(snapshot.Registration); regPB != nil {
		modules = append(modules, regPB.GetModules()...)
	}
	writeProto(w, http.StatusOK, &pb.NodeModulesResponse{Modules: modules})
}

func (s *Server) handleDispatchCommand(w http.ResponseWriter, r *http.Request) {
	nodeID := chi.URLParam(r, "nodeID")

	var pbCmd pb.Command
	if err := decodeProto(r, &pbCmd); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if pbCmd.GetType() == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("missing command type"))
		return
	}
	cmd := api.FromPBCommand(&pbCmd)
	if cmd == nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid command payload"))
		return
	}
	cmd.Type = api.CommandType(pbCmd.GetType())
	s.executeCommand(w, r, nodeID, cmd)
}

func (s *Server) handleDispatchCommandByType(w http.ResponseWriter, r *http.Request) {
	nodeID := chi.URLParam(r, "nodeID")
	commandType := chi.URLParam(r, "commandType")
	if commandType == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("missing command type"))
		return
	}

	raw, err := readRawProto(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	payload, err := parseCommandPayloadPB(api.CommandType(commandType), raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	s.executeCommand(w, r, nodeID, &api.Command{
		Type:    api.CommandType(commandType),
		Payload: payload,
	})
}

func parseCommandPayloadPB(commandType api.CommandType, raw []byte) (any, error) {
	switch commandType {
	case "cpu_scaling_range":
		var payload cpupb.ScalingRangeCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode cpu_scaling_range payload: %w", err)
		}
		return &payload, nil
	case "cpu_governor":
		var payload cpupb.GovernorCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode cpu_governor payload: %w", err)
		}
		return &payload, nil
	case "cpu_uncore_range":
		var payload cpupb.UncoreRangeCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode cpu_uncore_range payload: %w", err)
		}
		return &payload, nil
	case "cpu_power_cap":
		var payload cpupb.PowerCapCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode cpu_power_cap payload: %w", err)
		}
		return &payload, nil
	case "gpu_clock_range":
		var payload gpupb.ClockRangeCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode gpu_clock_range payload: %w", err)
		}
		return &payload, nil
	case "gpu_power_cap":
		var payload gpupb.PowerCapCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode gpu_power_cap payload: %w", err)
		}
		return &payload, nil
	case "process_signal":
		var payload processpb.SignalCommand
		if err := proto.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("decode process_signal payload: %w", err)
		}
		return &payload, nil
	default:
		return nil, fmt.Errorf("unsupported command type %s", commandType)
	}
}

func (s *Server) executeCommand(w http.ResponseWriter, r *http.Request, nodeID string, cmd *api.Command) {
	ctx := context.WithoutCancel(r.Context())
	var cancel context.CancelFunc
	if s.cfg.CommandTimeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, s.cfg.CommandTimeout)
		defer cancel()
	}
	res, err := s.dispatchCommand(ctx, nodeID, cmd)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	writeProto(w, http.StatusOK, api.ToPBCommandResult(res))
}

func decodeProto(r *http.Request, dst proto.Message) error {
	if dst == nil {
		return fmt.Errorf("nil protobuf target")
	}
	raw, err := readRawProto(r)
	if err != nil {
		return err
	}
	if len(raw) == 0 {
		return fmt.Errorf("empty protobuf payload")
	}
	if err := proto.Unmarshal(raw, dst); err != nil {
		return fmt.Errorf("decode protobuf payload: %w", err)
	}
	return nil
}

func readRawProto(r *http.Request) ([]byte, error) {
	defer r.Body.Close()
	payload, err := io.ReadAll(io.LimitReader(r.Body, maxProtoPayloadBytes))
	if err != nil {
		return nil, err
	}
	return payload, nil
}

func writeProto(w http.ResponseWriter, code int, msg proto.Message) {
	if msg == nil {
		w.WriteHeader(code)
		return
	}
	payload, err := proto.Marshal(msg)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/x-protobuf")
	w.WriteHeader(code)
	_, _ = w.Write(payload)
}

func writeError(w http.ResponseWriter, code int, err error) {
	writeProto(w, code, &pb.ErrorResponse{
		Error:        err.Error(),
		TimeUnixNano: time.Now().UnixNano(),
	})
}

func toPBNodeSnapshot(snapshot api.NodeSnapshot) *pb.NodeSnapshot {
	return &pb.NodeSnapshot{
		NodeId:           snapshot.NodeID,
		Connected:        snapshot.Connected,
		LastSeenUnixNano: snapshot.LastSeen,
		SourceIp:         snapshot.SourceIP,
		Registration:     api.ToPBRegistration(snapshot.Registration),
	}
}
