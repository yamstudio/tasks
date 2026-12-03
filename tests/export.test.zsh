#!/usr/bin/env zsh
# Tests for scripts/export-todo.zsh against tests/fake_graph.py. Everything is synthetic.
emulate -L zsh
setopt err_exit no_unset pipe_fail

typeset -g root=${0:A:h:h}
typeset -g script=$root/scripts/export-todo.zsh
typeset -gi failures=0 total=0
typeset -ga cleanup=()
typeset -g t port server_pid="" log out rc

trap 'if [[ -n $server_pid ]]; then kill $server_pid 2>/dev/null || true; fi; rm -rf -- $cleanup' EXIT

new_dir() {
  t="$(mktemp -d)"
  cleanup+=( $t )
}

start_server() {  # start_server <scenario>
  new_dir
  log=$t/server.log
  : > $log
  python3 -I $root/tests/fake_graph.py --port-file $t/port --log $log --scenario "$1" &
  server_pid=$!
  local i
  for i in {1..100}; do
    if [[ -s $t/port ]]; then
      break
    fi
    sleep 0.1
  done
  port=$(<$t/port)
}

stop_server() {
  kill $server_pid 2>/dev/null || true
  wait $server_pid 2>/dev/null || true
  server_pid=""
}

run_export() {  # run_export [args]; sets $out and $rc
  rc=0
  out="$(env HOME=$t TASKS_EXPORT_DIR=$t/export TASKS_CLIENT_ID=fixture-client TASKS_RETRY_BASE=0 \
    TASKS_GRAPH_URL=http://127.0.0.1:$port/v1.0 TASKS_AUTH_URL=http://127.0.0.1:$port/auth \
    $script "$@" 2>&1)" || rc=$?
}

record() {  # record <description> <status>
  total+=1
  if (( $2 == 0 )); then
    print -- "ok   $1"
  else
    print -- "FAIL $1"
    failures+=1
  fi
}

check() {  # check <description> <zsh condition>   (evaluated as [[ ... ]])
  local result=0
  eval "[[ $2 ]]" || result=$?
  record $1 $result
}

check_cmd() {  # check_cmd <description> <command...>   (passes when the command succeeds)
  local desc=$1 result=0
  shift
  "$@" > /dev/null 2>&1 || result=$?
  record $desc $result
}

# --- no server needed ---------------------------------------------------------------------------
new_dir; port=9
run_export -h
check "-h prints usage and exits 0" '$rc -eq 0 && -n $out' 

run_export -n
check "dry run exits 0 and writes nothing" '$rc -eq 0 && ! -e $t/export' 

rc=0; out="$(env -u TASKS_CLIENT_ID HOME=$t TASKS_EXPORT_DIR=$t/export $script 2>&1)" || rc=$?
check "missing client id fails clearly" '$rc -eq 1 && $out == *"client id"*' 

new_dir; git init -q $t/repo
rc=0; out="$(env HOME=$t TASKS_EXPORT_DIR=$t/repo/export TASKS_CLIENT_ID=x TASKS_AUTH_URL=http://127.0.0.1:9 $script 2>&1)" || rc=$?
check "refuses an export directory inside a git repository" '$rc -eq 1 && $out == *"git repository"*' 

# --- happy path, with a pending sign-in poll ----------------------------------------------------
start_server pending
run_export
typeset -ga found
typeset -g dir
found=( $t/export/*(N/) )
check "full export exits 0" '$rc -eq 0' 
check "exactly one completed export, no .partial left" '$#found -eq 1 && $found[1] != *.partial' 
dir=$found[1]
typeset -g m=$dir/manifest.json
check_cmd "summary: 2 lists, 5 tasks (3 open, 2 completed)" jq -e '.summary | .lists == 2 and .tasks == 5 and .open == 3 and .completed == 2' $m
check_cmd "summary: notes, starred, recurring, reminder, categories, attachments" jq -e '.summary | .with_notes == 1 and .starred == 1 and .recurring == 1 and .with_reminder == 1 and .with_categories == 1 and .with_attachments == 1' $m
check_cmd "summary: checklist, linked resource, attachment file, shared list" jq -e '.summary | .tasks_with_checklist == 1 and .tasks_with_linked_resources == 1 and .attachment_files == 1 and .shared_lists == 1' $m
check_cmd "summary: created date range" jq -e '.summary | (.created_first | startswith("2014-03-04")) and (.created_last | startswith("2020-01-01"))' $m
check "paging: both pages of list 1's tasks were written" '-e $dir/L0001/tasks.p002.json' 
check "checklist, linked and attachment files exist" '-e $dir/L0001/T0001.checklist.p001.json && -e $dir/L0001/T0002.linked.p001.json && -e $dir/L0001/T0003.attachment.A001.json' 
check_cmd "attachment content was fetched" jq -e '.contentBytes != null' $dir/L0001/T0003.attachment.A001.json
verify_hashes() { (cd $dir && jq -r '.files[] | "\(.sha256)  \(.path)"' manifest.json | sha256sum -c --quiet) }
check_cmd "manifest hashes verify" verify_hashes
check "files are read-only (400) and directories 700" '$(stat -c %a $dir/lists.p001.json) == 400 && $(stat -c %a $dir) == 700' 
no_token() { ! grep -rq 'fixture-token' $dir }
check_cmd "no token written to disk" no_token
no_titles() { [[ -z "$(find $dir -name '*Example*')" ]] }
check_cmd "file names carry no titles" no_titles
check "output prints the summary, no titles" '$out == *"tasks: 5"* && $out != *"Example"*' 
stop_server

# --- throttling and token expiry mid-run ---------------------------------------------------------
start_server throttle,expire
run_export
found=( $t/export/*(N/) )
check "throttle plus expired token: export still completes" '$rc -eq 0 && $#found -eq 1 && $found[1] != *.partial'
check "a new sign-in happened after the token expired (2 device codes)" '$(grep -c "^devicecode$" $log) -eq 2'
check_cmd "same totals after retries" jq -e '.summary | .tasks == 5 and .lists == 2' $found[1]/manifest.json
stop_server

# --- a server error that never recovers ----------------------------------------------------------
start_server fail500
run_export
found=( $t/export/*(N/) )
check "persistent 500: exits non-zero" '$rc -ne 0'
check "the incomplete export stays marked .partial" '$#found -eq 1 && $found[1] == *.partial'
check "error output has no ids or titles" '$out != *fixture-* && $out != *Example*' 
stop_server

print -- "$((total - failures))/$total passed"
(( failures == 0 ))
