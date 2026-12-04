#!/usr/bin/env zsh
# Publish the WebAssembly core (src/Wasm, NetWasm) so the app and the tests can load it.
emulate -L zsh
setopt err_exit no_unset pipe_fail

usage() {
  print -u2 "usage: ${0:t} [-n] [-h]"
  print -u2 "  Runs 'dotnet publish src/Wasm -c Release'; the output lands in src/Wasm/bin/Release/net10.0-netwasm/publish/."
  print -u2 "  Needs a .NET SDK >= 10.0.303. The system SDK (Arch ships the 10.0.1xx band) is too old; if"
  print -u2 "  ~/.local/share/dotnet-spike exists it is used automatically (override: TASKS_WASM_DOTNET_ROOT)."
  print -u2 "  See docs/sync.md section 8."
  print -u2 "  -n: print what would run."
}

local -a opt_n opt_h
zparseopts -D -E -- n=opt_n h=opt_h || { usage; exit 2 }
if (( $#opt_h )); then usage; exit 0; fi

local root=${0:A:h:h}
local sdk_root=${TASKS_WASM_DOTNET_ROOT:-$HOME/.local/share/dotnet-spike}
if [[ -x $sdk_root/dotnet ]]; then
  export DOTNET_ROOT=$sdk_root
  path=($sdk_root $path)
fi
if (( ! $+commands[dotnet] )); then print -u2 "dotnet is required"; exit 1; fi

if (( $#opt_n )); then
  print "dotnet publish $root/src/Wasm -c Release"
  exit 0
fi

dotnet publish $root/src/Wasm -c Release --nologo -v q
