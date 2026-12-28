#!/bin/bash
# Makes the electron-builder .deb ready for the Wild OS app repository
# (dl.wildos.io/apps, published by the wildos repository's apps workflow).
#
#   scripts/restamp-deb.sh release/Ganger-*.deb <revision> <out dir>
#
# - The version gets +r<revision> (the commit count), so every published
#   build is newer than the last even when package.json's version is not.
# - The Wild OS icon theme's copy of the icon is left out: wildos-branding
#   ships it, so the Store can show it before Ganger is installed.
# - Electron links against ALSA, which electron-builder leaves out of
#   Depends.
# - Every file can be read by every user, whatever umask the build ran
#   with. A private umask otherwise makes an app nobody can open.
set -euo pipefail
umask 022

deb=${1:?built .deb}
revision=${2:?revision}
out=${3:?output directory}

version="$(dpkg-deb -f "$deb" Version)+r$revision"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/DEBIAN"
dpkg-deb -e "$deb" "$work/DEBIAN"
dpkg-deb -x "$deb" "$work"
chmod -R u=rwX,go=rX "$work"

rm -rf "$work/usr/share/icons/WildOS"
control="$work/DEBIAN/control"
sed -i \
    -e "s/^Version: .*/Version: $version/" \
    -e "/^Depends: /s/\$/, libasound2t64 | libasound2/" \
    -e "s/^Section: .*/Section: devel/" \
    -e "s/^Installed-Size: .*/Installed-Size: $(du -sk --exclude=DEBIAN "$work" | cut -f1)/" \
    -e "s/^Description: *$/Description: Run AI coding agents on your own PC/" \
    "$control"
# fpm leaves the summary empty and repeats it as the long description.
sed -i '/^ \+Run AI coding agents on your own PC$/d' "$control"
sed -i '/^Description: /a\ Runs Claude Code, Codex, Grok and OpenCode on this PC and shows their\n work in one place.' "$control"
(cd "$work" && find . -type f ! -path './DEBIAN/*' -printf '%P\0' | xargs -0 -r md5sum > DEBIAN/md5sums)

mkdir -p "$out"
dpkg-deb --root-owner-group -Zxz -b "$work" "$out/ganger_${version}_amd64.deb" >/dev/null
ls -la "$out/ganger_${version}_amd64.deb"
