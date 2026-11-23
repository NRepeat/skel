#!/usr/bin/env bash
# agent-gc: daily cleanup of the agents in this workspace (cron from the template).
# Removes by itself the agents whose work is already in the base branch, or whose shipped branch was
# deleted on GitHub (PR merged or closed). Lists the others older than AGENT_STALE_DAYS.
set -uo pipefail
shopt -s nullglob
stale_days=${AGENT_STALE_DAYS:-7}

repo=${AGENT_REPO_DIR:-}
if [[ -z $repo ]]; then for d in ~/*/.git; do repo=$(dirname "$d"); break; done; fi
[[ -d $repo/.git ]] || exit 0
git -C "$repo" fetch -q --prune origin 2>/dev/null || true
base=$(git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)

# Both layouts: ~/.agents/<ns>/<ID>/ and, from before it, ~/.agents/<ID>/ (an agent folder has a base file).
agents=()
for d in ~/.agents/*/; do
  if [[ -f $d/base || -f $d/status ]]; then agents+=("|${d%/}")
  else for a in "$d"*/; do agents+=("$(basename "$d")|${a%/}"); done; fi
done

for entry in "${agents[@]+"${agents[@]}"}"; do
  ns=${entry%%|*}; state=${entry#*|}
  issue=$(basename "$state")
  wt=~/agents/${ns:+$ns/}$issue
  done_reason=""
  # A Claude session never ends by itself (it waits for input), so "alive" is no reason to keep it:
  # remove only on facts: the work is in the base, or the PR is closed. Uncommitted work is never touched.
  r=$(cat "$state/repo" 2>/dev/null || echo "$repo"); b=$(cat "$state/base" 2>/dev/null || echo "$base")
  [[ $r != "$repo" ]] && git -C "$r" fetch -q --prune origin 2>/dev/null
  start_sha=$(cat "$state/base_sha" 2>/dev/null || true)
  if [[ -d $wt && -n $start_sha ]] && [[ -z $(git -C "$wt" status --porcelain 2>/dev/null) ]] \
     && [[ $(git -C "$wt" rev-parse HEAD) != "$start_sha" ]] \
     && git -C "$wt" merge-base --is-ancestor HEAD "$b" 2>/dev/null; then
    done_reason="its commits are already in $b"
  fi
  if [[ -z $done_reason && -f $state/shipped ]] && [[ -z $(git -C "$wt" status --porcelain 2>/dev/null) ]] \
     && ! git -C "$r" show-ref -q --verify "refs/remotes/origin/agent/$issue"; then
    done_reason="its branch was deleted on GitHub (PR merged or closed)"
  fi
  if [[ -n $done_reason ]]; then
    echo "agent-gc: $issue: $done_reason, removing it"
    AGENT_NS=$ns agent-clean "$issue" --force
  elif [[ -n $(find "$state" -maxdepth 1 -name started -mtime +"$stale_days" 2>/dev/null) ]]; then
    echo "agent-gc: $issue has been around for more than $stale_days days: check it (agent-attach $issue / agent-clean $issue)"
  fi
done

# Docker inside the workspace (DinD): dangling images and build cache older than 7 days.
# Containers, volumes and images the dev stacks use are left alone.
if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
fi
