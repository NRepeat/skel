"""Task memory: finished tasks as vectors in sqlite-vec, so the context step finds similar past work.

Lives in one Coder workspace (`orchestrator` by default; ~/.local/share/orch-memory/). Embeddings run
locally (fastembed, multilingual MiniLM, 384 dims): task texts never leave the machine.
orch.remember / orch.similar call it over `coder ssh`; record outcomes with `memory.py outcome`.

    memory.py remember   stdin {id, project, workspace, title, description, prompt, skeleton, summary, review, gates, outcome}
                         (or a list of them: backfill)
    memory.py similar    stdin {text, project?, k?}  -> past tasks, nearest first
    memory.py outcome    stdin {id, outcome}         (merged | closed | ...)
"""
import json
import os
import sqlite3
import sys
import time

import sqlite_vec
from fastembed import TextEmbedding

HOME = os.path.expanduser("~/.local/share/orch-memory")
MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
FIELDS = ("project", "workspace", "title", "description", "prompt", "skeleton", "summary", "review", "gates", "outcome")
CUT = 1500  # chars per field returned by similar(): enough to reuse a decision, small enough for a prompt


def db():
    con = sqlite3.connect(os.path.join(HOME, "tasks.db"))
    con.enable_load_extension(True)
    sqlite_vec.load(con)
    con.enable_load_extension(False)
    con.execute("create table if not exists tasks(id text primary key, " + ", ".join(f"{f} text" for f in FIELDS) + ", updated real)")
    con.execute("create virtual table if not exists vec using vec0(embedding float[384])")
    # Keyword half of the search (BM25): exact words a small embedding model blurs (sitemap, invoice, 429).
    if not con.execute("select 1 from sqlite_master where name='fts'").fetchone():
        con.execute("create virtual table fts using fts5(id unindexed, body, tokenize='unicode61 remove_diacritics 2')")
        for row in con.execute(f"select id, {', '.join(FIELDS)} from tasks").fetchall():
            con.execute("insert into fts(id, body) values(?, ?)", (row[0], fts_text(dict(zip(["id", *FIELDS], row)))))
        con.commit()
    return con


def fts_text(t):
    return "\n".join(filter(None, [t.get(f) for f in ("title", "description", "prompt", "skeleton", "summary")]))


_model = None


def embed(text):
    global _model
    _model = _model or TextEmbedding(MODEL, cache_dir=os.path.join(HOME, "models"))
    return sqlite_vec.serialize_float32(list(next(iter(_model.embed([text])))))


def key_text(t):
    # What a future issue will look like: the problem, not the solution. The prompt adds the code words.
    return "\n".join(filter(None, [t.get("title"), t.get("description"), (t.get("prompt") or "")[:CUT]]))


def remember(t):
    if not t.get("id"):
        raise SystemExit("remember needs id")
    con = db()
    old = con.execute("select rowid, * from tasks where id=?", (t["id"],)).fetchone()
    if not old and not t.get("title"):
        raise SystemExit("remember needs a title for a new task")
    if old:  # upsert: later calls (after review, after merge) fill in fields, keep the rest
        cols = ["rowid", "id", *FIELDS, "updated"]
        t = {**{k: v for k, v in zip(cols, old) if v is not None}, **{k: v for k, v in t.items() if v}}
        con.execute("delete from vec where rowid=?", (old[0],))
        con.execute("delete from tasks where id=?", (t["id"],))
        con.execute("delete from fts where id=?", (t["id"],))
    vals = [t["id"], *[t.get(f) if isinstance(t.get(f), (str, type(None))) else json.dumps(t.get(f), ensure_ascii=False) for f in FIELDS], time.time()]
    cur = con.execute(f"insert into tasks(id, {', '.join(FIELDS)}, updated) values({', '.join('?' * len(vals))})", vals)
    con.execute("insert into vec(rowid, embedding) values(?, ?)", (cur.lastrowid, embed(key_text(t))))
    con.execute("insert into fts(id, body) values(?, ?)", (t["id"], fts_text(t)))
    con.commit()
    return {"remembered": t["id"]}


def similar(q):
    text = (q.get("text") or "").strip()
    if not text:
        raise SystemExit("similar needs text")
    k = max(1, min(int(q.get("k", 5)), 20))
    project = q.get("project")
    con = db()
    in_project = "" if not project else " and t.project = ?"
    args = [] if not project else [project]
    # vec0 knn has no join filter: over-fetch (the whole memory is small), filter by project after.
    vec = con.execute("select t.id, v.distance from (select rowid, distance from vec where embedding match ? and k = 200) v "
                      f"join tasks t on t.rowid = v.rowid where 1{in_project} order by v.distance", [embed(text), *args]).fetchall()
    words = [w for w in "".join(c if c.isalnum() else " " for c in text).split() if len(w) > 2]
    kw = con.execute(f"select f.id from fts f join tasks t on t.id = f.id where fts match ?{in_project} order by f.rank limit 200",
                     [" OR ".join(f'"{w}"' for w in words), *args]).fetchall() if words else []
    # Reciprocal rank fusion: a task ranked well by either half comes up; ranked well by both comes first.
    score, distance = {}, dict(vec)
    for ranking in ([i for i, _ in vec], [i for (i,) in kw]):
        for rank, i in enumerate(ranking):
            score[i] = score.get(i, 0) + 1 / (60 + rank)
    out = []
    for i in sorted(score, key=score.get, reverse=True)[:k]:
        t = dict(zip(["id", *FIELDS], con.execute(f"select id, {', '.join(FIELDS)} from tasks where id=?", (i,)).fetchone()))
        out.append({"distance": round(distance[i], 3) if i in distance else None, **{f: v[:CUT] for f, v in t.items() if v}})
    return out


def outcome(q):
    con = db()
    n = con.execute("update tasks set outcome=?, updated=? where id=?", (q.get("outcome"), time.time(), q.get("id"))).rowcount
    con.commit()
    return {"updated": n}


if __name__ == "__main__":
    os.makedirs(HOME, exist_ok=True)
    cmd = {"remember": remember, "similar": similar, "outcome": outcome}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    if not cmd:
        raise SystemExit(__doc__)
    data = json.load(sys.stdin)
    # remember also takes a list (backfill): one model load for all of them
    print(json.dumps([cmd(t) for t in data] if cmd is remember and isinstance(data, list) else cmd(data), ensure_ascii=False))
