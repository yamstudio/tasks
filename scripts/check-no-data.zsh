#!/usr/bin/env zsh
# Blocks commits that look like they contain real task data or secrets.
# Default: checks what is staged. -a: checks every tracked file. -h: help.
# It never prints matched content, only the file and the reason.
main() {
  emulate -L zsh
  setopt err_exit no_unset pipe_fail

  typeset -a opt_h opt_a files bad
  zparseopts -D -E -- h=opt_h a=opt_a
  if (( $#opt_h )); then
    print -u2 -- "usage: ${0:t} [-a] [-h]"
    print -u2 -- "  checks staged changes (or all tracked files with -a) for data and secret patterns"
    return 0
  fi
  if ! git rev-parse --git-dir >/dev/null 2>&1; then
    print -u2 -- "check-no-data: not inside a git repository"
    return 2
  fi
  cd "$(git rev-parse --show-toplevel)"

  if (( $#opt_a )); then
    files=( ${(f)"$(git -c core.quotepath=off ls-files)"} )
  else
    files=( ${(f)"$(git -c core.quotepath=off diff --cached --name-only --diff-filter=ACMR)"} )
  fi

  # Path rules: regex, reason.
  typeset -a path_rules=(
    '(^|/)\.env(\.[^/]*)?$'                   'environment file'
    '\.(pem|pfx|p12|key|kdbx)$'               'key or certificate file'
    '(^|/)(export|exports|backup|backups)/'   'export or backup directory'
    '(^|/)(manifest|lists)\.json$'            'looks like a raw export file'
    '(^|/)tasks-[0-9]+\.json$'                'looks like a raw export file'
    '\.tfvars$'                               'Terraform variables file (environment-specific values)'
    '(^|/)backend\.hcl$'                      'Terraform backend config (environment-specific names)'
    '\.tfstate(\.[^/]*)?$'                    'Terraform state'
    '(^|/)\.terraform/'                       'Terraform working directory'
  )
  # Content rules: grep flags, regex, reason. Matched lines are never printed.
  typeset -a content_rules=(
    '-E'  'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}'  'looks like a JWT or access token'
    '-E'  '[Bb]earer[[:space:]]+[A-Za-z0-9._~+/=-]{20,}'  'looks like a bearer token'
    '-E'  '(AAMk|AQMk)[A-Za-z0-9_=-]{20,}'                'looks like a Microsoft Graph id'
    '-E'  '"@odata\.(context|nextLink|deltaLink)"'        'looks like raw Graph JSON'
    '-iE' '(tenant|client|subscription).*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' 'tenant, client or subscription id'
    '-E'  '(Password|Pwd)=[^;[:space:]]{4,}'              'looks like a connection string password'
    '-E'  '\.(database\.windows|azurewebsites)\.net'      'names an Azure host'
  )

  local f text i rc
  for f in $files; do
    for (( i = 1; i <= $#path_rules; i += 2 )); do
      if [[ $f =~ ${path_rules[i]} && $f != *.example ]]; then
        bad+=( "$f: ${path_rules[i+1]}" )
      fi
    done

    # The guard and its tests necessarily contain the patterns.
    if [[ $f == scripts/check-no-data.zsh || $f == tests/guard.test.zsh ]]; then
      continue
    fi
    if (( $#opt_a )); then
      text="$(grep -I '' -- $f 2>/dev/null || true)"
    else
      text="$(git diff --cached -U0 --no-color -- $f | grep '^+' | grep -v '^+++ ' || true)"
    fi
    [[ -n $text ]] || continue

    for (( i = 1; i <= $#content_rules; i += 3 )); do
      # Test fixtures look like Graph payloads (with invented ids), and the export script's source names
      # the paging field it follows. Real data never lives in either place.
      if [[ ${content_rules[i+2]} == 'looks like raw Graph JSON' && ( $f == tests/* || $f == scripts/export-todo.zsh ) ]]; then
        continue
      fi
      if print -r -- $text | grep ${content_rules[i]} -q -- ${content_rules[i+1]}; then
        # Placeholder all-zero ids are fine.
        if [[ ${content_rules[i+2]} == 'tenant, client or subscription id' ]]; then
          if ! print -r -- $text | grep -iE -- ${content_rules[i+1]} | grep -qvE '0{8}-0{4}-0{4}-0{4}-0{12}'; then
            continue
          fi
        fi
        bad+=( "$f: ${content_rules[i+2]}" )
      fi
    done
  done

  if (( $#bad )); then
    print -u2 -- "check-no-data: blocked. This repository is public; real task data and secrets must never be committed."
    print -u2 -- "  ${(F)bad}"
    print -u2 -- "Fix the files (use invented examples). Do not bypass this check."
    return 1
  fi
}
main "$@"
