#!/usr/bin/env zsh
# One-time converter: turns the raw Microsoft To Do export (docs/import.md) into ONE flat JSON file for the
# importer (src/Importer). Verifies the manifest hashes first, leaves the raw export untouched, and drops what
# is not imported: the auto-created "Flagged Emails" list, linked resources, reminders, categories and
# attachments. Graph field names are kept; the C# importer does the mapping. Deliberately no tests.
# Output goes OUTSIDE the repository and is the owner's personal data: never commit or paste it.
#
#   usage: convert-export.zsh [-n] [-h] [export-dir]    (default: the newest complete export)
#   -n   dry run: verify and report counts, write nothing
emulate -L zsh
setopt err_exit no_unset pipe_fail
umask 077

die() {
  print -u2 -- "convert-export: $*"
  exit 1
}

typeset -a opt_h opt_n
zparseopts -D -E -- h=opt_h n=opt_n
if (( $#opt_h )); then
  print -u2 -- "usage: ${0:t} [-n] [-h] [export-dir]"
  print -u2 -- "  Converts the raw export to \${TASKS_CONVERTED_DIR:-~/.local/share/tasks/converted}/<timestamp>.json"
  exit 0
fi
for tool in jq sha256sum; do
  if (( ! $+commands[$tool] )); then
    die "$tool not found"
  fi
done

typeset -g root=${TASKS_EXPORT_DIR:-$HOME/.local/share/tasks/export}
typeset -g outdir=${TASKS_CONVERTED_DIR:-$HOME/.local/share/tasks/converted}
typeset -g src=${1:-}
if [[ -z $src ]]; then
  src=( $root/*(/N:t) )
  src=( ${src:#*.partial} )
  if (( ! $#src )); then
    die "no complete export under $root"
  fi
  src=$root/${${(o)src}[-1]}
fi
if [[ ! -f $src/manifest.json ]]; then
  die "$src has no manifest.json"
fi
if [[ -n "$(git -C $outdir rev-parse --show-toplevel 2>/dev/null)" ]]; then
  die "output directory $outdir is inside a git repository"
fi

print -- "verifying manifest hashes (${src:t})..."
( cd $src && jq -r '.files[] | "\(.sha256)  \(.path)"' manifest.json | sha256sum -c --quiet ) || die "manifest check failed; do not convert"

typeset -g work
work="$(mktemp -d)"
trap 'rm -rf -- $work' EXIT

typeset -i n skipped=0 kept=0
typeset -i total=$(jq '.value | length' $src/lists.p001.json)
: > $work/tasks.ndjson
: > $work/lists.ndjson
for (( n = 1; n <= total; n++ )); do
  dir=$src/$(printf 'L%04d' $n)
  list="$(jq -c ".value[$((n - 1))]" $src/lists.p001.json)"
  if [[ $(print -r -- $list | jq -r '.wellknownListName') == flaggedEmails ]]; then
    skipped+=1
    continue
  fi
  kept+=1
  print -r -- $list | jq -c '{id, displayName, wellknownListName}' >> $work/lists.ndjson
  id=$(print -r -- $list | jq -r '.id')
  for page in $dir/tasks.p*.json(N); do
    jq -c --arg listId $id '.value[] | {
      id, listId: $listId, title, body: (.body.content // ""), importance, status,
      dueDateTime: (.dueDateTime.dateTime // null), completedDateTime: (.completedDateTime.dateTime // null),
      createdDateTime, lastModifiedDateTime,
      steps: [ (.checklistItems // [])[] | {id, displayName, isChecked, createdDateTime, checkedDateTime} ]
    }' $page >> $work/tasks.ndjson
  done
done

jq -n --slurpfile lists $work/lists.ndjson --slurpfile tasks $work/tasks.ndjson --arg export ${src:t} \
  '{export: $export, lists: $lists, tasks: $tasks}' > $work/out.json

typeset -i steps=$(jq '[.tasks[].steps | length] | add // 0' $work/out.json)
print -- "kept $kept lists (skipped $skipped), $(jq '.tasks | length' $work/out.json) tasks, $steps steps"
if (( $#opt_n )); then
  print -- "dry run: nothing written"
  exit 0
fi
mkdir -p -m 700 $outdir
typeset -g dest=$outdir/${src:t}.json
if [[ -e $dest ]]; then
  die "$dest already exists; not overwriting"
fi
mv $work/out.json $dest
chmod 600 $dest
print -- "wrote $dest"
