# PowerTelemetry

PowerTelemetry collects hardware metrics from multiple nodes and provides a web dashboard for monitoring power usage and adjusting CPU and GPU settings.

## 容器镜像

每次向 GitHub 的任意分支推送提交，[构建工作流](.github/workflows/ghcr.yaml) 都会为本次推送的最新提交发布两份 Linux 镜像，均支持 `amd64` 和 `arm64`。

| 组件 | GHCR 镜像 |
| --- | --- |
| Server（含 Web 面板） | `ghcr.io/ewloyw8/powertelemetry-server` |
| Agent | `ghcr.io/ewloyw8/powertelemetry-agent` |

两份镜像使用相同的 `sha-<完整提交 SHA>` 标签。默认分支的当前提交构建成功后，工作流也会更新 `latest`。发布使用仓库自带的 `GITHUB_TOKEN`，需要 `packages: write` 权限。私有镜像可通过 Helm 的 `image.pullSecrets` 配置拉取凭据。

## Kubernetes 部署

Helm Chart 默认在一个 Linux 控制平面节点上运行 Server，在每个 Linux 节点（含控制平面）运行一个特权 Agent。Agent 使用 Kubernetes 节点名注册，通过集群内 Service 和双向 TLS 连接 Server。节点会话保存在 Server 内存中，Server 重启后 Agent 会自动重连。

### 安装和访问

集群需要可调度的控制平面节点，并允许在专用命名空间运行特权 Pod。默认使用已安装的 [cert-manager](https://cert-manager.io/docs/installation/) 管理证书。Chart 默认使用上述 GHCR 镜像。以下命令将两端固定到当前检出且已发布的提交。

```sh
TAG="sha-$(git rev-parse HEAD)"
kubectl apply -f deploy/namespace.yaml
helm upgrade --install powertelemetry ./charts/powertelemetry -n powertelemetry \
  --set-string image.tag="$TAG" --wait

kubectl -n powertelemetry get deployment,daemonset,pod -o wide
kubectl -n powertelemetry port-forward deployment/powertelemetry-server 9080:9080
```

打开 `http://localhost:9080` 查看已注册的节点。控制面板可以下发硬件和进程命令，因此默认只监听 Server Pod 的回环地址。集群内 Service 仅提供 Agent 使用的 gRPC 端口 9443。

### 配置

[默认配置](charts/powertelemetry/values.yaml) 可复制为站点专用 values 文件，安装或升级时通过 `-f site-values.yaml` 传入。需要原生 YAML 时，可用 `helm template powertelemetry ./charts/powertelemetry -n powertelemetry -f site-values.yaml` 输出全部应用资源。运行时配置通过 Kubernetes 卷挂载。

| 配置 | 对应资源和行为 |
| --- | --- |
| `image.serverRepository`、`image.agentRepository`、`image.tag` | 为两端指定镜像仓库和共同的版本标签。使用自建的合并镜像时，设置 `image.repository` 可覆盖两个仓库。 |
| `server.config`、`agent.config` | 各生成一份 ConfigMap。例如 `agent.config.report.intervals.process: 10s` 调整进程采样周期。通过 Helm 更新配置会触发对应工作负载重建。 |
| `server.nodeSelectorTerms` | Deployment 默认识别 `control-plane` 和旧版 `master` 标签。控制平面由云厂商托管时，可改为自选管理节点的标签。 |
| `agent.profiles` | 每个节点按列表顺序命中第一组标签；未命中时运行通用 Agent。每组可声明 `runtimeClassName`、环境变量和带类型的设备 `hostPath`。values 文件中附有字符设备示例。 |
| `tls.certManager` | 默认通过命名空间内的 Issuer、Certificate 生成独立的 CA 和两份叶证书 Secret。使用已有 PKI 时设为 `false`，以 Kubernetes Secret 提供 `<release>-server-tls`、`<release>-agent-tls`，每份包含 `ca.crt`、`tls.crt`、`tls.key`。两端须互信，证书分别具备 serverAuth、clientAuth，服务端 DNS SAN 包含 `<release>-server.<namespace>.svc`。 |

**设备和宿主机视图。** Agent 使用宿主机 PID 和网络命名空间，从宿主机读取进程、网卡和文件系统信息。CPU 功耗、AMD GPU 和 InfiniBand 通过宿主机 sysfs 发现，调频和功耗控制需要可写的 `/sys`。设备挂载按节点配置；特权容器拥有广泛的宿主机权限，设备列表用于交付路径。

**NVIDIA 节点。** 默认配置匹配 `nvidia.com/gpu.present=true`，在支持 NVML 的 Linux amd64 或 arm64 节点通过 NVIDIA Container Toolkit 获取 GPU 与驱动库，无需占用工作负载的 GPU 配额。节点需已配置 NVIDIA 驱动及运行时。如果集群已配置 `nvidia` handler，但缺少同名 RuntimeClass，可应用 [RuntimeClass 清单](deploy/nvidia-runtimeclass.yaml)。如果默认运行时已提供 NVIDIA 支持，可将该 profile 的 `runtimeClassName` 设为空。现有 NVIDIA Agent 初始化时会尝试设置 GPU 核心和显存的锁频范围。
