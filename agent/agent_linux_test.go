package agent

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/eWloYW8/PowerTelemetry/config"
)

func TestNodeIdentityUsesConfiguredHost(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{"etc", "usr/lib"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0755); err != nil {
			t.Fatal(err)
		}
	}
	for path, content := range map[string]string{
		"usr/lib/os-release": "PRETTY_NAME=\"Fixture Linux\"\n",
		"etc/machine-id":     "fixture-machine-id\n",
		"agent.yaml":         fmt.Sprintf("node_id: kube-node\nhost_root: %q\n", root),
	} {
		if err := os.WriteFile(filepath.Join(root, path), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink("/usr/lib/os-release", filepath.Join(root, "etc/os-release")); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.LoadAgentConfig(filepath.Join(root, "agent.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	nodeID, basic, err := collectNodeIdentity(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if nodeID != "kube-node" || basic.Hostname != "kube-node" || basic.OS != "Fixture Linux" || basic.MachineID != "fixture-machine-id" {
		t.Errorf("unexpected identity: id %q, hostname %q, OS %q, expected machine ID %t", nodeID, basic.Hostname, basic.OS, basic.MachineID == "fixture-machine-id")
	}
}
