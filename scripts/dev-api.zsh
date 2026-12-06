#!/usr/bin/env zsh
# Runs the API locally (http://localhost:5247 by default) against the local dev database, after applying
# migrations. The connection string comes from the environment or ~/.config/tasks/dev-db.env (never printed). Local databases only:
# the API itself refuses anything else outside production.
#
#   -d NAME   use another database on the same local server (created if missing), e.g. a scratch one for tests
#   -r        with -d: drop that database first, so it starts empty (refused for the default database)
#   -p PORT   listen on another port (the Vite dev server proxies to 5247 unless TASKS_API_URL says otherwise)
#   -n        dry run: print what would happen
#   -h        help
emulate -L zsh
setopt err_exit no_unset pipe_fail

local root=${0:A:h:h}
local envfile=${TASKS_DEV_DB_ENV:-$HOME/.config/tasks/dev-db.env}

usage() {
  print -u2 -- "usage: ${0:t} [-d NAME] [-r] [-p PORT] [-n] [-h]"
  print -u2 -- "  Runs the API against the local dev database ($envfile). -d NAME picks another local database;"
  print -u2 -- "  -r drops it first (only with -d). -n: dry run."
}

local -a opt_d opt_r opt_p opt_n opt_h
zparseopts -D -E -- d:=opt_d r=opt_r p:=opt_p n=opt_n h=opt_h || { usage; exit 2 }
if (( $#opt_h )); then usage; exit 0; fi

local db=${opt_d[2]:-}
local port=${opt_p[2]:-5247}
if [[ -n $db && ! $db =~ '^[A-Za-z0-9_]+$' ]]; then print -u2 -- "database name may only use letters, digits and underscores"; exit 2; fi
if (( $#opt_r )) && [[ -z $db ]]; then print -u2 -- "-r needs -d: the default database is never dropped"; exit 2; fi
if [[ $port != <1-65535> ]]; then print -u2 -- "bad port: $port"; exit 2; fi
# TASKS_DB_CONNECTION already in the environment wins (CI sets it for a throwaway container); otherwise read the env file.
if (( ! $+TASKS_DB_CONNECTION )); then
  if [[ ! -f $envfile ]]; then print -u2 -- "missing $envfile; run scripts/dev-db.zsh up first"; exit 1; fi
  set -a
  source $envfile
  set +a
  if (( ! $+TASKS_DB_CONNECTION )); then print -u2 -- "$envfile does not define TASKS_DB_CONNECTION"; exit 1; fi
fi
if [[ -n $db ]]; then
  if [[ $TASKS_DB_CONNECTION == *Database=* ]]; then
    export TASKS_DB_CONNECTION=$(print -r -- $TASKS_DB_CONNECTION | sed -E "s/Database=[^;]*/Database=$db/")
  else
    export TASKS_DB_CONNECTION="$TASKS_DB_CONNECTION;Database=$db"
  fi
fi

if (( $#opt_n )); then
  print "database: ${db:-tasks (the default dev database)}"
  if (( $#opt_r )); then print "would drop it first"; fi
  print "would apply migrations, then: dotnet run --project src/WebApi --urls http://localhost:$port"
  exit 0
fi

cd $root
if (( $#opt_r )); then
  dotnet ef database drop --force --project src/WebApi >/dev/null
fi
dotnet ef database update --project src/WebApi >/dev/null
# TASKS_DEV_NO_AUTH signs in a fixed development owner instead of Entra; the app refuses to start with it on the platform (docs/hosting.md).
TASKS_DEV_NO_AUTH=1 ASPNETCORE_ENVIRONMENT=Development exec dotnet run --project src/WebApi --no-launch-profile --urls http://localhost:$port
