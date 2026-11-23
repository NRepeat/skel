#!/usr/bin/env bash
# agent-status <state> [kind] — статус агента для Herdr (OSC 7501), вызывается хуками Claude.
# state: working | idle | blocked | done | error;  kind (для blocked): permission | question | auth
# Пишет в терминал агента (/dev/tty → dtach → ssh → Herdr) и запоминает последний статус,
# чтобы agent-attach отдал его сразу при подключении.
state=${1:-idle}; kind=${2:-}
[[ -t 0 ]] || cat >/dev/null 2>&1   # хуки передают JSON в stdin — не нужен
dir=${AGENT_STATE_DIR:-}
# «idle» после того, как агент записал итог, — это «done»
if [[ $state == idle && -n $dir && -s $dir/summary.md ]]; then state=done; fi
rec="state=$state"; [[ -n $kind ]] && rec+=":kind=$kind"
seq=$(printf '\033]7501;%s\007' "$rec")
# Хуки Claude запускаются без управляющего терминала — ищем pty у предков (сам Claude под dtach)
tty=""
p=$PPID
for _ in 1 2 3 4 5 6; do
  [[ -z $p || $p -le 1 ]] && break
  t=$(readlink "/proc/$p/fd/1" 2>/dev/null)
  if [[ $t == /dev/pts/* ]]; then tty=$t; break; fi
  p=$(awk '{print $4}' "/proc/$p/stat" 2>/dev/null)
done
if [[ -n $tty ]]; then printf '%s' "$seq" > "$tty" 2>/dev/null
else { printf '%s' "$seq" > /dev/tty; } 2>/dev/null; fi
[[ -n $dir && -d $dir ]] && printf '%s' "$seq" > "$dir/osc" 2>/dev/null
exit 0
