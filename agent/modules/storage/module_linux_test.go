package storage

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	storagepb "github.com/eWloYW8/PowerTelemetry/agent/modules/storage/pb"
	"github.com/eWloYW8/PowerTelemetry/config"
)

func TestStorageRegistersAndSamplesHostMounts(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{"proc/1", "dev", "mnt/node data"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0755); err != nil {
			t.Fatal(err)
		}
	}
	for path, content := range map[string]string{
		"proc/1/mounts":  "/dev/fixture-device /mnt/node\\040data ext4 rw 0 0\n",
		"proc/diskstats": "1 3 fixture 11 0 22 0 33 0 44 0 0 0 0\n",
	} {
		if err := os.WriteFile(filepath.Join(root, path), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	// /dev/null has a known Linux device number (1:3) on all hardware.
	if err := os.Symlink("/dev/null", filepath.Join(root, "dev/fixture-device")); err != nil {
		t.Fatal(err)
	}
	module := NewWithHostRoot(config.ReportConfig{}, root)
	static := module.Registration().(*storagepb.ModuleRegistration).GetStaticDisks()
	if len(static) != 1 || static[0].GetMountpoint() != "/mnt/node data" || static[0].GetTotalBytes() == 0 {
		t.Errorf("unexpected host disk registration: %v", static)
	}
	entries := module.CollectorEntries()
	if len(entries) != 1 {
		t.Fatalf("expected one storage collector, got %d", len(entries))
	}
	sample, err := entries[0].Collector(time.Now())
	if err != nil {
		t.Fatal(err)
	}
	disks := sample.Payload.(*storagepb.Metrics).GetDisks()
	if len(disks) != 1 || disks[0].GetName() != "fixture-device" || disks[0].GetReadSectors() != 22 || disks[0].GetWriteSectors() != 44 {
		t.Errorf("unexpected host disk sample: %v", disks)
	}
}
