#!/usr/bin/env bash
# Builds an Arch Linux .pkg.tar.zst package from Tauri's Linux deb staging directory.
#
#   build-arch-pkg.sh VERSION [DATA_DIR] [OUT_DIR]
#
# Produces dbe2-<VERSION>-1-x86_64.pkg.tar.zst in OUT_DIR (default: current directory).
set -euo pipefail

version="${1:?usage: build-arch-pkg.sh VERSION [DATA_DIR] [OUT_DIR]}"
data_dir="${2:-}"
out_dir="${3:-$PWD}"

if [ -z "$data_dir" ]; then
  data_dir="$(find target/release/bundle/deb -maxdepth 2 -type d -name data | head -n 1)"
fi

if [ -z "$data_dir" ] || [ ! -d "$data_dir" ]; then
  echo "::error::Could not find Tauri Linux staging directory under target/release/bundle/deb." >&2
  exit 1
fi

if [ ! -f LICENSE ]; then
  echo "::error::LICENSE file not found in repository root." >&2
  exit 1
fi

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

cp -a "$data_dir" "$work_dir/data"
cp LICENSE "$work_dir/LICENSE"

cat > "$work_dir/PKGBUILD" <<EOF
pkgname=dbe2
pkgver=${version}
pkgrel=1
pkgdesc='Turn raw CSV and spreadsheet files into normalized database schemas — ERDs, SQL DDL and normalization reports'
arch=('x86_64')
url='https://github.com/monks-lab/dbe2'
license=('MIT')
depends=(
  'webkit2gtk-4.1'
  'gtk3'
  'librsvg'
  'openssl'
  'hicolor-icon-theme'
)
options=('!strip' '!debug')

package() {
  cp -a "\$startdir/data/." "\$pkgdir/"
  install -Dm644 "\$startdir/LICENSE" "\$pkgdir/usr/share/licenses/\$pkgname/LICENSE"
}
EOF

if [ "$(id -u)" -eq 0 ]; then
  id -u builder >/dev/null 2>&1 || useradd -m builder
  chown -R builder:builder "$work_dir"
  runuser -u builder -- bash -lc "cd '$work_dir' && PKGEXT='.pkg.tar.zst' makepkg -f --nodeps"
else
  (cd "$work_dir" && PKGEXT='.pkg.tar.zst' makepkg -f --nodeps)
fi

pkg="$(find "$work_dir" -maxdepth 1 -name "dbe2-${version}-1-x86_64.pkg.tar.zst" | head -n 1)"
if [ -z "$pkg" ] || [ ! -f "$pkg" ]; then
  echo "::error::makepkg did not produce dbe2-${version}-1-x86_64.pkg.tar.zst." >&2
  ls -la "$work_dir" >&2
  exit 1
fi

pacman -Qip "$pkg"
pacman -Qlp "$pkg" | head -n 30

mkdir -p "$out_dir"
cp "$pkg" "$out_dir/"
echo "Built $out_dir/$(basename "$pkg")"
