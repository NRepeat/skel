#!/usr/bin/env bash
# agent-ship <ЗАДАЧА> — отправить работу агента: push ветки agent/<ЗАДАЧА> + PR.
# Запускает человек (или диспетчер после ревью), не сам агент.
set -euo pipefail
die() { echo "agent-ship: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "использование: agent-ship MIO-123"
wt=~/agents/$issue
state=~/.agents/$issue
branch=agent/$issue
[[ -d $wt ]] || die "нет worktree $wt"
# агент иногда кладёт свои отчёты в корень копии вместо $HOME/.agents/<ID> — это не код, убираем
for f in summary.md public.md; do
  [[ $(git -C "$wt" status --porcelain -- "$f") == "?? $f" ]] && rm -f "$wt/$f"
done
[[ -z $(git -C "$wt" status --porcelain) ]] || die "в $wt незакоммиченные правки — пусть агент закоммитит или сделай сам"

base=$(cat "$state/base" 2>/dev/null || git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
n=$(git -C "$wt" rev-list --count "$base..HEAD")
(( n > 0 )) || die "нет коммитов относительно $base — отправлять нечего"

git -C "$wt" push -u origin "$branch"
touch "$state/shipped" 2>/dev/null || true

url=$(git -C "$wt" remote get-url origin | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')
if gh auth status >/dev/null 2>&1; then
  body=$( { cat "$state/summary.md" 2>/dev/null || true; echo; echo "Issue: $issue"; } )
  # Не draft: человек уже решил отправить. Ревьюер — только если задан AGENT_REVIEWER
  # (логин GitHub); если назначить нельзя — PR всё равно создаётся, без ревьюера.
  reviewer=${AGENT_REVIEWER:-}
  args=(--base "${base#origin/}" --head "$branch" --title "$(git -C "$wt" log -1 --format=%s)" --body "$body")
  ( cd "$wt" && { [[ -n $reviewer ]] && gh pr create "${args[@]}" --reviewer "$reviewer" 2>/dev/null \
                  || gh pr create "${args[@]}"; } ) || true
else
  echo "gh не залогинен — PR открой здесь: $url/compare/${base#origin/}...$branch?expand=1"
fi
