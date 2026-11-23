#!/usr/bin/env bash
# agent-status <state> [kind]: the agent's status for Herdr (OSC 7501), called from Claude hooks.
# state: working | idle | blocked | done | error;  kind (for blocked): permission | question | auth
# Writes to the agent's terminal (/dev/tty -> dtach -> ssh -> Herdr) and keeps the last status, so
# agent-attach can show it at once on attach.
state=${1:-idle}; kind=${2:-}
[[ -t 0 ]] || cat >/dev/null 2>&1   # hooks pass JSON on stdin: not needed
dir=${AGENT_STATE_DIR:-}
# "idle" after the agent wrote its summary means "done"
if [[ $state == idle && -n $dir && -s $dir/summary.md ]]; then state=done; fi
rec="state=$state"; [[ -n $kind ]] && rec+=":kind=$kind"
seq=$(printf '\033]7501;%s\007' "$rec")
# Claude hooks run without a controlling terminal: find the pty of an ancestor (Claude itself, under dtach)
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
