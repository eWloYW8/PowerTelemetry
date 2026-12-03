package amdgpu

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStaticDeviceNameFromHostUdev(t *testing.T) {
	root := t.TempDir()
	udev := filepath.Join(root, "run/udev/data")
	if err := os.MkdirAll(udev, 0755); err != nil {
		t.Fatal(err)
	}
	addr := "0000:ff:10.0"
	if err := os.WriteFile(filepath.Join(udev, "+pci:"+addr), []byte("E:ID_MODEL_FROM_DATABASE=Fixture Radeon\n"), 0644); err != nil {
		t.Fatal(err)
	}
	info := &deviceInfo{pciAddr: addr, devPath: filepath.Join(root, "pci", addr)}
	populateStatic(info, root)
	if info.name != "Fixture Radeon" {
		t.Fatalf("got model name %q", info.name)
	}
}
