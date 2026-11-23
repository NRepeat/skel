#!/usr/bin/env bash
# agent-feedback <ЗАДАЧА> — передать замечания ревьюера в живую сессию агента-кодера.
# Агент правит, коммитит локально и заново пишет summary.md; отправка — снова agent-ship человеком.
set -euo pipefail
issue=${1:?использование: agent-feedback MIO-123}
state=~/.agents/$issue
sock=$state/sock
review=~/.agents-review/$issue/review.md
[[ -f $review ]] || { echo "нет ревью $review" >&2; exit 1; }
python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$sock" 2>/dev/null \
  || { echo "сессия агента $issue не жива" >&2; exit 2; }
cp "$review" "$state/review-prev.md"
rm -f "$state/summary.md"
msg="The PR reviewer requested changes. Review: $review. For EVERY required item: 1) reproduce the problem (a failing command or test); 2) fix it; 3) add a test that failed before and passes now; 4) run all project checks (tests/types/lint). Optional items are your call, but respond to each. Commit locally (do not push). Then rewrite $state/summary.md in English: for each item — the problem, the fix, how you verified it (command and result). Also rewrite $state/public.md (written for a non-technical client/PM: 1–3 short plain sentences about the user-visible or business effect. NO file paths, code identifiers, function/variable/env names, line numbers, commit hashes, commands, hostnames, secrets, and no internal tooling words (agent, workspace, Coder, worktree, dispatcher, pipeline). It is posted to Linear and mirrored to the client's Slack.) If you disagree with an item, explain why with evidence."
# 2-й аргумент — модель для этого круга (диспетчер передаёт opus на 2-м круге): /model в живой сессии
if [[ -n ${2:-} ]]; then
  printf '/model %s' "$2" | dtach -p "$sock"; sleep 1; printf '\r' | dtach -p "$sock"; sleep 3
  echo "$2" > "$state/model"
fi
# Текст одной строкой + Enter в TUI Claude. TUI may still be busy (e.g. right after /model) and drop the text,
# so confirm it landed in the session transcript and resend if not.
tr=$(ls -t ~/.claude/projects/*-agents-"$issue"/*.jsonl 2>/dev/null | head -1)
seen() { [[ -n $tr ]] && grep -c 'The PR reviewer requested changes' "$tr" 2>/dev/null || echo 0; }
before=$(seen)
for try in 1 2 3; do
  printf '%s' "$msg" | dtach -p "$sock"
  sleep 1
  printf '\r' | dtach -p "$sock"
  [[ -z $tr ]] && break  # no transcript to check
  for _ in 1 2 3 4 5 6; do sleep 5; (( $(seen) > before )) && break 2; done
  echo "agent-feedback: message not seen in the session (try $try), resending" >&2
done
echo "Замечания переданы агенту $issue"
