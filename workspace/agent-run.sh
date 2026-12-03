#!/usr/bin/env bash
# agent-run <ID> [task file]
# Starts an autonomous coding agent on a task in its own git worktree (~/agents/<ns>/<ID>, branch
# agent/<ID>) inside a background dtach session; its state lives in ~/.agents/<ns>/<ID>. AGENT_NS (the
# workspace) is <ns>; an agent started before that layout keeps ~/agents/<ID> and ~/.agents/<ID>.
# The task text comes from the file or stdin. Attach: agent-attach <ID>.
#
# Local backend (SKEL_BACKEND=local): the agent runs as the user, so it is NOT isolated from the user's
# account (Keychain, ~/.ssh, files). What this script limits: the environment (an allow-list, see
# below), the env files copied (only projects.json env_files), and the user's Claude config (never
# rewritten; trust is added once, recorded, under Claude Code's lock: agent-claude-config).
set -euo pipefail

die() { echo "agent-run: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "usage: agent-run ABC-123 [task.md]  (or the task text on stdin)"
ns=${AGENT_NS:-}
[[ -z $ns || $ns =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "invalid AGENT_NS: $ns"
src=${2:--}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# The workspace's repo: AGENT_REPO_DIR, else the first clone in ~
repo=${AGENT_REPO_DIR:-}
if [[ -z $repo ]]; then
  # ~/*/.git/ matches directories only: a worktree's .git is a file, so worktrees are skipped.
  # Prefer the clone the workspace is named after (workspace shop-storefront -> clone storefront),
  # else the first clone: a workspace may hold a second repo that sorts first.
  for d in ~/*/.git/; do
    r=$(dirname "$d"); [[ -z $repo ]] && repo=$r
    [[ ${CODER_WORKSPACE_NAME:-} == *"$(basename "$r")" ]] && { repo=$r; break; }
  done
fi
[[ -d $repo/.git ]] || die "no repository found (set AGENT_REPO_DIR)"

# An agent from before the per-workspace layout keeps its folders.
[[ -n $ns && ! -d ~/.agents/$ns/$issue && -d ~/.agents/$issue ]] && ns=
sub=${ns:+$ns/}
state=~/.agents/$sub$issue
sock=$state/sock
wt=~/agents/$sub$issue
branch=agent/$issue
mkdir -p "$state" "$(dirname "$wt")"

alive() { python3 - "$1" <<'PY'
import socket, sys
s = socket.socket(socket.AF_UNIX)
try:
    s.connect(sys.argv[1]); sys.exit(0)
except Exception:
    sys.exit(1)
PY
}
if [[ -S $sock ]] && alive "$sock"; then
  # The session outlives the agent (a shell stays open): an agent that exited may be started again.
  [[ $(cat "$state/status" 2>/dev/null) == running ]] && die "agent $issue is already running: agent-attach $issue"
  pkill -f "dtach -n $sock" 2>/dev/null || true
  sleep 1
fi

# Agents running at once in this workspace (skel passes policy.maxAgents). Idle sessions (summary.md
# written, waiting for review feedback) take no slot.
max=${AGENT_MAX:-5}
[[ $max =~ ^[0-9]+$ ]] || die "AGENT_MAX must be a number"
n=0
shopt -s nullglob
for s in ~/.agents/$sub*/sock; do [[ -S $s && ! -f ${s%/sock}/summary.md ]] && alive "$s" && n=$((n+1)); done
shopt -u nullglob
(( n < max )) || die "$n of $max agents already running here: wait for one, or remove one (agent-ls / agent-clean)"

# The task text
if [[ $src == - ]]; then cat > "$state/task.md"; else cp "$src" "$state/task.md"; fi
[[ -s $state/task.md ]] || die "the task text is empty"

# A worktree on the agent's branch (the main clone, where people work by hand, is left alone)
git -C "$repo" fetch -q origin
base=$(git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
# AGENT_BASE=dev: branch off (and later open the PR into) another branch, e.g. a preview branch
[[ -n ${AGENT_BASE:-} ]] && base=origin/${AGENT_BASE#origin/}
[[ $base =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || die "invalid base: $base"
echo "$base" > "$state/base"
echo "$repo" > "$state/repo"  # agent-review/clean/gc use it when AGENT_REPO_DIR is not set
if [[ ! -d $wt ]]; then
  if git -C "$repo" show-ref -q --verify "refs/heads/$branch"; then
    git -C "$repo" worktree add -q "$wt" "$branch"
  elif git -C "$repo" show-ref -q --verify "refs/remotes/origin/$branch"; then
    git -C "$repo" worktree add -q -b "$branch" "$wt" "origin/$branch"
  else
    # --no-track: no upstream written to the repo's config, so two agents started at once (tester + coder)
    # do not race on its lock; agent-ship sets the upstream with push -u.
    git -C "$repo" worktree add -q --no-track -b "$branch" "$wt" "$base"
  fi
fi

git -C "$wt" rev-parse HEAD > "$state/base_sha"

# Delta: same sync policy as the main clone, so the agent's session shows up in Delta
[[ -f $repo/.delta/settings.json && ! -e $wt/.delta/settings.json ]] && mkdir -p "$wt/.delta" && cp "$repo/.delta/settings.json" "$wt/.delta/"

# Env files are not in git. Only the ones projects.json env_files names for this workspace are copied
# (AGENT_ENV_FILES, repo-relative); none by default.
for f in ${AGENT_ENV_FILES:-}; do
  [[ $f =~ ^[A-Za-z0-9_.][A-Za-z0-9_./-]*$ && $f != *..* ]] || die "invalid env file name: $f"
  if [[ -f $repo/$f && ! -e $wt/$f ]]; then
    git -C "$repo" check-ignore -q "$f" || { echo "agent-run: $f is tracked by git; not copied" >&2; continue; }
    mkdir -p "$(dirname "$wt/$f")"; cp "$repo/$f" "$wt/$f"
  fi
done

# generated/ (codegen output: Prisma client, GraphQL types) is gitignored, so a new worktree has none and
# typecheck/tests fail until codegen runs. Copy the main clone's; -n keeps whatever the worktree already has.
if [[ -d $repo/generated ]] && git -C "$repo" check-ignore -q generated/; then
  mkdir -p "$wt/generated" && cp -an "$repo/generated/." "$wt/generated/"
fi

# Claude Code: trust for the agents' folder and the main clone (for a worktree Claude checks the main
# clone too, else a repo with .claude/settings.json stops at the "pre-approves N permissions" screen).
# Added once, only where missing; nothing else in the user's config is touched.
config=$here/agent-claude-config
[[ -x $config ]] || config="python3 $here/agent-claude-config.py"
$config trust "$(dirname "$wt")" "$repo"
[[ ${SKEL_BACKEND:-} == local ]] || $config onboard

cat > "$state/rules.md" <<EOF
<session>
<role>
You are an autonomous software engineering agent. Task: $issue.
</role>

<situation>
You work in the git worktree $wt on branch $branch (base: $base). Do not touch the main clone $repo.
A person may attach to this session at any time and write to you: answer them.
Tools: use the MCP servers this session has. codegraph, when present, answers callers and usages faster
than grep in a large codebase.

LANGUAGE: work and write ONLY in ${AGENT_LANGUAGE:-English}: code comments, commit messages, the summary,
PR text, questions, notes. Do this even when the task, the codebase docs, or the person write in another
language. User-facing UI strings stay in whatever language the product or design requires.
</situation>

<how_the_run_goes>
1. Understand the task and the code. Install dependencies in this worktree if needed (e.g. npm install).
2. Make the smallest change that fully solves the task, following the project's style and structure.
3. Verify: types, lint, tests of the affected packages. Run dev servers only on a free port; never kill processes you did not start.
4. Small commits; put the task id ($issue) in each message.
5. Do NOT push and do NOT open a PR: commits stay local. The pipeline pushes and opens the PR after your summary.
6. Finish with a short summary: what was done, how to verify, what is left. Write it to $state/summary.md.
   It becomes the PR description; do not mention pushing.
7. Also write $state/public.md: 1-3 short plain sentences for a non-technical reader about the user-visible
   effect. No file paths, code identifiers, commands, hostnames or secrets.
8. Stop any dev servers or background processes you started before writing the summary.
9. When the task is unclear or you hit a blocker, follow <question> in the task's <how_the_run_goes>.
</how_the_run_goes>

<forbidden>
Never: git push in any form, merging, deploying, touching production (servers, databases, CMS), editing .env files, deleting branches.
Databases, because a mistake there cannot be undone: use only local ones (localhost / docker compose here). Production env files are intentionally absent; never copy them from the main clone or point anything at a remote or production database.
</forbidden>
</session>
EOF

model=${AGENT_MODEL:-sonnet}    # set per role by skel from agents.json
effort=${AGENT_EFFORT:-}         # low | medium | high | xhigh | max; empty = the agent's default
runtime=${AGENT_RUNTIME:-claude} # claude | custom (AGENT_CMD with {prompt_file} {model} {effort})
case $effort in ''|low|medium|high|xhigh|max) ;; *) die "AGENT_EFFORT: low|medium|high|xhigh|max" ;; esac  # bash 3.2 (macOS) has no empty regex branch
echo "$model" > "$state/model"
echo "$runtime" > "$state/runtime"
cat "$state/rules.md" "$state/task.md" > "$state/prompt.md"  # one file for runtimes without a system prompt

# Claude settings for this agent, passed with --settings: the workspace defaults, the role's effort, and
# the bypass-mode consent, so the user's own settings.json is never written.
# What skel approved for this agent (AGENT_SCOPE, JSON): the hook below holds its file edits to it.
if [[ -n ${AGENT_SCOPE:-} ]]; then printf '%s' "$AGENT_SCOPE" > "$state/scope.json"; else rm -f "$state/scope.json"; fi
# Hooks of skel's own, beside these scripts: the scope, and the trace into $state/trace (skel reads it at the end).
lib=$here/skel-lib
[[ -f $lib/scope.mjs ]] || lib=$here/../core
python3 - "$state/settings.json" "$effort" "$lib" <<'PY'
import json, os, shlex, sys
base = "/etc/agent-claude-settings.json"
s = json.load(open(base)) if os.path.exists(base) else {}
if sys.argv[2]: s["effortLevel"] = sys.argv[2]
s["skipDangerousModePermissionPrompt"] = True
lib, hooks = sys.argv[3], s.setdefault("hooks", {})
def add(event, command, matcher=None):
    hooks.setdefault(event, []).append({**({"matcher": matcher} if matcher else {}), "hooks": [{"type": "command", "command": command, "timeout": 10}]})
if os.path.exists(os.path.join(lib, "scope.mjs")):
    add("PreToolUse", "node " + shlex.quote(os.path.join(lib, "scope.mjs")), "Edit|Write|MultiEdit|NotebookEdit")
if os.path.exists(os.path.join(lib, "trace.mjs")):
    trace = "SKEL_AGENT_HOOK=1 node " + shlex.quote(os.path.join(lib, "trace.mjs")) + " hook"
    for e in ("SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"): add(e, trace)
    for e in ("PreToolUse", "PostToolUse", "PostToolUseFailure"): add(e, trace, "*")
with open(sys.argv[1] + ".tmp", "w") as f: json.dump(s, f)
os.replace(sys.argv[1] + ".tmp", sys.argv[1])
PY

case $runtime in
  claude) launch='claude --dangerously-skip-permissions --model "$model" "${mcp[@]}" --settings "$state/settings.json" --append-system-prompt "$(cat "$state/rules.md")" "$(cat "$state/task.md")"' ;;
  custom)
    [[ -n ${AGENT_CMD:-} ]] || die "AGENT_RUNTIME=custom needs AGENT_CMD"
    cmd=${AGENT_CMD//\{prompt_file\}/$state/prompt.md}; cmd=${cmd//\{model\}/$model}; cmd=${cmd//\{effort\}/$effort}
    launch=$cmd ;;
  *) die "unknown AGENT_RUNTIME: $runtime (claude | custom)" ;;
esac
printf '%s\n' "$launch" > "$state/launch"

# The environment the agent may see on the local backend: a base allow-list plus agents.<role>.env.
# On a Coder workspace the workspace itself is the boundary and the environment stays as it is.
keep="PATH HOME USER LOGNAME LANG LC_ALL LC_CTYPE TERM COLORTERM SHELL TMPDIR CLAUDE_CONFIG_DIR AGENT_STATE_DIR ${AGENT_ENV_ALLOW:-}"
for v in $keep; do [[ $v =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "invalid name in AGENT_ENV_ALLOW: $v"; done

cat > "$state/run.sh" <<EOF
#!/usr/bin/env bash
cd "$wt"
echo running > "$state/status"; date -u +%Y-%m-%dT%H:%M:%SZ > "$state/started"
mcp=(); [[ -f /etc/agent-mcp.json ]] && mcp=(--mcp-config /etc/agent-mcp.json)
[[ -f "\${SKEL_HOME:-\$HOME/.skel}/agent-mcp.json" ]] && mcp=(--mcp-config "\${SKEL_HOME:-\$HOME/.skel}/agent-mcp.json")
# codegraph (policy.codegraph): skel passes AGENT_MCP_CONFIG (the runtime's codegraph server, local backend) or
# AGENT_CODEGRAPH=0 (off: no index); the skel-installed binary is on PATH beside these scripts.
[[ -n \${AGENT_MCP_CONFIG:-} && -f \${AGENT_MCP_CONFIG:-} ]] && mcp+=(--mcp-config "\$AGENT_MCP_CONFIG")
ex="\$(git rev-parse --git-common-dir)/info/exclude"; grep -qx '.codegraph/' "\$ex" 2>/dev/null || echo '.codegraph/' >> "\$ex"
[[ \${AGENT_CODEGRAPH:-1} != 0 ]] && command -v codegraph >/dev/null && { codegraph init -i >/dev/null 2>&1 || true; }
export AGENT_STATE_DIR="$state"
if [[ \${SKEL_BACKEND:-} == local ]]; then
  for v in \$(compgen -e); do case " $keep " in *" \$v "*) ;; *) unset "\$v" ;; esac; done
fi
model='$model' state='$state'
eval "\$(cat "$state/launch")"
echo "exited \$?" > "$state/status"; date -u +%Y-%m-%dT%H:%M:%SZ > "$state/finished"
echo; echo "[agent-run] the agent exited. This is a shell in $wt; Ctrl-D closes the session."
exec bash -l
EOF
chmod +x "$state/run.sh"

rm -f "$sock"
dtach -n "$sock" -z -r winch bash "$state/run.sh"
echo "Agent $issue started: $wt ($branch)"
echo "Attach: agent-attach $issue   (detach without stopping it: Ctrl-\\)"
echo "Then: agent-ship $issue to push and open the PR, agent-clean $issue to remove it"
