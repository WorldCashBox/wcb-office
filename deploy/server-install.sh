#!/bin/bash
# Office installer. Installed on the server as /usr/local/sbin/wcb-office-install (root:root 700).
#
# Called without arguments by the deploy gate through sudo:
#   GitHub Actions --ssh--> wcb-deploy (forced command: wcb-office-deploy-gate) --sudo--> this script
# It installs the release that the gate left in /var/lib/wcb-deploy/incoming/office-release.tgz.
#
# This file in the repository is only the source. The server never runs the copy that arrives in a release:
# otherwise the deploy key would again mean "root". After changing it here an administrator updates
# the server by hand (see deploy/README.md, "Обновление gate и установщика"). Every deploy prints a warning
# while the server copy differs from the one in the release.
#
# Who runs what:
#   root              unpacking (validated: plain files and directories only), DB dump (docker exec), ownership, PM2 control
#   wcb-office-build  pip install and npm ci; owns .venv and apps/web/node_modules
#   wcb-office        migrations, seed, backfill, api and web; reads code and .env, writes only uploads and .next/cache
# Nothing that comes from the release is executed as root.
#
# Not managed here: docker-compose.yml of the database. The Postgres container must already be running
# (restart: unless-stopped). After changing docker-compose.yml: cd /opt/wcb-office && docker compose up -d postgres.
#
# Trial run for an administrator (root only; sudo drops these variables), does not touch the live app:
#   WCB_OFFICE_TRIAL_APP=/opt/wcb-office-trial WCB_OFFICE_TRIAL_TARBALL=/root/x.tgz /usr/local/sbin/wcb-office-install
# It installs into the given copy, skips migrations (prints their status instead) and the restart.
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 022

die() { echo "office-install: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "must run as root"
[[ $# -eq 0 ]] || die "takes no arguments"

APP=/opt/wcb-office
INCOMING=/var/lib/wcb-deploy/incoming/office-release.tgz
TRIAL=0
if [[ -n "${WCB_OFFICE_TRIAL_APP:-}" ]]; then
  TRIAL=1
  APP="$WCB_OFFICE_TRIAL_APP"
  INCOMING="${WCB_OFFICE_TRIAL_TARBALL:?WCB_OFFICE_TRIAL_TARBALL is required for a trial run}"
  [[ "$APP" == /* && "$APP" != /opt/wcb-office && -d "$APP" ]] || die "trial app dir must be an existing absolute path other than /opt/wcb-office"
fi

WORK=/var/lib/wcb-office-install
LOGDIR=/var/log/wcb-office-install
BACKUPS=/root/backups/office
RELEASE="$WORK/release.tgz"
STAGING="$WORK/staging"
DB_CONTAINER=wcb-office-postgres-1
RUN_USER=wcb-office
BUILD_USER=wcb-office-build
BUILD_HOME=/var/lib/wcb-office-build
PM2_BASE="/var/lib/wcb-pm2/$RUN_USER"
USER_PATH=/usr/local/bin:/usr/bin:/bin

# ---------------------------------------------------------------- stage 1: attached to the SSH session
if [[ -z "${WCB_OFFICE_INSTALL_STAGE:-}" ]]; then
  install -d -m 700 "$WORK" "$LOGDIR"
  exec 9>"$WORK/.lock"
  flock -n 9 || die "another install is running"

  # Take the release out of the uploader's directory first: from here on only root can change it.
  [[ -f "$INCOMING" && ! -L "$INCOMING" ]] || die "no release at $INCOMING"
  rm -rf "$RELEASE"
  cat < "$INCOMING" > "$RELEASE"
  (( TRIAL )) || rm -f "$INCOMING"

  # The install itself runs detached and writes to a log; this process only shows the log.
  # A dropped SSH connection therefore cannot stop an install halfway through a migration.
  LOG="$LOGDIR/$(date +%Y%m%dT%H%M%S).log"
  : > "$LOG"
  find "$LOGDIR" -name '*.log' -type f | sort | head -n -30 | xargs -r rm -f
  WCB_OFFICE_INSTALL_STAGE=run setsid "$0" < /dev/null >> "$LOG" 2>&1 &
  pid=$!
  tail -n +1 -f --pid="$pid" "$LOG" 2>/dev/null || true
  rc=0
  wait "$pid" || rc=$?
  (( rc == 0 )) || echo "office-install: FAILED (exit $rc), full log on the server: $LOG" >&2
  exit "$rc"
fi

# ---------------------------------------------------------------- stage 2: detached, holds the lock (fd 9)
as_build() { # as_build <dir> <command...>
  local dir=$1; shift
  (cd "$dir" && runuser -u "$BUILD_USER" -- env -i HOME="$BUILD_HOME" PATH="$USER_PATH" "$@")
}
as_app() { # runs in $APP with the variables from .env
  (cd "$APP" && runuser -u "$RUN_USER" -- env -i HOME="$PM2_BASE" PATH="$USER_PATH" \
     PYTHONPATH=apps/api PYTHONDONTWRITEBYTECODE=1 \
     bash -c 'set -a; . ./.env; set +a; exec "$@"' _ "$@")
}
app_pm2() { # cd /: PM2 fails with "spawn EACCES" in a directory the user cannot enter
  (cd / && runuser -u "$RUN_USER" -- env -i HOME="$PM2_BASE" PM2_HOME="$PM2_BASE/.pm2" PATH="$USER_PATH" \
     bash -c 'set -a; . "$0"; set +a; exec pm2 "$@"' "$APP/.env" "$@")
}

(( TRIAL )) && echo "==> TRIAL RUN into $APP: no migrations, no restart"
[[ -f "$APP/.env" ]] || die ".env missing in $APP"
id "$RUN_USER" >/dev/null 2>&1 || die "user $RUN_USER does not exist"

echo "==> Check release"
tar -tzf "$RELEASE" >/dev/null 2>&1 || die "release is not a gzip tar archive"
bad=$(tar -tzf "$RELEASE" | grep -E '^/|(^|/)\.\.(/|$)' | head -n 3) || true
[[ -z "$bad" ]] || die "release has absolute or parent paths"
bad=$(tar -tvzf "$RELEASE" | grep -vE '^[-d]' | head -n 3) || true
[[ -z "$bad" ]] || die "release may contain only regular files and directories"

rm -rf "$STAGING"
install -d -m 700 "$STAGING"
tar -xzf "$RELEASE" --no-same-owner --no-same-permissions -C "$STAGING"
[[ -z "$(find "$STAGING" ! -type f ! -type d -print -quit)" ]] || die "release unpacked into something other than files and directories"
chmod -R u-s,g-s,o-t,go-w "$STAGING"
chmod 755 "$STAGING"
[[ -f "$STAGING/requirements.txt" && -f "$STAGING/apps/web/package-lock.json" && -d "$STAGING/apps/web/.next" ]] \
  || die "this does not look like an Office release (requirements.txt, apps/web/package-lock.json, apps/web/.next)"

for pair in "deploy/server-install.sh:$0" "deploy/server-deploy-gate.sh:/usr/local/sbin/wcb-office-deploy-gate"; do
  src="$STAGING/${pair%%:*}"; dst="${pair#*:}"
  if [[ ! -f "$src" ]] || ! cmp -s "$src" "$dst"; then
    echo "WARNING: $dst on the server differs from ${pair%%:*} in this release." >&2
    echo "         The server copy was used. An administrator has to update it by hand (deploy/README.md)." >&2
  fi
done

# Units are installed by the administrator, never by executing code from the release as root.
if (( ! TRIAL )) && [[ -f "$STAGING/apps/api/app/baobab_worker.py" ]]; then
  systemctl is-enabled --quiet wcb-office-baobab.service || die "enable the Office Baobab unit first"
fi

echo "==> Database"
ready=0
for _ in $(seq 1 30); do
  if docker exec "$DB_CONTAINER" pg_isready -U office -d wcb_office >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
(( ready )) || die "database container $DB_CONTAINER is not ready; an administrator runs: cd /opt/wcb-office && docker compose up -d postgres"

echo "==> Backup before change (same disk: protects from a bad release, not from losing the server)"
install -d -m 700 "$BACKUPS"
dump="$BACKUPS/wcb_office-$(date +%Y%m%dT%H%M%S).dump"
(umask 077 && docker exec "$DB_CONTAINER" pg_dump -U office -Fc wcb_office > "$dump")
[[ -s "$dump" ]] || die "database dump is empty"
echo "    $dump"
find "$BACKUPS" -name '*.dump' -type f | sort | head -n -14 | xargs -r rm -f

# rsync retains files removed from Git. Stop the worker before a rollback can
# reintroduce the old API loop, including after a subsequent host reboot.
if [[ ! -f "$STAGING/apps/api/app/baobab_worker.py" ]] && systemctl is-enabled --quiet wcb-office-baobab.service; then
  systemctl disable --now wcb-office-baobab.service
fi

echo "==> Copy release into $APP"
# Never taken from a release: secrets, dependencies (owned by the build user), runtime-writable directories.
rsync -a \
  --exclude=/.env --exclude=/.venv --exclude=/apps/web/node_modules \
  --exclude=/apps/web/.next/cache --exclude=/data \
  "$STAGING"/ "$APP"/

echo "==> Dependencies (as $BUILD_USER)"
id "$BUILD_USER" >/dev/null 2>&1 || useradd --system --home-dir "$BUILD_HOME" --shell /usr/sbin/nologin "$BUILD_USER"
install -d -m 750 -o "$BUILD_USER" -g "$BUILD_USER" "$BUILD_HOME"
for d in "$APP/.venv" "$APP/apps/web/node_modules"; do
  [[ -d "$d" ]] || install -d -m 755 -o "$BUILD_USER" -g "$BUILD_USER" "$d"
  [[ "$(stat -c %U "$d")" == "$BUILD_USER" ]] || chown -R "$BUILD_USER:$BUILD_USER" "$d"
done
[[ -x "$APP/.venv/bin/python" ]] || as_build "$APP" python3 -m venv .venv
as_build "$APP" .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
as_build "$APP/apps/web" npm ci --omit=dev --no-audit --no-fund

if (( TRIAL )); then
  echo "==> Migrations status only (as $RUN_USER)"
  as_app .venv/bin/python scripts/migrations.py status
else
  echo "==> Alembic upgrade (as $RUN_USER)"
  as_app .venv/bin/python scripts/migrations.py upgrade
  echo "==> Seed (data only)"
  as_app .venv/bin/python scripts/seed.py
  echo "==> Control-plane backfill"
  as_app .venv/bin/python scripts/backfill_control_plane.py
fi

echo "==> Permissions"
UPLOADS=$(set -a; . "$APP/.env"; set +a; echo "${FILES_UPLOAD_DIR:-$APP/data/uploads}")
[[ "$UPLOADS" == /* ]] || UPLOADS="$APP/$UPLOADS"
mkdir -p "$UPLOADS" "$APP/apps/web/.next/cache"
chown -R "$RUN_USER:$RUN_USER" "$UPLOADS" "$APP/apps/web/.next/cache"
chown "root:$RUN_USER" "$APP/.env"
chmod 640 "$APP/.env"

if (( TRIAL )); then
  rm -rf "$STAGING" "$RELEASE"
  echo "Trial install finished: $APP"
  exit 0
fi

echo "==> Restart (as $RUN_USER)"
install -d -m 700 -o "$RUN_USER" -g "$RUN_USER" "$PM2_BASE"
app_pm2 describe wcb-office-api >/dev/null 2>&1 && app_pm2 delete wcb-office-api >/dev/null
app_pm2 start "$APP/.venv/bin/uvicorn" --name wcb-office-api --cwd "$APP" --interpreter none -- \
  app.main:app --host 127.0.0.1 --port 8020 --app-dir apps/api >/dev/null
app_pm2 describe wcb-office-web >/dev/null 2>&1 && app_pm2 delete wcb-office-web >/dev/null
app_pm2 start "$APP/apps/web/node_modules/.bin/next" --name wcb-office-web --cwd "$APP/apps/web" --interpreter none -- \
  start -p 3030 -H 127.0.0.1 >/dev/null
app_pm2 save >/dev/null
if [[ -f "$STAGING/apps/api/app/baobab_worker.py" ]]; then
  systemctl restart wcb-office-baobab.service
fi
systemctl is-enabled "pm2-$RUN_USER" >/dev/null 2>&1 \
  || echo "WARNING: systemd unit pm2-$RUN_USER is not enabled; Office will not start after a reboot" >&2

echo "==> Health"
for _ in $(seq 1 30); do
  if { [[ ! -f "$STAGING/apps/api/app/baobab_worker.py" ]] || systemctl is-active --quiet wcb-office-baobab.service; } \
     && curl -fsS http://127.0.0.1:8020/api/v1/health >/dev/null 2>&1 \
     && curl -fsS -o /dev/null http://127.0.0.1:3030/api/v1/health 2>/dev/null \
     && curl -fsS -o /dev/null http://127.0.0.1:3030/login 2>/dev/null; then
    rm -rf "$STAGING" "$RELEASE"
    echo "Office deployed: api :8020, web :3030"
    exit 0
  fi
  sleep 2
done
echo "Office did not become healthy; the DB dump taken before this release: $dump" >&2
app_pm2 logs wcb-office-api --lines 30 --nostream >&2 || true
exit 1
