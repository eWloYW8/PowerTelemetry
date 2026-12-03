# AMD HSMP driver

PowerTelemetry reads AMD CPU package power from the `amd_hsmp_hwmon` sensor. Check for the sensor on the host.

```sh
grep -lx amd_hsmp_hwmon /sys/class/hwmon/hwmon*/name
```

## Install with DKMS

On a supported x86-64 AMD node, enable HSMP in the BIOS and install Git, DKMS, a C build toolchain, `flock`, and the development headers for the target kernel. For the running kernel, install `linux-headers-$(uname -r)` on Debian or Ubuntu, or `kernel-devel-$(uname -r)` on RHEL. [AMD hardware and BIOS requirements](https://github.com/amd/amd_hsmp#bios-configuration)

Run the installer on the host from the repository root.

```sh
sudo ./scripts/install-amd-hsmp-dkms.sh
dkms status -m amd_hsmp
```

The installer builds `hsmp_common`, `amd_hsmp` and `hsmp_acpi` for the running kernel and enables DKMS rebuilds on kernel updates. To install for a different kernel, pass `--kernel` followed by its release string. [Installer](../scripts/install-amd-hsmp-dkms.sh) · [Pinned AMD source](https://github.com/amd/amd_hsmp/tree/6654c067d8c0c7d8d723c0636c01153e4abdabcb)

After booting the target kernel, load the frontend for your platform with `sudo modprobe hsmp_acpi` (ACPI) or `sudo modprobe amd_hsmp` (legacy platform driver). If an older driver is already loaded, reboot to switch versions. Once the sensor appears, restart the node's agent so it discovers the new sensor. [AMD loading instructions](https://github.com/amd/amd_hsmp#loading)

Remove this driver version from all kernels with DKMS.

```sh
sudo dkms remove amd_hsmp/3.1+git.6654c067d8c0 --all
```
