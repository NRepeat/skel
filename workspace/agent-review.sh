#!/usr/bin/env bash
# agent-review <ЗАДАЧА> <НОМЕР_PR> — ревью PR отдельным агентом (чистый контекст, только чтение).
# Берёт ровно то, что лежит в PR (pull/N/head), в отдельный worktree ~/agents/review-<ЗАДАЧА>,
# запускает Claude без права правок, публикует ревью комментарием в PR (gh pr review --comment).
# Работает в фоне (dtach); результат: ~/.agents-review/<ЗАДАЧА>/{review.md,verdict,sha,status}.
# verdict: APPROVE | CHANGES | ERROR.  Сам ничего не мёржит и не пушит.
set -euo pipefail
die() { echo "agent-review: $*" >&2; exit 1; }

issue=${1:-}; pr=${2:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ && $pr =~ ^[0-9]+$ ]] || die "использование: agent-review MIO-123 42"

repo=${AGENT_REPO_DIR:-$(cat ~/.agents/"$issue"/repo 2>/dev/null || true)}
if [[ -z $repo ]]; then for d in ~/*/.git; do repo=$(dirname "$d"); break; done; fi
[[ -n $repo ]] || die "не найден репозиторий"

rs=~/.agents-review/$issue
rv=~/agents/review-$issue
sock=$rs/sock
mkdir -p "$rs"
if [[ -S $sock ]] && python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$sock" 2>/dev/null; then
  die "ревью $issue уже идёт"
fi
rm -f "$rs"/{verdict,review.md,status} "$sock"

git -C "$repo" fetch -q origin "pull/$pr/head"
sha=$(git -C "$repo" rev-parse FETCH_HEAD)
base=$(cat ~/.agents/"$issue"/base 2>/dev/null || git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
git -C "$repo" fetch -q origin "${base#origin/}"
git -C "$repo" worktree remove --force "$rv" 2>/dev/null || rm -rf "$rv"
git -C "$repo" worktree prune
git -C "$repo" worktree add -q --detach "$rv" "$sha"
# gitignored .env* из основной копии — чтобы тесты могли запуститься
( cd "$repo" && for f in $(git ls-files --others --ignored --exclude-standard -- '.env*' '**/.env*' 2>/dev/null); do
    [[ $f == *.bak* || ${f,,} == *prod* || ${f,,} == *preview* || ${f,,} == *staging* || $f == *.bc ]] && continue; mkdir -p "$rv/$(dirname "$f")"; cp "$f" "$rv/$f"; done ) || true
echo "$sha" > "$rs/sha"
mb=$(git -C "$rv" merge-base "$base" HEAD)

task=$(cat ~/.agents/"$issue"/task.md 2>/dev/null || gh pr view "$pr" --json title,body -q '.title + "\n\n" + .body' 2>/dev/null || echo "(task text unavailable)")
author=$(gh pr view "$pr" --json body -q .body 2>/dev/null || cat ~/.agents/"$issue"/summary.md 2>/dev/null || echo '(none)')
round=$(( $(cat "$rs/round" 2>/dev/null || echo 0) + 1 ))
echo "$round" > "$rs/round"
prev=""
if [[ -f ~/.agents/$issue/review-prev.md ]]; then
  prev="This is a re-review. Your previous review:
---
$(cat ~/.agents/"$issue"/review-prev.md)
---
The author's report on the fixes:
---
$(cat ~/.agents/"$issue"/summary.md 2>/dev/null || echo '(none)')
---
Required: for EVERY previous item, verify yourself (reproduce the original scenario) that it is fixed, and mark it in the \"Previous items\" section — fixed / not fixed / author disagreed (and whether you agree). Any unfixed required item = VERDICT: CHANGES. Also look for new problems introduced by the fixes."
fi

python3 - "$rv" "$repo" <<'PY'
import json, os, sys
p = os.path.expanduser("~/.claude.json")
d = json.load(open(p)) if os.path.exists(p) else {}
d["hasCompletedOnboarding"] = True
# доверие: рабочая копия агента + основная копия репо (для git worktree Claude проверяет и её —
# иначе repo с .claude/settings.json показывает экран «pre-approves N permissions» и агент встаёт)
for _p in sys.argv[1:]:
    d.setdefault("projects", {}).setdefault(_p, {})["hasTrustDialogAccepted"] = True
json.dump(d, open(p, "w"), indent=2)
PY

cat > "$rs/prompt.md" <<EOF
You are the reviewer of pull request #$pr (issue $issue, round $round). Another agent wrote the code; you do not know or trust it.
The working directory is exactly the PR content. Changes: \`git diff $mb..HEAD\`, commits: \`git log $mb..HEAD\`.

LANGUAGE: write the whole review ONLY in English, even if the task or the code comments are in another language.

The task the author was solving:
---
$task
---

The author's report (PR description) — these are claims to verify, not to trust:
---
$author
---

Check:
Tools: prefer the codemode MCP (user rule) — \`get_api\` for signatures, then ONE \`run_code\` with \`await codemode.<server>.<tool>(args)\` for any chain of 2+ MCP calls (browser walkthroughs, screenshots, figma/patterns lookups); direct MCP calls only for a single call.
0. If the task is about UI or links a Figma design — REQUIRED: use the figma MCP to get the design values (sizes, spacing, colors, radii, fonts, texts) and compare them with the code; use the chrome-devtools MCP: start the project's server (free port, in background), open the page at 1280x800 and 390x844, take screenshots, check console and network, walk through the task's scenarios. Re-check the author's table and measurements yourself. If an MCP is unavailable, say so — that alone is not a reason for CHANGES.
1. Does the change fully solve the task without touching anything unrelated (scope)?
2. Logic errors, edge cases, error handling.
3. Tests: is the new behavior covered? Run the project's checks (tests/types/lint — see package.json, CLAUDE.md) if they are fast. State what you ran and the result.
4. Security: secrets in code, .env edits, dangerous commands, data leaks.
5. Nothing adjacent broken (imports, public APIs, migrations).
6. Structure: if the task names design patterns or refactorings, or the change adds new modules/abstractions or restructures code — use the patterns MCP (\`search\`, then \`section(id, "How to Implement")\` for patterns or \`section(id, "How to Refactor")\` for refactorings) to check the implementation against the named pattern and to spot needless abstractions (one-implementation interfaces, unused layers). Mismatch with a pattern the task explicitly requires is a finding; a mere stylistic difference is not.

$prev

Performance (user rule, MCP patterns rules/perf-checklist — read it): check the changed code against the 31 items; a relevant missing item is a finding.
Code lenses (user rule, MCP patterns rules/code-review-lenses — read it): every changed file must pass readability, relevance (the simplest solution sized to the real business) and quality (no duplicates, dead code, junk-drawer files, magic strings, needless await-in-loop). A violation is a finding (CHANGES) with file:line, the lens, the catalog refactoring and the fix.
UI hint text (user rule): any NEW hint/helper/explanatory text in the UI (field hints, captions, tooltips, info banners, placeholder sentences) that the task does not spell out word for word is a finding — CHANGES: remove it and move it to "Proposed hints" in the summary.
Rules: do not modify files, do not commit, do not push. Stop any servers/processes you started for verification (by PID). Do not nitpick style or taste — only what really matters.

Reply with markdown for a PR comment only, no preamble. The first line must be exactly one of:
VERDICT: APPROVE
VERDICT: CHANGES
Then these sections:
### What I checked
(files, what you ran, results)
### Previous items
(re-review only: each item — fixed / not fixed, how verified)
### Findings
(for CHANGES — a numbered list of concrete required fixes with file and line; for APPROVE — "none" or minor optional suggestions marked "optional")
### Public summary
(1–2 sentences, written for a non-technical client/PM: 1–3 short plain sentences about the user-visible or business effect. NO file paths, code identifiers, function/variable/env names, line numbers, commit hashes, commands, hostnames, secrets, and no internal tooling words (agent, workspace, Coder, worktree, dispatcher, pipeline). It is posted to Linear and mirrored to the client's Slack. For CHANGES say plainly what still needs fixing, without code details.)
EOF

cat > "$rs/env" <<EOF
rs=$(printf %q "$rs"); rv=$(printf %q "$rv"); repo=$(printf %q "$repo"); pr=$pr; sha=$sha; round=$round
REVIEW_MODEL=$(printf %q "${REVIEW_MODEL:-opus}")
EOF
cat > "$rs/run.sh" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/env"
cd "$rv"
echo running > "$rs/status"
mcp=(); [[ -f /etc/agent-mcp.json ]] && mcp=(--mcp-config /etc/agent-mcp.json)
# macOS has no `timeout`; use coreutils' gtimeout there, or run without a limit.
to=(); for t in timeout gtimeout; do command -v $t >/dev/null && { to=($t 25m); break; }; done
"${to[@]}" claude -p "$(cat "$rs/prompt.md")" --model "${REVIEW_MODEL:-opus}" --no-session-persistence "${mcp[@]}" \
  --allowedTools "Read,Grep,Glob,Bash,mcp__patterns,mcp__codegraph,mcp__chrome-devtools,mcp__figma,mcp__stealth-browser,mcp__codemode" \
  --disallowedTools "Edit,Write,NotebookEdit,Bash(git push:*),Bash(git commit:*),Bash(git reset:*),Bash(git checkout:*),Bash(gh pr merge:*),Bash(gh pr close:*),Bash(rm -rf:*)" \
  > "$rs/review.raw" 2> "$rs/review.err"
rc=$?
v=$(grep -m1 -oE 'VERDICT: (APPROVE|CHANGES)' "$rs/review.raw" | cut -d' ' -f2)
[[ $rc -eq 0 && -n $v ]] || v=ERROR
{
  case $v in
    APPROVE) echo "## ✅ Agent review: approved (round $round)";;
    CHANGES) echo "## ⚠️ Agent review: changes requested (round $round)";;
    *)       echo "## ❌ Agent review failed (round $round, exit $rc)";;
  esac
  echo
  echo "Reviewed commit \`${sha:0:7}\`. The reviewer is a separate agent with a clean context; it did not modify the code."
  echo
  if [[ $v == ERROR ]]; then
    echo '```'; tail -c 1500 "$rs/review.err"; tail -c 1500 "$rs/review.raw"; echo '```'
  else
    grep -v -E '^VERDICT:' "$rs/review.raw"
  fi
} > "$rs/review.md"
( cd "$repo" && gh pr review "$pr" --comment --body-file "$rs/review.md" ) > "$rs/post.log" 2>&1 \
  || echo "POST_FAILED" >> "$rs/post.log"
git -C "$repo" worktree remove --force "$rv" 2>/dev/null; git -C "$repo" worktree prune
echo "$v" > "$rs/verdict"
echo done > "$rs/status"
EOF
chmod +x "$rs/run.sh"
dtach -n "$sock" -z bash "$rs/run.sh"
echo "Ревью $issue (PR #$pr, ${sha:0:7}, раунд $round) запущено. Подсмотреть: dtach -a $sock -z"
