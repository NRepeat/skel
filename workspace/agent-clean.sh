#!/usr/bin/env bash
# agent-clean <ЗАДАЧА> [--force]
# Убирает всё, что оставил агент: сессию, worktree, локальную ветку, служебные файлы,
# запись сессии Claude. Перед удалением кладёт маленький архив в ~/.agents-archive/.
# Без --force отказывается, если есть незакоммиченные правки или коммиты, которых нет на GitHub.
set -euo pipefail

die() { echo "agent-clean: $*" >&2; exit 1; }

issue=${1:-}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "использование: agent-clean MIO-123 [--force]"
force=${2:-}

state=~/.agents/$issue
wt=~/agents/$issue
branch=agent/$issue
sock=$state/sock
[[ -d $state || -d $wt ]] || die "агента $issue нет (agent-ls)"

repo=${AGENT_REPO_DIR:-$(cat "$state/repo" 2>/dev/null || true)}
if [[ -z $repo ]]; then
  for d in ~/*/.git; do repo=$(dirname "$d"); break; done
fi

# Проверки безопасности: не теряем несохранённую работу
if [[ -d $wt && $force != --force ]]; then
  if [[ -n $(git -C "$wt" status --porcelain 2>/dev/null) ]]; then
    die "в $wt есть незакоммиченные правки — посмотри или agent-clean $issue --force"
  fi
  git -C "$wt" fetch -q origin 2>/dev/null || true
  if git -C "$wt" show-ref -q --verify "refs/remotes/origin/$branch"; then
    ahead=$(git -C "$wt" rev-list --count "origin/$branch..HEAD")
  else
    base=$(git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
    ahead=$(git -C "$wt" rev-list --count "$base..HEAD")
  fi
  if (( ahead > 0 )); then
    die "$ahead коммит(ов) не отправлены — agent-ship $issue, или agent-clean $issue --force чтобы выбросить"
  fi
fi

# 1. Остановить сессию (dtach + Claude внутри)
pkill -f "dtach -n $sock" 2>/dev/null || true

# 2. Архив: задача, итог, лог коммитов, запись сессии Claude
arch=~/.agents-archive
mkdir -p "$arch"
tmp=$(mktemp -d)
cp "$state"/{task.md,rules.md,summary.md,status,started,finished} "$tmp"/ 2>/dev/null || true
if [[ -d $wt ]]; then
  base=$(git -C "$wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)
  git -C "$wt" log --stat "$base..HEAD" > "$tmp/commits.txt" 2>/dev/null || true
  git -C "$wt" diff "$base...HEAD" > "$tmp/diff.patch" 2>/dev/null || true
fi
proj=~/.claude/projects/$(echo "$wt" | sed 's#[/.]#-#g')
[[ -d $proj ]] && cp -r "$proj" "$tmp/claude-session" 2>/dev/null || true
cp "$HOME/.agents-review/$issue/review.md" "$tmp/" 2>/dev/null || true
tar -czf "$arch/$issue-$(date +%Y%m%d-%H%M%S).tar.gz" -C "$tmp" .
rm -rf "$tmp"

# 3. Удалить worktree, локальную ветку, служебные файлы, запись сессии
if [[ -d $wt ]]; then
  git -C "$repo" worktree remove --force "$wt" 2>/dev/null || rm -rf "$wt"
fi
git -C "$repo" worktree prune
git -C "$repo" branch -D "$branch" 2>/dev/null || true
pkill -f "dtach -n $HOME/.agents-review/$issue/sock" 2>/dev/null || true
git -C "$repo" worktree remove --force "$HOME/agents/review-$issue" 2>/dev/null || true
rm -rf "$state" "$proj" "$HOME/.agents-review/$issue"
python3 - "$wt" <<'PY'
import json, os, sys
p = os.path.expanduser("~/.claude.json")
if os.path.exists(p):
    d = json.load(open(p)); d.get("projects", {}).pop(sys.argv[1], None)
    json.dump(d, open(p, "w"), indent=2)
PY

# Архивы старше 30 дней удаляем
find "$arch" -name '*.tar.gz' -mtime +30 -delete 2>/dev/null || true

echo "Агент $issue убран. Архив: $(ls -t "$arch"/"$issue"-*.tar.gz | head -1)"
echo "Ветка на GitHub (если была) не трогается — её удаляет GitHub после мёржа PR."
