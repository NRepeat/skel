#!/usr/bin/env bash
# agent-run <ЗАДАЧА> [файл-с-текстом]
# Запускает автономного Claude Code по задаче в отдельном git worktree
# (~/agents/<ЗАДАЧА>, ветка agent/<ЗАДАЧА>) внутри фоновой сессии dtach.
# Текст задачи — из файла или stdin. Подключиться: agent-attach <ЗАДАЧА>.
set -euo pipefail

die() { echo "agent-run: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "использование: agent-run MIO-123 [task.md]  (или текст задачи в stdin)"
src=${2:--}

# Репозиторий окружения: AGENT_REPO_DIR или первый клон в ~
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
[[ -d $repo/.git ]] || die "не нашёл репозиторий (задай AGENT_REPO_DIR)"

state=~/.agents/$issue
sock=$state/sock
wt=~/agents/$issue
branch=agent/$issue
mkdir -p "$state"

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
  die "агент $issue уже работает — agent-attach $issue"
fi

# Лимит одновременных агентов в окружении (ресурсы хоста)
max=${AGENT_MAX:-3}
n=0
# idle sessions (summary.md written, waiting for review feedback) don't take a slot — same rule as the dispatcher
for s in ~/.agents/*/sock; do [[ -S $s && ! -f ${s%/sock}/summary.md ]] && alive "$s" && n=$((n+1)); done
(( n < max )) || die "уже работает $n агент(ов) из $max — дождись или убери: agent-ls / agent-clean"

# Текст задачи
if [[ $src == - ]]; then cat > "$state/task.md"; else cp "$src" "$state/task.md"; fi
[[ -s $state/task.md ]] || die "пустой текст задачи"

# Worktree на ветке агента (основной клон, где работаешь руками, не трогаем)
git -C "$repo" fetch -q origin
base=$(git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
# AGENT_BASE=dev — branch off (and later open the PR into) another branch, e.g. a preview branch
[[ -n ${AGENT_BASE:-} ]] && base=origin/${AGENT_BASE#origin/}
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

# .env-файлы не в git — копируем из основного клона, НО только локальные/dev:
# боевые (prod/production/preview/staging, .bc) агенту не даём — Next.js сам грузит .env.production* при build.
( cd "$repo" && find . -name node_modules -prune -o -name '.env*' -type f ! -name '*.bak*' \
    ! -iname '*prod*' ! -iname '*preview*' ! -iname '*staging*' ! -name '*.bc' -print ) |
while read -r f; do
  if [[ ! -e $wt/$f ]] && git -C "$repo" check-ignore -q "$f"; then
    mkdir -p "$(dirname "$wt/$f")"; cp "$repo/$f" "$wt/$f"
  fi
done

# generated/ (codegen output: Prisma client, GraphQL types) is gitignored, so a new worktree has none and
# typecheck/tests fail until codegen runs. Copy the main clone's; -n keeps whatever the worktree already has.
if [[ -d $repo/generated ]] && git -C "$repo" check-ignore -q generated/; then
  mkdir -p "$wt/generated" && cp -an "$repo/generated/." "$wt/generated/"
fi

# Claude: папка доверенная, режим без подтверждений принят заранее
python3 - "$wt" "$repo" <<'PY'
import json, os, sys
p = os.path.expanduser("~/.claude.json")
d = json.load(open(p)) if os.path.exists(p) else {}
# доверие: рабочая копия агента + основная копия репо (для git worktree Claude проверяет и её —
# иначе repo с .claude/settings.json показывает экран «pre-approves N permissions» и агент встаёт)
for _p in sys.argv[1:]:
    d.setdefault("projects", {}).setdefault(_p, {})["hasTrustDialogAccepted"] = True
d["hasCompletedOnboarding"] = True
json.dump(d, open(p, "w"), indent=2)
s = os.path.expanduser("~/.claude/settings.json")
os.makedirs(os.path.dirname(s), exist_ok=True)
c = json.load(open(s)) if os.path.exists(s) else {}
c["skipDangerousModePermissionPrompt"] = True
json.dump(c, open(s, "w"), indent=2)
PY

cat > "$state/rules.md" <<EOF
You are an autonomous software engineering agent. Task: $issue.
You work in the git worktree $wt on branch $branch (base: $base). Do not touch the main clone $repo.
A human may attach to this session at any time and message you — answer them.

LANGUAGE: work and write ONLY in ${AGENT_LANGUAGE:-English} — code comments, commit messages, the summary,
PR text, questions, notes. Do this even when the task, the codebase docs, or the human write in another
language. User-facing UI strings stay in whatever language the product/design requires.

Workflow:
1. Understand the task and the code. Install dependencies in this worktree if needed (e.g. pnpm install).
2. Make the smallest change that fully solves the task, following the project's style and structure.
3. Verify: types, lint, tests of the affected packages. Run dev servers only on a free port; never kill processes you did not start.
4. Small commits; put the issue ID ($issue) in each message.

Tools (MCP):
- codemode — PREFERRED way to use the MCP servers below (user rule). \`get_api({servers:[...]})\` gives their TypeScript signatures; \`run_code\` runs one async JS snippet calling \`await codemode.<server>.<tool>(args)\` (server ids: chrome_devtools, stealth_browser, patterns, codegraph, figma). Whenever you need 2+ MCP calls in a row (open page → click → console → screenshot, several pattern/figma lookups), do them in ONE run_code instead of separate tool calls; return a screenshot's content array to see it. Call a server's tools directly only for a single one-off call or if codemode fails.
- patterns — design-pattern and refactoring catalogs; consult it when designing structure or refactoring. Sections: \`How to Implement\` for patterns, \`How to Refactor\` for refactorings (\`search\` first to get the id). It also holds team rules (kind \`rules\`, e.g. \`ui-hint-text\`) — check them before UI work.
- codegraph — code graph of this repository (callers, usages); prefer it over long greps in a large codebase.
- chrome-devtools — headless Chrome: open the local dev server, check UI changes, console, network, take screenshots. Verify every UI change this way.
- stealth-browser — browser for sites that block automation (external sites, scraping); chrome-devtools is enough for your own dev server.
- figma — designs from a Figma link in the task: structure, sizes, colors, texts. If the task links a Figma design, match the implementation to it.

5. Do NOT push and do NOT open a PR: commits stay local. The pipeline pushes and opens the PR after your summary; a separate reviewer agent then reviews it.
6. Finish with a short summary: what was done, how to verify, what is left. Also write it to $state/summary.md. It becomes the PR description — do not mention pushing.
7. Also write $state/public.md — written for a non-technical client/PM: 1–3 short plain sentences about the user-visible or business effect. NO file paths, code identifiers, function/variable/env names, line numbers, commit hashes, commands, hostnames, secrets, and no internal tooling words (agent, workspace, Coder, worktree, dispatcher, pipeline). It is posted to Linear and mirrored to the client's Slack.

Forbidden: git push in any form, merging, deploying, touching production (servers, databases, CMS), editing .env files, deleting branches.
Databases: use only local ones (localhost / docker compose in this workspace). Production env files are intentionally absent; never copy them from the main clone or point anything at a remote/production database.
Stop any dev servers or background processes you started before writing the summary.
Performance (user rule): read the team rule \`perf-checklist\` (patterns MCP, kind rules) and apply the items relevant to what you build.
Code lenses (user rule): read the team rule \`code-review-lenses\` from the patterns MCP (kind rules) before coding and apply its three lenses — readability, relevance (the simplest solution sized to the real business), quality — to every file you touch; do not copy a dense style from existing code. Say in the summary what you simplified or deleted.
No questions (user rule): nobody answers you while you work, and a question blocks the run. When a choice comes up, take the safest option that keeps the task moving, do it, and explain it under "Decisions" in the summary; if part of the task cannot be done safely, skip that part and say so there.
UI hint text (user rule): do NOT add any new hint/helper/explanatory text to the UI — field hints, captions under inputs, tooltips, info banners, empty-state explanations, placeholder sentences — unless the task gives that exact text. If you think one is needed, do not add it: list it under "Proposed hints" in the summary; the user decides.
If the task is unclear or you hit a blocker, follow the No questions rule: take the safest option and record it under "Decisions".
EOF

model=${AGENT_MODEL:-sonnet}    # set per role by orch from agents.json
effort=${AGENT_EFFORT:-}         # low | medium | high | xhigh | max; empty = the agent's default
runtime=${AGENT_RUNTIME:-claude} # claude | custom (AGENT_CMD with {prompt_file} {model} {effort})
case $effort in ''|low|medium|high|xhigh|max) ;; *) die "AGENT_EFFORT: low|medium|high|xhigh|max" ;; esac  # bash 3.2 (macOS) has no empty regex branch
echo "$model" > "$state/model"
cat "$state/rules.md" "$state/task.md" > "$state/prompt.md"  # one file for runtimes without a system prompt

# Claude settings for this agent: the workspace defaults plus the role's effort
python3 - "$state/settings.json" "$effort" <<'PY'
import json, os, sys
base = "/etc/agent-claude-settings.json"
s = json.load(open(base)) if os.path.exists(base) else {}
if sys.argv[2]: s["effortLevel"] = sys.argv[2]
json.dump(s, open(sys.argv[1], "w"))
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

cat > "$state/run.sh" <<EOF
#!/usr/bin/env bash
cd "$wt"
echo running > "$state/status"; date -u +%Y-%m-%dT%H:%M:%SZ > "$state/started"
mcp=(); [[ -f /etc/agent-mcp.json ]] && mcp=(--mcp-config /etc/agent-mcp.json)
[[ -f "\${SKEL_HOME:-\$HOME/.skel}/agent-mcp.json" ]] && mcp=(--mcp-config "\${SKEL_HOME:-\$HOME/.skel}/agent-mcp.json")
# codegraph (policy.codegraph): orch passes AGENT_MCP_CONFIG (the runtime's codegraph server, local backend) or
# AGENT_CODEGRAPH=0 (off: no index); the skel-installed binary is on PATH beside these scripts.
[[ -n \${AGENT_MCP_CONFIG:-} && -f \${AGENT_MCP_CONFIG:-} ]] && mcp+=(--mcp-config "\$AGENT_MCP_CONFIG")
ex="\$(git rev-parse --git-common-dir)/info/exclude"; grep -qx '.codegraph/' "\$ex" 2>/dev/null || echo '.codegraph/' >> "\$ex"
[[ \${AGENT_CODEGRAPH:-1} != 0 ]] && command -v codegraph >/dev/null && { codegraph init -i >/dev/null 2>&1 || true; }
export AGENT_STATE_DIR="$state"
model='$model' state='$state'
eval "\$(cat "$state/launch")"
echo "exited \$?" > "$state/status"; date -u +%Y-%m-%dT%H:%M:%SZ > "$state/finished"
echo; echo "[agent-run] the agent exited. This is a shell in $wt; Ctrl-D closes the session."
exec bash -l
EOF
chmod +x "$state/run.sh"

rm -f "$sock"
dtach -n "$sock" -z -r winch bash "$state/run.sh"
echo "Агент $issue запущен: $wt ($branch)"
echo "Подключиться: agent-attach $issue   (отключиться, не останавливая: Ctrl-\\)"
echo "Потом: agent-ship $issue — отправить (push + PR), agent-clean $issue — убрать"
