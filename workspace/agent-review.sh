#!/usr/bin/env bash
# agent-review <ID> <PR number>: a PR review by a separate agent (clean context, read only).
# Takes exactly what is in the PR (pull/N/head) into its own worktree ~/agents/<ns>/review-<ID>, runs Claude
# with Read/Grep/Glob only (no Bash, no MCP servers, no edits: the diff is in its prompt), and posts the
# review as a PR comment from this script (gh pr review --comment), not from the model.
# Runs in the background (dtach); result: ~/.agents-review/<ns>/<ID>/{review.md,verdict,sha,status}.
# verdict: APPROVE | CHANGES | ERROR. It merges and pushes nothing.
set -euo pipefail
die() { echo "agent-review: $*" >&2; exit 1; }

issue=${1:-}; pr=${2:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ && $pr =~ ^[0-9]+$ ]] || die "usage: agent-review ABC-123 42"
ns=${AGENT_NS:-}
[[ -z $ns || $ns =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "invalid AGENT_NS: $ns"
[[ -n $ns && ! -d ~/.agents/$ns/$issue && -d ~/.agents/$issue ]] && ns=
sub=${ns:+$ns/}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
state=~/.agents/$sub$issue

repo=${AGENT_REPO_DIR:-$(cat "$state/repo" 2>/dev/null || true)}
if [[ -z $repo ]]; then for d in ~/*/.git; do repo=$(dirname "$d"); break; done; fi
[[ -n $repo ]] || die "no repository found"

rs=~/.agents-review/$sub$issue
rv=~/agents/${sub}review-$issue
sock=$rs/sock
mkdir -p "$rs" "$(dirname "$rv")"
if [[ -S $sock ]] && python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$sock" 2>/dev/null; then
  die "the review of $issue is already running"
fi
rm -f "$rs"/{verdict,review.md,status} "$sock"

git -C "$repo" fetch -q origin "pull/$pr/head"
sha=$(git -C "$repo" rev-parse FETCH_HEAD)
base=$(cat "$state/base" 2>/dev/null || git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
[[ $base =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || die "invalid base: $base"
git -C "$repo" fetch -q origin "${base#origin/}"
git -C "$repo" worktree remove --force "$rv" 2>/dev/null || rm -rf "$rv"
git -C "$repo" worktree prune
git -C "$repo" worktree add -q --detach "$rv" "$sha"
echo "$sha" > "$rs/sha"
mb=$(git -C "$rv" merge-base --end-of-options "$base" HEAD)
# The change itself, in the prompt: the reviewer reads code, it runs nothing.
diff=$(git -C "$rv" diff --end-of-options "$mb..HEAD" | head -c 120000)
log=$(git -C "$rv" log --oneline --end-of-options "$mb..HEAD" | head -200)

task=$(cat "$state/task.md" 2>/dev/null || gh pr view "$pr" --json title,body -q '.title + "\n\n" + .body' 2>/dev/null || echo "(task text unavailable)")
author=$(gh pr view "$pr" --json body -q .body 2>/dev/null || cat "$state/summary.md" 2>/dev/null || echo '(none)')
round=$(( $(cat "$rs/round" 2>/dev/null || echo 0) + 1 ))
echo "$round" > "$rs/round"
prev=""
if [[ -f $state/review-prev.md ]]; then
  prev="This is a re-review. Your previous review:
---
$(cat "$state/review-prev.md")
---
The author's report on the fixes:
---
$(cat "$state/summary.md" 2>/dev/null || echo '(none)')
---
Required: for EVERY previous item, check in the code that it is fixed, and mark it in the \"Previous items\" section: fixed / not fixed / author disagreed (and whether you agree). Any unfixed required item = VERDICT: CHANGES. Also look for new problems introduced by the fixes."
fi

config=$here/agent-claude-config
[[ -x $config ]] || config="python3 $here/agent-claude-config.py"
$config trust "$(dirname "$rv")" "$repo"
[[ ${SKEL_BACKEND:-} == local ]] || $config onboard

cat > "$rs/prompt.md" <<EOF
You are the reviewer of pull request #$pr (task $issue, round $round). Another agent wrote the code; you do not know or trust it.
The working directory is exactly the PR content; read any file you need. You have Read, Grep and Glob only:
you cannot run commands, so judge from the code and the author's evidence, and say what you could not check.

LANGUAGE: write the whole review ONLY in English, even if the task or the code comments are in another language.

The task the author was solving:
---
$task
---

The author's report (PR description): claims to verify, not to trust:
---
$author
---

The commits ($mb..HEAD):
$log

The change (git diff $mb..HEAD, cut at 120 KB):
\`\`\`diff
$diff
\`\`\`

Check:
1. Does the change fully solve the task without touching anything unrelated (scope)?
2. Logic errors, edge cases, error handling.
3. Tests: is the new behaviour covered? Do the author's test commands and results in the report fit the change?
4. Security: secrets in code, .env edits, dangerous commands, data leaks.
5. Nothing adjacent broken (imports, public APIs, migrations).
6. Structure: needless abstractions (one-implementation interfaces, unused layers), or a mismatch with a pattern the task names.

$prev

Do not nitpick style or taste: only what really matters.

Reply with markdown for a PR comment only, no preamble. The first line must be exactly one of:
VERDICT: APPROVE
VERDICT: CHANGES
Then these sections:
### What I checked
(files, what you read, what you could not check)
### Previous items
(re-review only: each item: fixed / not fixed, how verified)
### Findings
(for CHANGES: a numbered list of concrete required fixes with file and line; for APPROVE: "none" or minor optional suggestions marked "optional")
### Public summary
(1-2 plain sentences for a non-technical reader about the user-visible effect; no file paths, code identifiers, commands or hostnames. For CHANGES say plainly what still needs fixing.)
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
# macOS has no `timeout`; use coreutils' gtimeout there, or run without a limit.
to=(); for t in timeout gtimeout; do command -v $t >/dev/null && { to=($t 25m); break; }; done
# Local backend: the reviewer sees only a base environment (no tokens); it has no Bash to use them anyway.
envx=()
if [[ ${SKEL_BACKEND:-} == local ]]; then
  envx=(env -i)
  for v in PATH HOME USER LOGNAME LANG LC_ALL TERM SHELL TMPDIR CLAUDE_CONFIG_DIR; do [[ -n ${!v:-} ]] && envx+=("$v=${!v}"); done
fi
"${envx[@]}" "${to[@]}" claude -p "$(cat "$rs/prompt.md")" --model "${REVIEW_MODEL:-opus}" --no-session-persistence \
  --strict-mcp-config --tools "Read,Grep,Glob" --allowedTools "Read,Grep,Glob" \
  --disallowedTools "Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch" \
  > "$rs/review.raw" 2> "$rs/review.err"
rc=$?
v=$(grep -m1 -oE 'VERDICT: (APPROVE|CHANGES)' "$rs/review.raw" | cut -d' ' -f2)
[[ $rc -eq 0 && -n $v ]] || v=ERROR
{
  case $v in
    APPROVE) echo "## Agent review: approved (round $round)";;
    CHANGES) echo "## Agent review: changes requested (round $round)";;
    *)       echo "## Agent review failed (round $round)";;
  esac
  echo
  echo "Reviewed commit \`${sha:0:7}\`. The reviewer is a separate agent with a clean context; it did not modify the code."
  echo
  # A failed run posts a fixed text: its output (errors, partial text) stays in the workspace, never in the PR.
  if [[ $v == ERROR ]]; then
    echo "The automated review could not finish (exit $rc). Its logs are in the reviewer's state folder; the review will be run again."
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
echo "Review of $issue (PR #$pr, ${sha:0:7}, round $round) started. Watch: dtach -a $sock -z"
