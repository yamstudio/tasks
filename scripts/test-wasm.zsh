#!/usr/bin/env zsh
# Build the WebAssembly core (NetWasm) and run the shared test vectors against it.
emulate -L zsh
setopt err_exit no_unset pipe_fail

usage() {
  print -u2 "usage: ${0:t} [-n] [-h]"
  print -u2 "  Publishes src/Wasm (needs a .NET SDK >= 10.0.303) and runs tests/wasm/*.test.mjs with Node."
  print -u2 "  The system SDK (Arch ships the 10.0.1xx band) is too old for NetWasm. If ~/.local/share/dotnet-spike"
  print -u2 "  exists it is used automatically; override with TASKS_WASM_DOTNET_ROOT. See docs/sync.md section 8."
  print -u2 "  -n: print what would run."
}

local -a opt_n opt_h
zparseopts -D -E -- n=opt_n h=opt_h || { usage; exit 2 }
if (( $#opt_h )); then usage; exit 0; fi

local root=${0:A:h:h}

if (( ! $+commands[node] )); then print -u2 "node is required"; exit 1; fi

if (( $#opt_n )); then
  $root/scripts/publish-wasm.zsh -n
  print "node --test $root/tests/wasm/"
  exit 0
fi

$root/scripts/publish-wasm.zsh
node --test $root/tests/wasm/
