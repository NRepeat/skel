#!/usr/bin/env bash
# Prepares one Coder workspace (any Debian/Ubuntu-based image) to host skel agents: installs the agent
# scripts that orch calls (agent-run / ship / clean / review / feedback / gc / status / ls / attach)
# and their dependencies. Run it once per workspace, from the Mac:
#   tar -C <skel>/workspace -c . | coder ssh <workspace> -- 'mkdir -p /tmp/skel && tar -C /tmp/skel -x && bash /tmp/skel/setup.sh'
# Needs in the workspace: git, python3, Claude Code (`claude`, logged in) and `gh` (logged in, for PRs).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

if ! command -v dtach >/dev/null || ! command -v gh >/dev/null; then
  sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq dtach gh >/dev/null
fi

for s in agent-run agent-ship agent-clean agent-review agent-feedback agent-gc agent-status; do
  sudo install -m 755 "$here/$s.sh" "/usr/local/bin/$s"
done

sudo tee /usr/local/bin/agent-attach >/dev/null <<'EOF'
#!/usr/bin/env bash
# agent-attach <ID>: attach to an agent's live session (detach without stopping it: Ctrl-\)
sock=~/.agents/${1:?usage: agent-attach ID}/sock
[[ -S $sock ]] || { echo "no live session for $1 (agent-ls)" >&2; exit 1; }
exec dtach -a "$sock" -z -r winch
EOF

sudo tee /usr/local/bin/agent-ls >/dev/null <<'EOF'
#!/usr/bin/env bash
# agent-ls: agents in this workspace — id, status, live session, start time
shopt -s nullglob
for d in ~/.agents/*/; do
  i=$(basename "$d"); live=no
  if [[ -S $d/sock ]] && python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$d/sock" 2>/dev/null; then live=yes; fi
  printf '%-16s %-10s session=%-3s %s\n' "$i" "$(cat "$d/status" 2>/dev/null || echo '?')" "$live" "$(cat "$d/started" 2>/dev/null)"
done
EOF
sudo chmod 755 /usr/local/bin/agent-attach /usr/local/bin/agent-ls

for c in claude gh git; do command -v "$c" >/dev/null || echo "missing in this workspace: $c" >&2; done
echo "skel agent tools installed: $(ls /usr/local/bin | grep -c '^agent-') commands"
