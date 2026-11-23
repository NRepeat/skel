#!/usr/bin/env bash
# agent-clean <ID> [--force]
# Removes everything an agent left: its session, worktree, local branch, state files and Claude session
# record. Before that it puts a small archive in ~/.agents-archive/. Without --force it refuses while there
# are uncommitted changes or commits that are not on GitHub (skel allows --force only after approval 'drop').
set -euo pipefail

die() { echo "agent-clean: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "usage: agent-clean ABC-123 [--force]"
force=${2:-}
ns=${AGENT_NS:-}
[[ -z $ns || $ns =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "invalid AGENT_NS: $ns"
[[ -n $ns && ! -d ~/.agents/$ns/$issue && -d ~/.agents/$issue ]] && ns=
sub=${ns:+$ns/}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

state=~/.agents/$sub$issue
wt=~/agents/$sub$issue
branch=agent/$issue
sock=$state/sock
rs=~/.agents-review/$sub$issue
rv=~/agents/${sub}review-$issue
[[ -d $state || -d $wt ]] || die "no agent $issue (agent-ls)"

repo=${AGENT_REPO_DIR:-$(cat "$state/repo" 2>/dev/null || true)}
if [[ -z $repo ]]; then
  for d in ~/*/.git; do repo=$(dirname "$d"); break; done
fi

# Safety: never lose unsaved work
if [[ -d $wt && $force != --force ]]; then
  if [[ -n $(git -C "$wt" status --porcelain 2>/dev/null) ]]; then
    die "$wt has uncommitted changes: look at them, or agent-clean $issue --force"
  fi
  git -C "$wt" fetch -q origin 2>/dev/null || true
  if git -C "$wt" show-ref -q --verify "refs/remotes/origin/$branch"; then
    ahead=$(git -C "$wt" rev-list --count "origin/$branch..HEAD")
  else
    base=$(git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
    ahead=$(git -C "$wt" rev-list --count "$base..HEAD")
  fi
  if (( ahead > 0 )); then
    die "$ahead commit(s) not pushed: agent-ship $issue, or agent-clean $issue --force to throw them away"
  fi
fi

# 1. Stop the session (dtach and the agent inside it)
pkill -f "dtach -n $sock" 2>/dev/null || true

# 2. Archive: the task, the summary, the commit log, the Claude session record
arch=~/.agents-archive
mkdir -p "$arch"
tmp=$(mktemp -d)
cp "$state"/{task.md,rules.md,summary.md,status,started,finished} "$tmp"/ 2>/dev/null || true
if [[ -d $wt ]]; then
  base=$(git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
  git -C "$wt" log --stat "$base..HEAD" > "$tmp/commits.txt" 2>/dev/null || true
  git -C "$wt" diff "$base...HEAD" > "$tmp/diff.patch" 2>/dev/null || true
fi
proj=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/$(echo "$wt" | sed 's#[/.]#-#g')
[[ -d $proj ]] && cp -r "$proj" "$tmp/claude-session" 2>/dev/null || true
cp "$rs/review.md" "$tmp/" 2>/dev/null || true
tar -czf "$arch/$issue-$(date +%Y%m%d-%H%M%S).tar.gz" -C "$tmp" .
rm -rf "$tmp"

# 3. Remove the worktree, the local branch, the state files and the session record
if [[ -d $wt ]]; then
  git -C "$repo" worktree remove --force "$wt" 2>/dev/null || rm -rf "$wt"
fi
git -C "$repo" worktree prune
git -C "$repo" branch -D "$branch" 2>/dev/null || true
pkill -f "dtach -n $rs/sock" 2>/dev/null || true
git -C "$repo" worktree remove --force "$rv" 2>/dev/null || true
rm -rf "$state" "$proj" "$rs"
# The project entry Claude Code made for the worktree: dropped on a Coder workspace (disposable); on this
# machine the user's ~/.claude.json is left as Claude Code keeps it.
if [[ ${SKEL_BACKEND:-} != local ]]; then
  config=$here/agent-claude-config
  [[ -x $config ]] || config="python3 $here/agent-claude-config.py"
  $config forget "$wt" || true
fi

# Archives older than 30 days go
find "$arch" -name '*.tar.gz' -mtime +30 -delete 2>/dev/null || true

echo "Agent $issue removed. Archive: $(ls -t "$arch"/"$issue"-*.tar.gz | head -1)"
echo "Its branch on GitHub (if any) stays; GitHub deletes it after the PR is merged."
