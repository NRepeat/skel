#!/usr/bin/env bash
# agent-ship <ID>: ship an agent's work: push the branch agent/<ID> and open its PR, or, when the PR is
# already open (a rework round), update its description. Fails when no PR exists afterwards.
# Run by orch.ship (after the user's yes), never by the agent itself.
set -euo pipefail
die() { echo "agent-ship: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "usage: agent-ship ABC-123"
ns=${AGENT_NS:-}
[[ -z $ns || $ns =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "invalid AGENT_NS: $ns"
[[ -n $ns && ! -d ~/.agents/$ns/$issue && -d ~/.agents/$issue ]] && ns=
sub=${ns:+$ns/}
wt=~/agents/$sub$issue
state=~/.agents/$sub$issue
branch=agent/$issue
[[ -d $wt ]] || die "no worktree $wt"
# Agents sometimes leave their reports in the worktree root instead of the state folder: not code, removed.
for f in summary.md public.md; do
  [[ $(git -C "$wt" status --porcelain -- "$f") == "?? $f" ]] && rm -f "$wt/$f"
done
[[ -z $(git -C "$wt" status --porcelain) ]] || die "$wt has uncommitted changes: the agent commits them first"

base=$(cat "$state/base" 2>/dev/null || git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
[[ $base =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || die "invalid base: $base"
n=$(git -C "$wt" rev-list --count --end-of-options "$base..HEAD")
(( n > 0 )) || die "no commits on top of $base: nothing to ship"

url=$(git -C "$wt" remote get-url origin | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')
gh auth status >/dev/null 2>&1 || die "gh is not logged in: pushed nothing. Log in (gh auth login), or open the PR by hand: $url/compare/${base#origin/}...$branch?expand=1"

git -C "$wt" push -u origin "$branch"
touch "$state/shipped" 2>/dev/null || true

body=$state/pr-body.md
{ cat "$state/summary.md" 2>/dev/null || true; echo; echo "Issue: $issue"; } > "$body"
cd "$wt"
if number=$(gh pr view "$branch" --json number,state -q 'select(.state == "OPEN") | .number' 2>/dev/null) && [[ -n $number ]]; then
  # A rework round: the description follows the new summary.
  gh pr edit "$number" --body-file "$body" >/dev/null
  echo "PR #$number updated: $(gh pr view "$number" --json url -q .url)"
else
  # Not a draft: the user already decided to ship. A reviewer only when AGENT_REVIEWER names a GitHub login.
  args=(--base "${base#origin/}" --head "$branch" --title "$(git log -1 --format=%s)" --body-file "$body")
  if [[ -n ${AGENT_REVIEWER:-} ]] && gh pr create "${args[@]}" --reviewer "$AGENT_REVIEWER"; then :
  else gh pr create "${args[@]}" || die "pushed $branch, but the PR was not created (see above): $url/compare/${base#origin/}...$branch?expand=1"
  fi
fi
gh pr view "$branch" --json number -q .number >/dev/null 2>&1 || die "no PR for $branch after shipping"
