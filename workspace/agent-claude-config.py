#!/usr/bin/env python3
"""agent-claude-config: the only writer of the user's ~/.claude.json in skel's agent scripts.

  agent-claude-config trust <dir>...   make Claude Code trust these folders, only those not trusted yet
                                       (a folder counts as trusted when it or a parent is)
  agent-claude-config onboard          mark onboarding done (Coder workspaces: a fresh home has none)
  agent-claude-config forget <dir>     drop a folder's entry (agent-clean, Coder workspaces)
  agent-claude-config revert           take back every trust entry recorded below (skel uninstall)

Claude Code shows its trust dialog even with --dangerously-skip-permissions, and the dialog stops an
unattended agent, so trust is the one thing that cannot go per run in --settings. The file is the user's
and Claude Code rewrites it all the time, so every change here is taken under Claude Code's own lock
(~/.claude.json.lock, a proper-lockfile directory), written to a unique temp file and renamed into
place, and each added entry is recorded in ~/.agents/claude-json-changes.json for `revert`.
"""
import json, os, sys, tempfile, time

conf_dir = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~")
path = os.path.join(conf_dir, ".claude.json")
lock = path + ".lock"
record = os.path.expanduser("~/.agents/claude-json-changes.json")


def locked(fn):
    for _ in range(200):
        try:
            os.mkdir(lock)
            break
        except FileExistsError:
            try:
                if time.time() - os.stat(lock).st_mtime > 10:  # proper-lockfile's stale limit
                    os.rmdir(lock)
                    continue
            except FileNotFoundError:
                continue
            time.sleep(0.05)
    else:
        sys.exit(f"agent-claude-config: {lock} is held; try again")
    try:
        return fn()
    finally:
        try:
            os.rmdir(lock)
        except FileNotFoundError:
            pass


def load():
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def save(d):
    fd, tmp = tempfile.mkstemp(prefix=".claude.json.", suffix=".tmp", dir=os.path.dirname(path))
    with os.fdopen(fd, "w") as f:
        json.dump(d, f, indent=2)
    if os.path.exists(path):
        os.chmod(tmp, os.stat(path).st_mode & 0o777)
    os.replace(tmp, path)


def trusted(d, p):
    projects = d.get("projects", {})
    while True:
        if projects.get(p, {}).get("hasTrustDialogAccepted"):
            return True
        up = os.path.dirname(p)
        if up == p:
            return False
        p = up


def remember(added):
    os.makedirs(os.path.dirname(record), exist_ok=True)
    try:
        with open(record) as f:
            old = json.load(f)
    except (FileNotFoundError, ValueError):
        old = []
    with open(record + ".tmp", "w") as f:
        json.dump(sorted(set(old) | set(added)), f, indent=2)
    os.replace(record + ".tmp", record)


def trust(dirs):
    dirs = [os.path.realpath(os.path.expanduser(p)) for p in dirs]
    if all(trusted(load(), p) for p in dirs):
        return  # nothing to write: the common case after the first agent

    def change():
        d = load()
        added = [p for p in dirs if not trusted(d, p)]
        for p in added:
            d.setdefault("projects", {}).setdefault(p, {})["hasTrustDialogAccepted"] = True
        if added:
            save(d)
            remember(added)

    locked(change)


def onboard():
    if load().get("hasCompletedOnboarding"):
        return

    def change():
        d = load()
        d["hasCompletedOnboarding"] = True
        save(d)

    locked(change)


def forget(p):
    p = os.path.realpath(os.path.expanduser(p))
    if p not in load().get("projects", {}):
        return

    def change():
        d = load()
        d.get("projects", {}).pop(p, None)
        save(d)

    locked(change)


def revert():
    try:
        with open(record) as f:
            added = json.load(f)
    except (FileNotFoundError, ValueError):
        return

    def change():
        d = load()
        for p in added:
            entry = d.get("projects", {}).get(p)
            if entry is not None:
                entry.pop("hasTrustDialogAccepted", None)
        save(d)

    locked(change)
    os.remove(record)
    print(f"agent-claude-config: took back the trust of {len(added)} folder(s) in {path}")


if __name__ == "__main__":
    cmd, args = (sys.argv[1] if len(sys.argv) > 1 else ""), sys.argv[2:]
    if cmd == "trust" and args:
        trust(args)
    elif cmd == "onboard":
        onboard()
    elif cmd == "forget" and len(args) == 1:
        forget(args[0])
    elif cmd == "revert":
        revert()
    else:
        sys.exit("usage: agent-claude-config trust <dir>... | onboard | forget <dir> | revert")
