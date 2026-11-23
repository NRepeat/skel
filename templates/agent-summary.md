# <ID>: summary.md (what every coding agent writes in ~/.agents/<ID>/summary.md)

## What changed
- <file>: <one line>

## Decisions to check
- <a choice the user may want to know about>

## Verification
- `<exact command>`: <result: N passed, 0 failed, exit 0>
- tsc over spec/*.check.ts: `<command>`: <result>
- tester's files: `<command>`: N of N passed; `git diff --name-only --diff-filter=MDR agent/<ID>-tests -- <files>`: (empty)
- mutation: <killed/total, or "no mutation tool in the repo">
- erosion: <X%> (CC>10: <function names, or none>)
- Chrome (UI only): <URL> at desktop and 375px: <what was seen; console clean>; screenshots in ~/.agents/<ID>/verify/
- Not verified: <what and why, or nothing>
