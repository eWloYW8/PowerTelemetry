#!/bin/sh
set -eu

usage() {
    echo "Usage: $0 [--kernel KERNEL_RELEASE]"
    echo "Build and install AMD HSMP using DKMS. Defaults to the running kernel."
}

die() {
    echo "$0: $*" >&2
    exit 1
}

kernel=$(uname -r)
case "$#:${1:-}" in
    0:) ;;
    1:-h|1:--help) usage; exit 0 ;;
    2:--kernel) kernel=$2 ;;
    *) usage >&2; exit 2 ;;
esac
case "$kernel" in
    ''|[!a-zA-Z0-9]*|*[!a-zA-Z0-9._+-]*) die "invalid kernel release: $kernel" ;;
esac

[ "$(uname -s)/$(uname -m)" = "Linux/x86_64" ] || die "requires x86_64 Linux"
[ "$(id -u)" -eq 0 ] || die "run as root on the target node (for example, with sudo)"
for tool in dkms make flock; do
    command -v "$tool" >/dev/null 2>&1 || die "missing required command: $tool"
done
[ -f "/lib/modules/$kernel/build/Makefile" ] || die "install kernel headers or kernel-devel for $kernel"

revision=6654c067d8c0c7d8d723c0636c01153e4abdabcb
version=$(printf '3.1+git.%.12s' "$revision")
package=amd_hsmp

# Serialize registration and installation when two invocations target this node.
exec 9>>/run/powertelemetry-amd-hsmp-dkms.lock
flock 9
status=$(dkms status -m "$package" -v "$version")
if [ -z "$status" ]; then
    command -v git >/dev/null 2>&1 || die "git is required to fetch the driver"
    work=$(mktemp -d)
    trap 'rm -rf -- "$work"' EXIT
    trap 'exit 1' HUP INT TERM
    mkdir "$work/source"
    git init --bare --quiet "$work/repo.git"
    git --git-dir="$work/repo.git" fetch --quiet --depth=1 https://github.com/amd/amd_hsmp.git "$revision"
    git --git-dir="$work/repo.git" archive --output="$work/source.tar" "$revision"
    tar -xf "$work/source.tar" -C "$work/source"

    # Upstream Kbuild produces both frontends. Pass the DKMS target's build
    # directory to the upstream Makefile, which otherwise uses uname -r.
    cat > "$work/source/dkms.conf" <<DKMS
PACKAGE_NAME="$package"
PACKAGE_VERSION="$version"
AUTOINSTALL="yes"
MAKE[0]="make KDIR=/lib/modules/\${kernelver}/build"
BUILT_MODULE_NAME[0]="hsmp_common"
BUILT_MODULE_NAME[1]="amd_hsmp"
BUILT_MODULE_NAME[2]="hsmp_acpi"
DEST_MODULE_LOCATION[0]="/updates/dkms"
DEST_MODULE_LOCATION[1]="/updates/dkms"
DEST_MODULE_LOCATION[2]="/updates/dkms"
DKMS
    dkms add "$work/source"
fi

dkms install -m "$package" -v "$version" -k "$kernel"
dkms status -m "$package" -v "$version" -k "$kernel"
