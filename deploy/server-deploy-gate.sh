#!/bin/bash
# Office deploy gate. Installed on the server as /usr/local/sbin/wcb-office-deploy-gate (root:root 755).
#
# The GitHub Actions deploy key does not get a shell. In ~wcb-deploy/.ssh/authorized_keys it is bound to
#   restrict,command="/usr/local/sbin/wcb-office-deploy-gate" ssh-ed25519 ...
# so the only thing the key can do is: send a release tarball on stdin and read the installer output.
#   ssh wcb-deploy@host < office-release.tgz
#
# The gate (user wcb-deploy) stores the tarball in its spool, checks size and shape, then calls exactly one
# root command without arguments: sudo /usr/local/sbin/wcb-office-install (see /etc/sudoers.d/wcb-office-deploy).
# The installer lives on the server and is never taken from the tarball.
#
# This file in the repository is only the source. Changing it here does NOT change the server:
# an administrator copies it by hand (see deploy/README.md, "Обновление gate и установщика").
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

MAX_BYTES=$((400 * 1024 * 1024))
SPOOL=/var/lib/wcb-deploy/incoming
TARBALL="$SPOOL/office-release.tgz"
INSTALLER=/usr/local/sbin/wcb-office-install

fail() { echo "deploy-gate: $*" >&2; exit 1; }

if [[ -n "${SSH_ORIGINAL_COMMAND:-}" ]]; then
  echo "deploy-gate: this key cannot run commands; the requested command is ignored" >&2
fi

[[ -d "$SPOOL" ]] || fail "spool $SPOOL is missing"
exec 9>"$SPOOL/.lock"
flock -n 9 || fail "another release is being received right now"

tmp="$SPOOL/upload.$$"
trap 'rm -f "$tmp"' EXIT

head -c $((MAX_BYTES + 1)) > "$tmp"
size=$(stat -c %s "$tmp")
(( size > 0 )) || fail "no release on stdin (usage: ssh wcb-deploy@host < office-release.tgz)"
(( size <= MAX_BYTES )) || fail "release is larger than $((MAX_BYTES / 1024 / 1024)) MB"

gzip -t "$tmp" 2>/dev/null || fail "release is not a gzip archive"
tar -tzf "$tmp" >/dev/null 2>&1 || fail "release is not a tar archive"
bad=$(tar -tzf "$tmp" | grep -E '^/|(^|/)\.\.(/|$)' | head -n 3) || true
[[ -z "$bad" ]] || fail "release has absolute or parent paths"
bad=$(tar -tvzf "$tmp" | grep -vE '^[-d]' | head -n 3) || true
[[ -z "$bad" ]] || fail "release may contain only regular files and directories (no links, no devices)"

mv -f "$tmp" "$TARBALL"
echo "deploy-gate: release accepted, $size bytes"

# Not exec: the gate keeps the lock on fd 9 while the installer is attached.
sudo -n "$INSTALLER"
