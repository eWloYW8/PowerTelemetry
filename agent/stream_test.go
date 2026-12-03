package agent

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"google.golang.org/grpc"

	"github.com/eWloYW8/PowerTelemetry/api/pb"
	"github.com/eWloYW8/PowerTelemetry/config"
)

// A half-open stream keeps the other operation blocked until the RPC itself
// is canceled, as can happen while one direction is under flow control.
type halfOpenClient struct{ failSend bool }

func (c halfOpenClient) StreamTelemetry(ctx context.Context, _ ...grpc.CallOption) (pb.TelemetryService_StreamTelemetryClient, error) {
	return &halfOpenStream{ctx: ctx, sending: make(chan struct{}), failSend: c.failSend}, nil
}

type halfOpenStream struct {
	grpc.ClientStream
	ctx      context.Context
	sending  chan struct{}
	failSend bool
}

func (s *halfOpenStream) Send(msg *pb.AgentMessage) error {
	if msg.GetRegistration() != nil {
		return nil
	}
	close(s.sending)
	if s.failSend {
		return io.ErrClosedPipe
	}
	<-s.ctx.Done()
	return s.ctx.Err()
}

func (s *halfOpenStream) Recv() (*pb.ServerMessage, error) {
	<-s.sending
	if !s.failSend {
		return nil, io.ErrClosedPipe
	}
	<-s.ctx.Done()
	return nil, s.ctx.Err()
}

func TestStreamFailureUnblocksOtherDirection(t *testing.T) {
	for _, test := range []struct {
		name     string
		failSend bool
	}{{"send", true}, {"receive", false}} {
		t.Run(test.name, func(t *testing.T) {
			cfg := config.DefaultAgentConfig()
			cfg.Report.Heartbeat = time.Millisecond
			a := &Agent{cfg: cfg}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			err := a.runStream(ctx, halfOpenClient{failSend: test.failSend})
			if ctx.Err() != nil {
				t.Fatal("stream failure blocked until the agent context expired")
			}
			if !errors.Is(err, io.ErrClosedPipe) {
				t.Fatalf("unexpected stream error: %v", err)
			}
		})
	}
}
