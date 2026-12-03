package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rs/zerolog"
	"gopkg.in/yaml.v3"

	"github.com/eWloYW8/PowerTelemetry/config"
)

func TestLocalHTTPOnly(t *testing.T) {
	cfg := config.DefaultServerConfig()
	if err := yaml.Unmarshal([]byte("local_http_only: true\n"), &cfg); err != nil {
		t.Fatal(err)
	}
	router := New(cfg, zerolog.Nop()).newRouter()
	for _, tc := range []struct {
		name    string
		host    string
		origins []string
		want    int
	}{
		{"local CLI", "127.0.0.1:9080", nil, 200},
		{"local browser", "localhost:9080", []string{"http://localhost:9080"}, 200},
		{"IPv4 loopback range", "127.0.0.2", []string{"http://127.0.0.2"}, 200},
		{"IPv6 loopback", "[::1]:9090", []string{"http://[::1]:9090"}, 200},
		{"default HTTP port", "LOCALHOST:80", []string{"http://localhost"}, 200},
		{"remote host", "telemetry.example:9080", nil, 403},
		{"remote IP", "192.0.2.1", nil, 403},
		{"different origin", "localhost:9080", []string{"http://example.com"}, 403},
		{"different port", "localhost:9080", []string{"http://localhost:9081"}, 403},
		{"different scheme", "localhost:9080", []string{"https://localhost:9080"}, 403},
		{"opaque origin", "localhost", []string{"null"}, 403},
		{"empty origin header", "localhost", []string{""}, 403},
		{"multiple origin headers", "localhost", []string{"http://localhost", "http://example.com"}, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/healthz", nil)
			req.Host = tc.host
			for _, origin := range tc.origins {
				req.Header.Add("Origin", origin)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Errorf("status = %d, want %d", w.Code, tc.want)
			}
		})
	}

	for method, path := range map[string]string{
		http.MethodGet:  "/api/ws/metrics",
		http.MethodPost: "/api/nodes/test/commands",
	} {
		req := httptest.NewRequest(method, path, nil)
		req.Host = "localhost:9080"
		req.Header.Set("Origin", "http://example.com")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Errorf("%s %s status = %d, want 403", method, path, w.Code)
		}
	}
}

func TestStandaloneHTTPAllowsRemoteHost(t *testing.T) {
	router := New(config.DefaultServerConfig(), zerolog.Nop()).newRouter()
	req := httptest.NewRequest(http.MethodGet, "http://telemetry.example/api/healthz", nil)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Errorf("status = %d, want 200", w.Code)
	}
}
