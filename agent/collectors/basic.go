package collectors

import (
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/eWloYW8/PowerTelemetry/api"
)

func CollectBasicInfo() (api.BasicInfo, error) {
	return CollectBasicInfoFromRoot("")
}

func CollectBasicInfoFromRoot(hostRoot string) (api.BasicInfo, error) {
	hostname, _ := os.Hostname()
	if hostRoot != "" {
		if host := readIdentityFile(hostRoot, "/etc/hostname"); host != "" {
			hostname = host
		}
	}
	kernel := ""
	arch := ""
	if out, err := exec.Command("uname", "-r").Output(); err == nil {
		kernel = strings.TrimSpace(string(out))
	}
	if out, err := exec.Command("uname", "-m").Output(); err == nil {
		arch = strings.TrimSpace(string(out))
	}
	machineID := readIdentityFile(hostRoot, "/etc/machine-id")
	bootID, _ := readTrimmed("/proc/sys/kernel/random/boot_id")
	osName := readOSPrettyName(hostRoot)
	model, _ := readTrimmed("/sys/class/dmi/id/product_name")
	vendor, _ := readTrimmed("/sys/class/dmi/id/sys_vendor")

	return api.BasicInfo{
		Hostname:       hostname,
		IPs:            localIPv4s(),
		OS:             osName,
		Kernel:         kernel,
		Arch:           arch,
		MachineID:      machineID,
		BootID:         bootID,
		HardwareModel:  model,
		HardwareVendor: vendor,
	}, nil
}

func readIdentityFile(hostRoot, name string) string {
	// Some distributions use an absolute link for /etc/os-release or
	// /etc/machine-id. Resolve those links relative to the node's root.
	for links := 0; links < 40; links++ {
		path := filepath.Join(hostRoot, name)
		if hostRoot != "" {
			if target, err := os.Readlink(path); err == nil {
				if filepath.IsAbs(target) {
					name = target
				} else {
					name = filepath.Join(filepath.Dir(name), target)
				}
				continue
			}
		}
		content, _ := readTrimmed(path)
		return content
	}
	return ""
}

func readOSPrettyName(hostRoot string) string {
	release := readIdentityFile(hostRoot, "/etc/os-release")
	if release == "" {
		release = readIdentityFile(hostRoot, "/usr/lib/os-release")
	}
	for _, line := range strings.Split(release, "\n") {
		if strings.HasPrefix(line, "PRETTY_NAME=") {
			return strings.Trim(strings.TrimPrefix(line, "PRETTY_NAME="), "\"")
		}
	}
	return ""
}

func localIPv4s() []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	ips := make([]string, 0, 8)
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			if ip := ipNet.IP.To4(); ip != nil {
				ips = append(ips, ip.String())
			}
		}
	}
	sort.Strings(ips)
	return ips
}
