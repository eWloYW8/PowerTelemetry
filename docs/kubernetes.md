# Kubernetes deployment

The Helm chart schedules one server on a Linux control-plane node and one privileged agent on each Linux node, including tainted nodes. Agents register with their Kubernetes node names and connect to the server over mutual TLS. The server keeps sessions in memory. Agents reconnect after a server restart.

## Install and open the dashboard

The chart needs a schedulable control-plane node, a namespace that permits privileged pods, and either cert-manager or the two TLS Secrets described below. [cert-manager installation](https://cert-manager.io/docs/installation/)

Run these commands from the repository root after the images for the checked-out commit have been published. [Container images and tags](containers.md)

```sh
TAG="sha-$(git rev-parse HEAD)"
kubectl apply -f deploy/namespace.yaml
helm upgrade --install powertelemetry ./charts/powertelemetry -n powertelemetry \
  --set-string image.tag="$TAG" --wait

kubectl -n powertelemetry get deployment,daemonset,pod -o wide
kubectl -n powertelemetry port-forward deployment/powertelemetry-server 9080:9080
```

Open `http://localhost:9080` to view registered nodes. The dashboard can issue hardware and process commands, so its HTTP endpoint binds to the server pod's loopback address. The ClusterIP Service exposes gRPC on port 9443 for agents.

## Configuration

Pass site-specific values with `-f site-values.yaml` on install or upgrade. To render the Kubernetes resources, run `helm template powertelemetry ./charts/powertelemetry -n powertelemetry -f site-values.yaml`. [Default values and device example](../charts/powertelemetry/values.yaml)

| Helm value | Effect |
| --- | --- |
| `image.serverRepository`, `image.agentRepository`, `image.tag` | Select the two image repositories and their shared tag. Set `image.repository` to use a combined image for both workloads. Use `image.pullSecrets` for private registry credentials. |
| `server.config`, `agent.config` | Each becomes a mounted ConfigMap. For example, set `agent.config.report.intervals.process` to `10s` to sample processes every ten seconds. A Helm configuration change rolls the affected pods. |
| `server.nodeSelectorTerms` | By default the server matches the `node-role.kubernetes.io/control-plane` or legacy `node-role.kubernetes.io/master` label. On a managed cluster with an inaccessible control plane, select a management node here. |
| `agent.profiles` | The first matching node label selects the agent's runtime class, environment and device mounts. Unmatched nodes run the generic agent. Helm replaces the profile list on override, so include every profile you want to keep. |
| `tls.certManager` | Defaults to `true`. Namespaced Issuer and Certificate resources provision the CA and the server and agent credentials. |

To use your own PKI, set `tls.certManager=false` and supply Secrets named `<release>-server-tls` and `<release>-agent-tls` in the release namespace. Each needs `ca.crt`, `tls.crt` and `tls.key`. Each endpoint must trust the other's issuer. Use `serverAuth` for the server certificate and `clientAuth` for the agent certificate. Include `<release>-server.<namespace>.svc` in the server's DNS SANs.

## Node hardware

Agents use the host PID and network namespaces to report host processes, interfaces and filesystems. CPU, AMD GPU and InfiniBand collectors use host sysfs. Clock and power controls need writable `/sys`. Profile device mounts expose selected paths on matching nodes. Privileged agents also have broad host access. For AMD CPU power sensors, see the [HSMP driver guide](amd-hsmp.md).

The NVIDIA profile matches `nvidia.com/gpu.present=true`. It uses the NVIDIA Container Toolkit to access GPUs and NVML on supported amd64 or arm64 nodes without reserving GPU capacity. If the node has the `nvidia` runtime handler but the cluster lacks the matching RuntimeClass, apply the [RuntimeClass manifest](../deploy/nvidia-runtimeclass.yaml). Set the profile's `runtimeClassName` to an empty string if the default runtime already supports NVIDIA. On startup, the agent attempts to set GPU core and memory clock ranges.
