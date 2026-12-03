#!/usr/bin/env zsh
# Tests for scripts/check-no-data.zsh. Bad strings are assembled at runtime and
# are invented; nothing here is real data.
emulate -L zsh
setopt err_exit no_unset pipe_fail

typeset -g guard=${0:A:h:h}/scripts/check-no-data.zsh
typeset -gi failures=0 total=0
typeset -ga dirs=()
typeset -g out
trap 'rm -rf -- $dirs' EXIT

fresh_repo() {
  local d
  d="$(mktemp -d)"
  dirs+=( $d )
  builtin cd $d
  git init -q -b master .
}

stage() {  # stage <path> <content>
  mkdir -p -- ${1:h}
  print -r -- "$2" > $1
  git add -- $1
}

run_guard() {  # run_guard [args]; sets $out, returns the guard's status
  local rc=0
  out="$($guard "$@" 2>&1)" || rc=$?
  return $rc
}

check() {  # check <expect pass|fail> <description> [guard args]
  local expect=$1 desc=$2; shift 2
  local rc=0
  total+=1
  run_guard "$@" || rc=$?
  if [[ $expect == pass && $rc -eq 0 ]] || [[ $expect == fail && $rc -eq 1 ]]; then
    print -- "ok   $desc"
  else
    print -- "FAIL $desc (expected $expect, exit $rc)"
    failures+=1
  fi
}

jwt="eyJ""hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ""zdWIiOiIxMjM0NTY3ODkwIn0"
graphid="AAM""kAGI2NjZmZjEwLTQ2ZTktNDY0Ni05MTc1LWUwMDI5ZTVkM2JjZgBGAAAAAAA"

fresh_repo; stage README.md "just words"
check pass "clean change"

fresh_repo; stage .env "A=1"
check fail "env file"
fresh_repo; stage .env.example "A="
check pass "env example file"
fresh_repo; stage lists.json "[]"
check fail "export-shaped lists.json"
fresh_repo; stage manifest.json "{}"
check fail "export-shaped manifest.json"
fresh_repo; stage tasks-3.json "[]"
check fail "export-shaped tasks-3.json"
fresh_repo; stage src/tasks-list.json "[]"
check pass "similar but unrelated json name"
fresh_repo; stage exports/a.txt "x"
check fail "exports directory"
fresh_repo; stage key.pem "x"
check fail "key file"
fresh_repo; stage infra/terraform.tfvars "x = 1"
check fail "tfvars file"
fresh_repo; stage infra/terraform.tfvars.example "x = 1"
check pass "tfvars example file"
fresh_repo; stage infra/backend.hcl "x = 1"
check fail "backend.hcl"
fresh_repo; stage infra/backend.hcl.example "x = 1"
check pass "backend.hcl example"
fresh_repo; stage infra/x.tfstate "{}"
check fail "tfstate"
fresh_repo; stage infra/x.tfstate.backup "{}"
check fail "tfstate backup"
fresh_repo; stage infra/.terraform/p.txt "x"
check fail ".terraform directory"
fresh_repo; stage infra/.terraform.lock.hcl "provider"
check pass "provider lock file is committable"

fresh_repo; stage notes.md "token $jwt"
check fail "jwt in content"
fresh_repo; stage notes.md "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789"
check fail "bearer token in content"
fresh_repo; stage notes.md "id $graphid"
check fail "graph id in content"
fresh_repo; stage notes.md 'tenant id: 11111111-2222-3333-4444-555555555555'
check fail "tenant guid in content"
fresh_repo; stage notes.md 'tenant id: 00000000-0000-0000-0000-000000000000'
check pass "all-zero placeholder guid"
fresh_repo; stage notes.md 'a plain id 11111111-2222-3333-4444-555555555555 with no keyword'
check pass "guid without a tenant/client/subscription keyword"
fresh_repo; stage notes.md 'Server=x;Password=hunter2hunter2;'
check fail "connection string password"
fresh_repo; stage notes.md 'https://example.azurewebsites.net/'
check fail "azure host name"

fresh_repo; stage docs/x.json '{"@odata.nextLink": "x"}'
check fail "raw graph json outside tests"
fresh_repo; stage tests/fixtures/page.json '{"@odata.nextLink": "x"}'
check pass "graph-shaped fixture under tests"
fresh_repo; stage scripts/export-todo.zsh '{"@odata.nextLink": "x"}'
check pass "the export script may name the paging field"
fresh_repo; stage scripts/other.zsh '{"@odata.nextLink": "x"}'
check fail "other scripts may not"

fresh_repo; stage README.md "ok"; print "A=1" > .env
check pass "unstaged bad file is ignored in staged mode"
fresh_repo; stage README.md "ok"
check pass "-a on a clean tree" -a
fresh_repo; stage .env "A=1"
check fail "-a catches tracked env file" -a

fresh_repo; stage notes.md "token $jwt"
run_guard || true
total+=1
if [[ $out == *$jwt* ]]; then
  print -- "FAIL output leaked the matched content"; failures+=1
else
  print -- "ok   output does not echo matched content"
fi

print -- "$((total - failures))/$total passed"
(( failures == 0 ))
