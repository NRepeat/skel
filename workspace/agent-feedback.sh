#!/usr/bin/env bash
# agent-feedback <ID> [model]: hand the PR reviewer's notes to the coding agent's live session, by hand.
# (skel.feedback does the same through rework(), with the verification rule.) The agent fixes, commits
# locally and rewrites summary.md; shipping is agent-ship again.
set -euo pipefail
issue=${1:?usage: agent-feedback ABC-123 [model]}
[[ $issue =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "invalid id: $issue" >&2; exit 1; }
ns=${AGENT_NS:-}
[[ -n $ns && ! -d ~/.agents/$ns/$issue && -d ~/.agents/$issue ]] && ns=
sub=${ns:+$ns/}
state=~/.agents/$sub$issue
sock=$state/sock
review=~/.agents-review/$sub$issue/review.md
[[ -f $review ]] || { echo "no review at $review" >&2; exit 1; }
python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])' "$sock" 2>/dev/null \
  || { echo "the session of agent $issue is not alive" >&2; exit 2; }
cp "$review" "$state/review-prev.md"
rm -f "$state/summary.md"
msg="<situation>The PR reviewer requested changes. Review: $review.</situation> <the_work>For EVERY required item: 1) reproduce the problem (a failing command or test); 2) fix it; 3) add a test that failed before and passes now; 4) run all project checks (tests/types/lint). Optional items are your call, but respond to each. If you disagree with an item, explain why with evidence.</the_work> <finishing>Commit locally (do not push). Then rewrite $state/summary.md in English: for each item, the problem, the fix, how you verified it (command and result). Also rewrite $state/public.md (1-3 plain sentences for a non-technical reader about the user-visible effect; no file paths, code identifiers, commands or hostnames).</finishing>"
# The 2nd argument: the model for this round (/model in the live session)
if [[ -n ${2:-} ]]; then
  [[ $2 =~ ^[A-Za-z0-9][A-Za-z0-9._:-]*$ ]] || { echo "invalid model: $2" >&2; exit 1; }
  printf '/model %s' "$2" | dtach -p "$sock"; sleep 1; printf '\r' | dtach -p "$sock"; sleep 3
  echo "$2" > "$state/model"
fi
# One line plus Enter into the Claude TUI. The TUI may still be busy (e.g. right after /model) and drop the
# text, so confirm it landed in a session transcript and resend if not.
projects=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects
seen() { find "$projects" -name '*.jsonl' -mmin -10 -exec grep -l 'The PR reviewer requested changes' {} + 2>/dev/null | wc -l | tr -d ' '; }
before=$(seen)
for try in 1 2 3; do
  printf '%s' "$msg" | dtach -p "$sock"
  sleep 1
  printf '\r' | dtach -p "$sock"
  for _ in 1 2 3 4 5 6; do sleep 5; (( $(seen) > before )) && break 2; done
  echo "agent-feedback: message not seen in the session (try $try), resending" >&2
done
echo "Notes handed to agent $issue"
