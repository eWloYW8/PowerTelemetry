{{- define "powertelemetry.tlsConfig" -}}
ca_file: /etc/powertelemetry/tls/ca.crt
cert_file: /etc/powertelemetry/tls/tls.crt
key_file: /etc/powertelemetry/tls/tls.key
{{- end -}}

{{- define "powertelemetry.serverConfig" -}}
{{- $endpoints := dict "grpc_listen" ":9443" "http_listen" "127.0.0.1:9080" "local_http_only" true -}}
{{- $tls := dict "tls" (include "powertelemetry.tlsConfig" . | fromYaml) -}}
{{- mergeOverwrite (deepCopy .Values.server.config) $endpoints $tls | toYaml -}}
{{- end -}}

{{- define "powertelemetry.agentConfig" -}}
{{- $endpoint := printf "%s-server.%s.svc:9443" .Release.Name .Release.Namespace -}}
{{- $transport := dict "server_address" $endpoint "tls" (include "powertelemetry.tlsConfig" . | fromYaml) -}}
{{- mergeOverwrite (deepCopy .Values.agent.config) $transport | toYaml -}}
{{- end -}}

{{- define "powertelemetry.serverLabels" -}}
app.kubernetes.io/name: powertelemetry
app.kubernetes.io/instance: {{ .Release.Name | quote }}
app.kubernetes.io/component: server
{{- end -}}
