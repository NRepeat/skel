#!/usr/bin/env bash
# Installs the agent scripts that skel calls (agent-run / ship / clean / review / feedback / gc / status
# / ls / attach / claude-config, and skel-check with its skel-lib/) and their dependencies.
#   Coder workspace (Debian/Ubuntu): `skel workspace setup <workspace>` runs this with the default prefix.
#   This machine (local backend):    `skel install` runs it with SKEL_PREFIX=~/.claude/skel/bin and
#                                    SKEL_NO_DEPS=1 (scripts only); `skel local add` runs it again with deps.
# Needs: git, python3, node (skel-check), Claude Code (`claude`, logged in), `gh` (logged in, for PRs).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
prefix=${SKEL_PREFIX:-/usr/local/bin}
mkdir -p "$prefix" 2>/dev/null || true
sudo=sudo; [[ -w $prefix ]] && sudo=
# codegraph's pinned version: the same as tools/package.json (a test keeps them in step).
CODEGRAPH_VERSION=1.6.4

if [[ -n ${SKEL_NO_DEPS:-} ]]; then :
elif ! command -v dtach >/dev/null; then
  if command -v brew >/dev/null; then brew install dtach >/dev/null
  elif command -v apt-get >/dev/null; then sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq dtach >/dev/null
  else echo "install dtach (it keeps agent sessions alive) and re-run" >&2; exit 1; fi
fi
if [[ -z ${SKEL_NO_DEPS:-} ]] && ! command -v gh >/dev/null; then
  if command -v brew >/dev/null; then brew install gh >/dev/null
  elif command -v apt-get >/dev/null; then sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq gh >/dev/null
  fi
fi

for s in agent-run agent-ship agent-clean agent-review agent-feedback agent-gc agent-status; do
  $sudo install -m 755 "$here/$s.sh" "$prefix/$s"
done
# The one writer of ~/.claude.json (folder trust, under Claude Code's lock; recorded for uninstall).
$sudo install -m 755 "$here/agent-claude-config.py" "$prefix/agent-claude-config"
# skel-check: the mechanical gate (skel.check runs it in the worktree); its contract helpers sit beside it.
# Kept as .cjs behind a wrapper: an extensionless script under a "type": "module" package.json (a local
# install inside an ESM project) would be loaded as ESM and fail on require.
$sudo install -m 644 "$here/skel-check.cjs" "$prefix/skel-check.cjs"
$sudo tee "$prefix/skel-check" >/dev/null <<'EOF'
#!/bin/sh
exec node "$(dirname "$0")/skel-check.cjs" "$@"
EOF
$sudo chmod 755 "$prefix/skel-check"
$sudo mkdir -p "$prefix/skel-lib"
$sudo install -m 644 "$here"/skel-lib/* "$prefix/skel-lib/"
# The agents' hooks (agent-run): the scope check and the trace.
for f in scope trace; do
  if [[ -f $here/../core/$f.mjs ]]; then $sudo install -m 644 "$here/../core/$f.mjs" "$prefix/skel-lib/$f.mjs"; fi
done
# The design references the skeleton agent reads (skel points a Coder agent at $prefix/skel-lib/<name>.md).
for r in functions patterns architecture; do
  if [[ -f $here/../references/$r.md ]]; then $sudo install -m 644 "$here/../references/$r.md" "$prefix/skel-lib/$r.md"; fi
done

# codegraph (policy.codegraph; MIT, github.com/colbymchenry/codegraph): `skel workspace setup` passes
# SKEL_CODEGRAPH=1. The binary for agent-run's per-worktree index, and its MCP server in /etc/agent-mcp.json.
if [[ ${SKEL_CODEGRAPH:-} == 1 ]]; then
  [[ $(codegraph --version 2>/dev/null) == *"$CODEGRAPH_VERSION"* ]] || $sudo npm install -g --no-audit --no-fund --loglevel=error "@colbymchenry/codegraph@$CODEGRAPH_VERSION"
  sudo python3 - <<'PY'
import json, os
p = "/etc/agent-mcp.json"
c = json.load(open(p)) if os.path.exists(p) else {}
c.setdefault("mcpServers", {})["codegraph"] = {"type": "stdio", "command": "codegraph", "args": ["serve", "--mcp"]}
with open(p + ".tmp", "w") as f: json.dump(c, f, indent=2)
os.replace(p + ".tmp", p)
PY
fi

$sudo tee "$prefix/agent-attach" >/dev/null <<'EOF'
#!/usr/bin/env bash
# agent-attach <ID>: attach to an agent's live session (detach without stopping it: Ctrl-\)
id=${1:?usage: agent-attach ID}
shopt -s nullglob
socks=(~/.agents/*/"$id"/sock ~/.agents/"$id"/sock)
[[ ${#socks[@]} -gt 1 ]] && { echo "$id runs in several workspaces: dtach -a <one of: ${socks[*]}> -z -r winch" >&2; exit 1; }
[[ ${#socks[@]} -eq 1 && -S ${socks[0]} ]] || { echo "no live session for $id (agent-ls)" >&2; exit 1; }
exec dtach -a "${socks[0]}" -z -r winch
EOF

$sudo tee "$prefix/agent-ls" >/dev/null <<'EOF'
#!/usr/bin/env bash
# agent-ls: agents on this machine (AGENT_NS: one workspace's, plus those from before the per-workspace
# layout): id, status, live session, start time
shopt -s nullglob
dirs=()
if [[ -n ${AGENT_NS:-} ]]; then dirs+=(~/.agents/"$AGENT_NS"/*/); else for n in ~/.agents/*/; do [[ -f $n/status ]] || dirs+=("$n"*/); done; fi
for d in ~/.agents/*/; do [[ -f $d/status ]] && dirs+=("$d"); done
for d in "${dirs[@]+"${dirs[@]}"}"; do
  [[ -f $d/status || -f $d/task.md ]] || continue
  i=$(basename "$d"); live=no
  if [[ -S $d/sock ]] && python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$d/sock" 2>/dev/null; then live=yes; fi
  printf '%-16s %-10s session=%-3s %s\n' "$i" "$(cat "$d/status" 2>/dev/null | tr ' ' '-' || echo '?')" "$live" "$(cat "$d/started" 2>/dev/null)"
done
EOF
$sudo chmod 755 "$prefix/agent-attach" "$prefix/agent-ls"

for c in claude gh git python3; do command -v "$c" >/dev/null || echo "missing: $c" >&2; done
echo "skel agent tools installed in $prefix"
