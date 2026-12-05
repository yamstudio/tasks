#!/usr/bin/env zsh
# Local development database: a throwaway Postgres 17 container run by Podman. Idempotent.
# The generated password and the connection string live OUTSIDE the repository, in
# ~/.config/tasks/dev-db.env (mode 600); load it with `set -a; source <file>; set +a` before running the API or importer.
# Production uses a unix socket and no password; this container is TCP on loopback only. Design: docs/design.md sections 4 and 11. Never point anything at a non-local database.
#
#   up       create (if needed) and start the container, then create the `tasks` database
#   down     stop the container (data kept in the volume)
#   reset    delete the container and its data volume (the password file is kept)
#   status   show the container state
#   -n       dry run: print what would happen, change nothing
#   -h       help
emulate -L zsh
setopt err_exit no_unset pipe_fail
umask 077

typeset -g NAME=tasks-dev-pg VOLUME=tasks-dev-pg-data DB=tasks
typeset -g PORT=${TASKS_DEV_DB_PORT:-54329}
typeset -g IMAGE=docker.io/library/postgres:17
typeset -g ENVFILE=${TASKS_DEV_DB_ENV:-$HOME/.config/tasks/dev-db.env}
typeset -gi DRY=0
typeset -g SCRIPT=${0:t}

die() {
  print -u2 -- "dev-db: $*"
  exit 1
}

usage() {
  print -u2 -- "usage: $SCRIPT [-n] [-h] up|down|reset|status"
  print -u2 -- "  Throwaway local Postgres 17 (Podman) on 127.0.0.1:$PORT. Connection string: $ENVFILE"
  print -u2 -- "  -n  dry run: change nothing"
}

# Runs a command, or only prints it in a dry run.
run() {
  if (( DRY )); then
    print -- "dry run: $*"
    return 0
  fi
  "$@" >/dev/null
}

exists() {
  podman container exists $NAME
}

ensure_envfile() {
  # An env file from the SQL Server days has no PGPASSWORD: keep it as .old and write a new one.
  if [[ -f $ENVFILE ]] && grep -q '^PGPASSWORD=' $ENVFILE; then
    return 0
  fi
  if (( DRY )); then
    print -- "dry run: would generate a password and write $ENVFILE (mode 600)"
    return 0
  fi
  if [[ -f $ENVFILE ]]; then
    mv $ENVFILE $ENVFILE.old
    print -- "kept the old file as $ENVFILE.old"
  fi
  local pw
  pw="$(head -c 24 /dev/urandom | base64 | tr -d '+/=\n')"
  mkdir -p -m 700 ${ENVFILE:h}
  {
    print -r -- "POSTGRES_PASSWORD=$pw"
    # Npgsql reads PGPASSWORD, so the connection string itself carries no password.
    print -r -- "PGPASSWORD=$pw"
    print -r -- "TASKS_DB_CONNECTION=\"Host=127.0.0.1;Port=$PORT;Database=$DB;Username=postgres\""
  } > $ENVFILE
  chmod 600 $ENVFILE
  print -- "wrote $ENVFILE"
}

sql() {  # sql <query>: run against the container as the postgres superuser
  # Over TCP inside the container: the image's temporary init server listens on the socket only, so this waits for the real one.
  podman exec $NAME psql -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1 -tA -c "$1"
}

wait_ready() {
  local i
  for i in {1..60}; do
    if sql "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  die "Postgres did not become ready in 2 minutes (podman logs $NAME)"
}

cmd_up() {
  if (( ! $+commands[podman] )); then
    die "podman not found"
  fi
  ensure_envfile
  if exists; then
    run podman start $NAME
  else
    run podman run -d --name $NAME -p 127.0.0.1:$PORT:5432 -v $VOLUME:/var/lib/postgresql/data \
      --env-file $ENVFILE $IMAGE
  fi
  if (( DRY )); then
    print -- "dry run: would wait for readiness and create database $DB"
    return 0
  fi
  wait_ready
  if [[ -z "$(sql "SELECT 1 FROM pg_database WHERE datname = '$DB'")" ]]; then
    sql "CREATE DATABASE \"$DB\""
  fi
  print -- "ready: 127.0.0.1:$PORT, database $DB. Load it with: set -a; source $ENVFILE; set +a"
}

cmd_down() {
  if exists; then
    run podman stop $NAME
  else
    print -- "no container $NAME"
  fi
}

cmd_reset() {
  if exists; then
    run podman rm -f $NAME
  fi
  if podman volume exists $VOLUME; then
    run podman volume rm $VOLUME
  fi
  print -- "removed the container and data volume (password file kept)"
}

cmd_status() {
  if exists; then
    podman ps -a --filter name=^$NAME\$ --format '{{.Names}}  {{.Status}}  {{.Ports}}'
  else
    print -- "no container $NAME"
  fi
}

main() {
  typeset -a opt_h opt_n
  zparseopts -D -E -- h=opt_h n=opt_n
  if (( $#opt_h )); then
    usage
    return 0
  fi
  DRY=$#opt_n
  if (( $# != 1 )); then
    usage
    return 2
  fi
  case $1 in
    up) cmd_up ;;
    down) cmd_down ;;
    reset) cmd_reset ;;
    status) cmd_status ;;
    *) usage; return 2 ;;
  esac
}
main "$@"
