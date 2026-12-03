FROM --platform=$BUILDPLATFORM node:22-alpine AS web
RUN apk add --no-cache bash && npm install --global pnpm@10.18.3
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY api /src/api
COPY agent /src/agent
COPY web ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm run proto:gen && pnpm build

FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends protobuf-compiler \
    && rm -rf /var/lib/apt/lists/*
RUN go install google.golang.org/protobuf/cmd/protoc-gen-go@v1.34.1 \
    && go install google.golang.org/grpc/cmd/protoc-gen-go-grpc@v1.5.1
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY Makefile ./
COPY api ./api
COPY agent ./agent
RUN make proto
COPY cmd ./cmd
COPY config ./config
COPY logging ./logging
COPY security ./security

# NVML needs cgo. Use a target C compiler when building on a different CPU.
ARG BUILDARCH
ARG TARGETARCH
RUN if [ "$BUILDARCH" != "$TARGETARCH" ]; then \
      case "$TARGETARCH" in \
        arm64) triple=aarch64-linux-gnu ;; \
        amd64) triple=x86_64-linux-gnu ;; \
        *) echo "Unsupported cross-compilation target: $TARGETARCH" >&2; exit 1 ;; \
      esac && \
      apt-get update && apt-get install -y --no-install-recommends "gcc-$triple" "libc6-dev-$TARGETARCH-cross" && \
      rm -rf /var/lib/apt/lists/* && go env -w CC="$triple-gcc"; \
    fi
ENV GOARCH=$TARGETARCH CGO_ENABLED=1

FROM build AS agent-build
RUN go build -trimpath -ldflags="-s -w" -o /out/powertelemetry-agent ./cmd/powertelemetry-agent

FROM build AS server-build
COPY server ./server
COPY --from=web /src/web/out/ ./server/ui_dist/
RUN go build -trimpath -ldflags="-s -w" -o /out/powertelemetry-server ./cmd/powertelemetry-server

FROM debian:bookworm-slim AS runtime
WORKDIR /opt/powertelemetry
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/

FROM runtime AS agent
COPY --from=agent-build /out/powertelemetry-agent /usr/local/bin/
CMD ["/usr/local/bin/powertelemetry-agent", "-config", "/etc/powertelemetry/config/agent.yaml"]

FROM runtime AS server
COPY --from=server-build /out/powertelemetry-server /usr/local/bin/
EXPOSE 9080 9443
CMD ["/usr/local/bin/powertelemetry-server", "-config", "/etc/powertelemetry/config/server.yaml"]

# Plain docker build still produces the image containing both commands.
FROM server AS combined
COPY --from=agent /usr/local/bin/powertelemetry-agent /usr/local/bin/
