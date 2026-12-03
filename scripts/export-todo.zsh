#!/usr/bin/env zsh
# Exports Microsoft To Do (lists, tasks, checklist items, linked resources, attachments) as raw
# Microsoft Graph JSON. Read-only (delegated Tasks.Read), personal Microsoft accounts, device-code
# sign-in. Design and rationale: docs/import.md. A one-time tool: no automated tests. The output is the owner's personal data: it goes
# OUTSIDE the repository and is never committed or pasted anywhere.
#
#   -n   dry run: print what would happen; no sign-in, no network, nothing written
#   -h   help
emulate -L zsh
setopt err_exit no_unset pipe_fail
umask 077

typeset -g GRAPH=${TASKS_GRAPH_URL:-https://graph.microsoft.com/v1.0}
typeset -g AUTH=${TASKS_AUTH_URL:-https://login.microsoftonline.com/consumers/oauth2/v2.0}
typeset -g SCOPE=https://graph.microsoft.com/Tasks.Read
typeset -g RETRY_BASE=${TASKS_RETRY_BASE:-2}
typeset -g CLIENT_ID="" TOKEN="" OUT="" WORK=""

die() {
  print -u2 -- "export-todo: $*"
  exit 1
}

usage() {
  print -u2 -- "usage: ${0:t} [-n] [-h]"
  print -u2 -- "  Exports Microsoft To Do as raw Graph JSON (read-only). Output goes to"
  print -u2 -- "  \${TASKS_EXPORT_DIR:-~/.local/share/tasks/export}/<UTC timestamp>/, outside the repository."
  print -u2 -- "  The client id comes from TASKS_CLIENT_ID or ~/.config/tasks/export.env (docs/identities.md)."
  print -u2 -- "  -n  dry run: no sign-in, no network, nothing written"
}

load_client_id() {
  local envfile=${TASKS_EXPORT_ENV:-$HOME/.config/tasks/export.env} line
  if [[ -n ${TASKS_CLIENT_ID:-} ]]; then
    CLIENT_ID=$TASKS_CLIENT_ID
    return 0
  fi
  if [[ ! -r $envfile ]]; then
    die "no client id: set TASKS_CLIENT_ID or create $envfile (see docs/identities.md)"
  fi
  if [[ -n "$(find $envfile -maxdepth 0 -perm /077 2>/dev/null)" ]]; then
    print -u2 -- "export-todo: warning: $envfile is readable by others; run chmod 600 on it"
  fi
  while IFS= read -r line; do
    if [[ $line == TASKS_CLIENT_ID=* ]]; then
      CLIENT_ID=${${line#TASKS_CLIENT_ID=}//[\"\']/}
    fi
  done < $envfile
  if [[ -z $CLIENT_ID ]]; then
    die "no TASKS_CLIENT_ID in $envfile"
  fi
}

# POST a form. Values go to curl on stdin, never on the command line (visible to ps).
http_form() {
  local url=$1 kv
  shift
  for kv in "$@"; do
    print -r -- "data-urlencode = \"${kv//\\/\\\\}\""
  done | curl --silent --show-error --config - --url $url
}

# Device-code sign-in. The access token is kept in memory only: never written to disk or printed.
authenticate() {
  local resp device user_code uri err token
  local -i interval expires deadline
  resp=$(http_form $AUTH/devicecode client_id=$CLIENT_ID scope=$SCOPE) || die "could not reach the sign-in service"
  device=$(jq -r '.device_code // empty' <<< $resp)
  if [[ -z $device ]]; then
    die "the sign-in service refused the request: $(jq -r '.error // "unknown error"' <<< $resp)"
  fi
  user_code=$(jq -r '.user_code' <<< $resp)
  uri=$(jq -r '.verification_uri' <<< $resp)
  interval=$(jq -r '.interval // 5' <<< $resp)
  expires=$(jq -r '.expires_in // 900' <<< $resp)
  deadline=$(( SECONDS + expires ))
  print -u2 -- "Sign in: open $uri and enter the code $user_code"

  while (( SECONDS < deadline )); do
    sleep $interval
    resp=$(http_form $AUTH/token \
      grant_type=urn:ietf:params:oauth:grant-type:device_code client_id=$CLIENT_ID device_code=$device) \
      || die "could not reach the sign-in service"
    token=$(jq -r '.access_token // empty' <<< $resp)
    if [[ -n $token ]]; then
      TOKEN=$token
      print -u2 -- "Signed in."
      return 0
    fi
    err=$(jq -r '.error // empty' <<< $resp)
    case $err in
      authorization_pending) ;;
      slow_down) interval+=5 ;;
      *) die "sign-in failed: ${err:-unknown error}" ;;
    esac
  done
  die "sign-in timed out"
}

# fetch <what> <url> <outfile>: GET with the bearer token. Retries throttling and transient errors,
# signs in again once if the token expires. Never prints URLs, ids or response bodies.
fetch() {
  local what=$1 url=$2 out=$3 code retry
  local -i attempt=0 reauth=0 wait
  while true; do
    attempt+=1
    code=$(print -r -- "header = \"Authorization: Bearer $TOKEN\"" |
      curl --silent --show-error --config - --url $url --output $out \
        --dump-header $WORK/headers --write-out '%{http_code}') || code=000
    case $code in
      200) return 0 ;;
      401)
        rm -f -- $out
        if (( reauth )); then
          die "sign-in was rejected again while fetching $what"
        fi
        reauth=1
        authenticate
        ;;
      429|500|502|503|504|000)
        rm -f -- $out
        if (( attempt >= 6 )); then
          die "gave up after $attempt attempts (HTTP $code) while fetching $what"
        fi
        retry=$(awk 'tolower($1) == "retry-after:" { gsub(/\r/, "", $2); print $2; exit }' $WORK/headers 2>/dev/null || true)
        if [[ $retry == <-> ]]; then
          wait=$retry
        else
          wait=$(( RETRY_BASE * attempt ))
        fi
        if (( wait > 120 )); then
          wait=120
        fi
        sleep $wait
        ;;
      *)
        rm -f -- $out
        die "request failed (HTTP $code) while fetching $what"
        ;;
    esac
  done
}

# fetch_paged <what> <url> <prefix>: follows @odata.nextLink; pages are written as <prefix>.pNNN.json
fetch_paged() {
  local what=$1 next=$2 prefix=$3 file
  local -i n=0
  while [[ -n $next ]]; do
    n+=1
    file=$prefix.p${(l:3::0:)n}.json
    fetch $what $next $file
    if ! jq -e . $file > /dev/null 2>&1; then
      die "invalid JSON while fetching $what"
    fi
    next=$(jq -r --arg k '@odata.nextLink' '.[$k] // empty' $file)
  done
}

main() {
  typeset -a opt_h opt_n
  zparseopts -D -E -- h=opt_h n=opt_n
  if (( $#opt_h )); then
    usage
    return 0
  fi
  if (( $# )); then
    usage
    return 2
  fi

  local cmd
  for cmd in curl jq sha256sum awk find; do
    if (( ! $+commands[$cmd] )); then
      die "missing required command: $cmd"
    fi
  done

  local base=${TASKS_EXPORT_DIR:-$HOME/.local/share/tasks/export}
  local ts
  ts=$(date -u +%Y%m%dT%H%M%SZ)

  if (( $#opt_n )); then
    print -- "dry run: nothing is signed in, fetched or written. Would:"
    print -- "  1. sign in with the device-code flow (scope Tasks.Read, read-only)"
    print -- "  2. fetch lists, then per list its tasks, then per task checklist items, linked resources and attachments"
    print -- "  3. write raw JSON pages to $base/$ts.partial, then verify, hash and rename it to $base/$ts"
    print -- "  4. print a local summary of aggregate counts only"
    return 0
  fi

  load_client_id

  mkdir -p -m 700 -- $base
  if git -C $base rev-parse --is-inside-work-tree > /dev/null 2>&1; then
    die "the export directory is inside a git repository; real data must never be there. Set TASKS_EXPORT_DIR elsewhere."
  fi
  OUT=$base/$ts.partial
  if [[ -e $OUT || -e ${OUT%.partial} ]]; then
    die "an export for this timestamp already exists; run again"
  fi
  mkdir -m 700 -- $OUT
  WORK=$(mktemp -d)
  trap 'rm -rf -- $WORK' EXIT
  trap 'exit 1' INT TERM HUP PIPE

  local started=$ts
  authenticate

  print -u2 -- "Fetching lists..."
  fetch_paged lists "$GRAPH/me/todo/lists?\$top=100" $OUT/lists

  local -a list_ids task_rows
  local list_id row tid has_att aid dir item
  local -i i j k
  list_ids=( ${(f)"$(jq -r '.value[].id | @uri' $OUT/lists.p*.json)"} )
  for (( i = 1; i <= $#list_ids; i++ )); do
    list_id=$list_ids[i]
    dir=$OUT/L${(l:4::0:)i}
    mkdir -m 700 -- $dir
    print -u2 -- "List $i of $#list_ids..."
    fetch_paged tasks "$GRAPH/me/todo/lists/$list_id/tasks?\$top=100" $dir/tasks

    task_rows=( ${(f)"$(jq -r '.value[] | [(.id | @uri), (.hasAttachments // false | tostring)] | @tsv' $dir/tasks.p*.json)"} )
    for (( j = 1; j <= $#task_rows; j++ )); do
      row=$task_rows[j]
      tid=${row%%$'\t'*}
      has_att=${row#*$'\t'}
      item=$dir/T${(l:4::0:)j}
      fetch_paged checklist "$GRAPH/me/todo/lists/$list_id/tasks/$tid/checklistItems" $item.checklist
      fetch_paged linked_resources "$GRAPH/me/todo/lists/$list_id/tasks/$tid/linkedResources" $item.linked
      if [[ $has_att == true ]]; then
        fetch_paged attachments "$GRAPH/me/todo/lists/$list_id/tasks/$tid/attachments" $item.attachments
        k=0
        for aid in ${(f)"$(jq -r '.value[].id | @uri' $item.attachments.p*.json)"}; do
          k+=1
          fetch attachment "$GRAPH/me/todo/lists/$list_id/tasks/$tid/attachments/$aid" $item.attachment.A${(l:3::0:)k}.json
        done
      fi
    done
  done

  # --- Summary (aggregate counts only) and manifest ----------------------------------------------
  local lists_stats tasks_stats checklist_n linked_n attach_n finished
  local -a taskfiles checklistfiles linkedfiles attachfiles
  lists_stats=$(jq -s '[.[].value[]] | {lists: length, shared_lists: (map(select(.isShared == true)) | length)}' $OUT/lists.p*.json)
  taskfiles=( $OUT/L*/tasks.p*.json(N) )
  if (( $#taskfiles )); then
    tasks_stats=$(jq -s '[.[].value[]] as $t | {
      tasks: ($t | length),
      open: ($t | map(select(.status != "completed")) | length),
      completed: ($t | map(select(.status == "completed")) | length),
      with_notes: ($t | map(select((.body.content // "") | length > 0)) | length),
      starred: ($t | map(select(.importance == "high")) | length),
      recurring: ($t | map(select(.recurrence != null)) | length),
      with_reminder: ($t | map(select(.isReminderOn == true)) | length),
      with_categories: ($t | map(select((.categories // []) | length > 0)) | length),
      with_attachments: ($t | map(select(.hasAttachments == true)) | length),
      created_first: ($t | map(.createdDateTime // empty) | min),
      created_last: ($t | map(.createdDateTime // empty) | max)
    }' $taskfiles)
  else
    tasks_stats='{"tasks": 0}'
  fi
  checklistfiles=( $OUT/L*/T*.checklist.p001.json(N) )
  linkedfiles=( $OUT/L*/T*.linked.p001.json(N) )
  attachfiles=( $OUT/L*/T*.attachment.A*.json(N) )
  checklist_n=0 linked_n=0
  if (( $#checklistfiles )); then
    checklist_n=$(jq -s '[.[] | select((.value | length) > 0)] | length' $checklistfiles)
  fi
  if (( $#linkedfiles )); then
    linked_n=$(jq -s '[.[] | select((.value | length) > 0)] | length' $linkedfiles)
  fi
  attach_n=$#attachfiles
  finished=$(date -u +%Y%m%dT%H%M%SZ)

  local summary
  summary=$(jq -n --argjson l "$lists_stats" --argjson t "$tasks_stats" \
    --argjson c $checklist_n --argjson r $linked_n --argjson a $attach_n \
    '$l + $t + {tasks_with_checklist: $c, tasks_with_linked_resources: $r, attachment_files: $a}')

  local -a files
  (
    cd $OUT
    files=( **/*.json(.N) )
    if (( $#files == 0 )); then
      die "nothing was exported"
    fi
    sha256sum -- $files | jq -R 'capture("^(?<sha256>[0-9a-f]{64})  (?<path>.*)$")' | jq -s . > $WORK/files.json
  )
  jq -n --arg started $started --arg finished $finished --argjson summary "$summary" --slurpfile files $WORK/files.json \
    '{tool: "export-todo.zsh", tool_version: 1, started: $started, finished: $finished, summary: $summary, files: $files[0]}' \
    > $OUT/manifest.json

  # Validate everything, then make it read-only and mark it complete.
  local f
  for f in $OUT/**/*.json(.); do
    if ! jq -e . $f > /dev/null 2>&1; then
      die "a written file is not valid JSON"
    fi
  done
  find $OUT -type f -exec chmod 400 {} +
  find $OUT -type d -exec chmod 700 {} +
  mv -- $OUT ${OUT%.partial}
  OUT=${OUT%.partial}

  print -- "Export complete: $OUT"
  print -- "Summary (local only; do not paste or commit):"
  jq -r '.summary | to_entries[] | "  \(.key): \(.value)"' $OUT/manifest.json
}
main "$@"
