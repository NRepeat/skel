#!/usr/bin/env bash
# agent-gc — ежедневная уборка агентов в окружении (запускается по cron из шаблона).
# Убирает сам: агентов, чья работа уже в main, или чью отправленную ветку удалили на GitHub
# (PR смёржен/закрыт). Остальных старше AGENT_STALE_DAYS только перечисляет.
set -uo pipefail
shopt -s nullglob
stale_days=${AGENT_STALE_DAYS:-7}

repo=${AGENT_REPO_DIR:-}
if [[ -z $repo ]]; then for d in ~/*/.git; do repo=$(dirname "$d"); break; done; fi
[[ -d $repo/.git ]] || exit 0
git -C "$repo" fetch -q --prune origin 2>/dev/null || true
base=$(git -C "$repo" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)

for state in ~/.agents/*/; do
  issue=$(basename "$state")
  wt=~/agents/$issue
  done_reason=""
  # Сессия Claude сама не завершается (ждёт ввода), поэтому «жива» — не повод не убирать:
  # убираем только по факту — работа в main или PR закрыт. Незакоммиченное не трогаем.
  r=$(cat "$state/repo" 2>/dev/null || echo "$repo"); b=$(cat "$state/base" 2>/dev/null || echo "$base")
  [[ $r != "$repo" ]] && git -C "$r" fetch -q --prune origin 2>/dev/null
  start_sha=$(cat "$state/base_sha" 2>/dev/null || true)
  if [[ -d $wt && -n $start_sha ]] && [[ -z $(git -C "$wt" status --porcelain 2>/dev/null) ]] \
     && [[ $(git -C "$wt" rev-parse HEAD) != "$start_sha" ]] \
     && git -C "$wt" merge-base --is-ancestor HEAD "$b" 2>/dev/null; then
    done_reason="коммиты уже в $b"
  fi
  if [[ -z $done_reason && -f $state/shipped ]] && [[ -z $(git -C "$wt" status --porcelain 2>/dev/null) ]] \
     && ! git -C "$r" show-ref -q --verify "refs/remotes/origin/agent/$issue"; then
    done_reason="ветка удалена на GitHub (PR смёржен/закрыт)"
  fi
  if [[ -n $done_reason ]]; then
    echo "agent-gc: $issue — $done_reason, убираю"
    agent-clean "$issue" --force
  elif [[ -n $(find "$state" -maxdepth 1 -name started -mtime +"$stale_days" 2>/dev/null) ]]; then
    echo "agent-gc: $issue висит дольше $stale_days дн. — проверь: agent-attach $issue / agent-clean $issue"
  fi
done

# Docker внутри окружения (DinD): висячие образы и кэш сборки старше 7 дней.
# Контейнеры, тома и используемые образы dev-стеков не трогаем.
if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
fi
