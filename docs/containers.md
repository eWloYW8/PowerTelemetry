# Container images

| Component | Image | Platforms |
| --- | --- | --- |
| Server with web dashboard | `ghcr.io/ewloyw8/powertelemetry-server` | `linux/amd64`, `linux/arm64` |
| Node agent | `ghcr.io/ewloyw8/powertelemetry-agent` | `linux/amd64`, `linux/arm64` |

Each branch push publishes both images with the tag `sha-<full-commit-SHA>` for the tip of that push. When both builds succeed for the current tip of the default branch, the workflow also updates `latest`. It authenticates to GHCR with the repository's `GITHUB_TOKEN` and `packages: write` permission. [Publishing workflow](../.github/workflows/ghcr.yaml)

To build the images locally, run these commands from the repository root.

```sh
docker build --target server -t powertelemetry-server:dev .
docker build --target agent -t powertelemetry-agent:dev .
```

A plain `docker build -t powertelemetry:dev .` produces a combined image containing both executables. For cluster installation, see the [Kubernetes deployment guide](kubernetes.md).
