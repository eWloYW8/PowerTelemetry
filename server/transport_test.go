package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"

	"github.com/eWloYW8/PowerTelemetry/api"
	"github.com/eWloYW8/PowerTelemetry/api/pb"
	"github.com/eWloYW8/PowerTelemetry/config"
	"github.com/eWloYW8/PowerTelemetry/security"
)

// Use a self-signed identity as both peers and their trust anchor. Switching
// the directory symlink replaces all mounted credential files together.
func projectIdentity(t *testing.T, root string, serial int64) config.TLSConfig {
	t.Helper()
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := fmt.Sprint(serial)
	cert := &x509.Certificate{
		SerialNumber:          big.NewInt(serial),
		Subject:               pkix.Name{CommonName: id},
		DNSNames:              []string{"telemetry.test"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, public, private)
	if err != nil {
		t.Fatal(err)
	}
	key, err := x509.MarshalPKCS8PrivateKey(private)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, id)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for name, block := range map[string]*pem.Block{
		"tls.crt": {Type: "CERTIFICATE", Bytes: der},
		"tls.key": {Type: "PRIVATE KEY", Bytes: key},
	} {
		if err := os.WriteFile(filepath.Join(dir, name), pem.EncodeToMemory(block), 0600); err != nil {
			t.Fatal(err)
		}
	}
	current := filepath.Join(root, "current")
	if err := os.Symlink(id, current+".new"); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(current+".new", current); err != nil {
		t.Fatal(err)
	}
	return config.TLSConfig{
		CertFile:           filepath.Join(current, "tls.crt"),
		KeyFile:            filepath.Join(current, "tls.key"),
		CAFile:             filepath.Join(current, "tls.crt"),
		ServerNameOverride: "telemetry.test",
	}
}

func registerTestStream(t *testing.T, addr string, client *tls.Config, waitForReady bool) error {
	t.Helper()
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(credentials.NewTLS(client)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	stream, err := pb.NewTelemetryServiceClient(conn).StreamTelemetry(ctx, grpc.WaitForReady(waitForReady))
	if err != nil {
		return err
	}
	err = stream.Send(&pb.AgentMessage{
		Kind:         string(api.MessageKindRegister),
		Registration: &pb.Registration{NodeId: t.Name()},
	})
	if err != nil {
		return err
	}
	ack, err := stream.Recv()
	if err == nil && ack.GetAck().GetNodeId() != t.Name() {
		t.Fatalf("unexpected registration response %v", ack)
	}
	return err
}

func TestServerCredentialRotationAndShutdown(t *testing.T) {
	root := t.TempDir()
	cfg := config.DefaultServerConfig()
	cfg.TLS = projectIdentity(t, root, 1)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	cfg.GRPCListen = listener.Addr().String()
	cfg.HTTPListen = "127.0.0.1:0"
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	srv := New(cfg, zerolog.Nop())
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.Run(ctx) }()

	original, err := security.LoadClientTLSConfig(cfg.TLS)
	if err != nil {
		t.Fatal(err)
	}
	original.ClientSessionCache = tls.NewLRUClientSessionCache(1)
	if err := registerTestStream(t, cfg.GRPCListen, original, true); err != nil {
		t.Fatal(err)
	}

	t.Run("renewed files apply to new connections", func(t *testing.T) {
		projectIdentity(t, root, 2)
		renewed, err := security.LoadClientTLSConfig(cfg.TLS)
		if err != nil {
			t.Fatal(err)
		}
		if err := registerTestStream(t, cfg.GRPCListen, renewed, false); err != nil {
			t.Fatalf("register with renewed certificates: %v", err)
		}
		retired := renewed.Clone()
		retired.Certificates = original.Certificates
		retired.ClientSessionCache = original.ClientSessionCache
		if err := registerTestStream(t, cfg.GRPCListen, retired, false); err == nil {
			t.Error("client signed by retired trust anchor was accepted")
		}
		olderTLS := renewed.Clone()
		olderTLS.MinVersion = tls.VersionTLS12
		olderTLS.MaxVersion = tls.VersionTLS12
		if err := registerTestStream(t, cfg.GRPCListen, olderTLS, false); err == nil {
			t.Error("server accepted TLS 1.2")
		}
	})

	t.Run("shutdown with active telemetry stream", func(t *testing.T) {
		stop()
		select {
		case err := <-done:
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("unexpected shutdown error: %v", err)
			}
		case <-time.After(2 * time.Second):
			t.Error("server failed to exit with an active stream")
		}
	})
}

func TestClosingOldStreamPreservesReplacementSession(t *testing.T) {
	srv := New(config.DefaultServerConfig(), zerolog.Nop())
	old := &nodeSession{nodeID: "node"}
	replacement := &nodeSession{nodeID: "node"}
	srv.registerSession(old)
	srv.registerSession(replacement)
	pending := srv.registerPending("command", replacement.nodeID)

	srv.unregisterSession(old)
	active, ok := srv.getSession("node")
	if !ok || active != replacement {
		t.Error("closing old stream removed the replacement")
	}
	snapshot, err := srv.store.GetNodeSnapshot("node")
	if err != nil || !snapshot.Connected {
		t.Errorf("replacement marked offline: %+v, %v", snapshot, err)
	}
	select {
	case res := <-pending:
		t.Fatalf("closing old stream failed a pending command on the replacement: %+v", res)
	default:
	}
	srv.unregisterSession(replacement)
	select {
	case res := <-pending:
		if res == nil || res.Success || res.CommandID != "command" {
			t.Errorf("unexpected disconnect result: %+v", res)
		}
	default:
		t.Error("closing the current stream left its command pending")
	}
}
