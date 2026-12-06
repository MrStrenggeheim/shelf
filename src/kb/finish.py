"""Cheap size checkpoints and explicit deferrals for turn-end completion."""

from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import PurePosixPath
import tempfile


def counts(store):
    pages = {path: 0 if str(note.metadata.get("type", "")).casefold() == "log" else len(note.body.splitlines())
             for path, note in store.notes.items() if PurePosixPath(path).name not in {"index.md", "log.md"}}
    folders = dict(Counter(str(PurePosixPath(path).parent) for path in pages))
    return {"pages": pages, "folders": folders}


@contextmanager
def registry(store):
    directory = store.root / ".kb"
    directory.mkdir(exist_ok=True)
    target = directory / "finish-state.json"
    with (directory / "finish-state.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(target.read_text()) if target.exists() else None
        if state is not None and (state.get("version") != 1 or not all(
            isinstance(state.get(key), dict) for key in ("pages", "folders", "debt")
        )):
            raise ValueError("Repair .kb/finish-state.json; refusing to reset the completion baseline")
        yield state, target
        # Writes happen explicitly, only after a successful review.


def save(target, state):
    fd, name = tempfile.mkstemp(prefix=".finish-", dir=target.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(state, stream, ensure_ascii=False, indent=2, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, target)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def initialize(store):
    """One-time counts only; existing overruns are inherited, not new failures."""
    with registry(store) as (state, target):
        if state is not None:
            return
        state = {"version": 1, **counts(store), "debt": {}}
        now = datetime.now(timezone.utc).isoformat()
        for kind, limit in (("pages", store.config.page_lines), ("folders", store.config.folder_pages)):
            for path, count in state[kind].items():
                if count > limit:
                    state["debt"][f"{kind}:{path}"] = [{"before": limit, "after": count, "limit": limit,
                        "recorded_at": now, "reason": "Inherited when completion tracking was initialized"}]
        save(target, state)


def review(store, paths, deferrals=None):
    """Advance only selected page/folder checkpoints; a failed review changes nothing."""
    initialize(store)
    deferrals = {path.rstrip("/") or ".": reason for path, reason in (deferrals or {}).items()}
    current = counts(store)
    selected = {"pages": set(paths), "folders": {str(PurePosixPath(path).parent) for path in paths}}
    now = datetime.now(timezone.utc).isoformat()
    changes, pending, outstanding, used = [], [], [], set()
    with registry(store) as (state, target):
        for kind, limit in (("pages", store.config.page_lines), ("folders", store.config.folder_pages)):
            for path in sorted(selected[kind]):
                if PurePosixPath(path).name in {"index.md", "log.md"} and kind == "pages":
                    continue
                before, after = state[kind].get(path, 0), current[kind].get(path, 0)
                key = f"{kind}:{path}"
                excess = max(0, after - limit) - max(0, before - limit)
                records = [item for item in state["debt"].get(key, [])
                           if max(0, after - limit) > max(0, item["before"] - item["limit"])]
                change = {"scope": "page" if kind == "pages" else "folder", "path": path,
                          "before": before, "after": after, "limit": limit, "added_excess": excess}
                if before != after:
                    changes.append(change)
                if excess > 0:
                    reason = deferrals.get(path)
                    if reason:
                        used.add(path)
                        records.append({"before": before, "after": after, "limit": limit,
                                        "recorded_at": now, "reason": reason})
                    else:
                        pending.append(change)
                if records:
                    state["debt"][key] = records
                    outstanding.append({**change, "records": records})
                else:
                    state["debt"].pop(key, None)
                if path in current[kind]:
                    state[kind][path] = after
                else:
                    state[kind].pop(path, None)
        if set(deferrals) - used:
            raise ValueError("Deferrals must target new size growth in this finish: " + ", ".join(sorted(set(deferrals) - used)))
        if not pending:
            save(target, state)
    return {"ok": not pending, "changes": changes, "pending": pending, "debt": outstanding}


def tracked_paths(store):
    initialize(store)
    with registry(store) as (state, _):
        return set(state["pages"])


def refresh_catalog(store, paths=()):
    # Reconcile writes/deletions that arrived before the filesystem watcher.
    # Unchanged files are hashed but never re-parsed or linted here.
    if not paths:
        store.scan()
        candidates = set(store.notes)
    else:
        candidates = set()
        for path in paths:
            location = store.file(path.rstrip("/"), markdown_only=False)
            if location.suffix == ".md":
                folder = str(PurePosixPath(path).parent)
                candidates.update(p for p in store.notes if str(PurePosixPath(p).parent) == folder)
                candidates.update(p.relative_to(store.root).as_posix() for p in location.parent.glob("*.md"))
            else:
                prefix = path.rstrip("/") + "/"
                candidates.update(p for p in store.notes if p.startswith(prefix))
                candidates.update(p.relative_to(store.root).as_posix() for p in location.rglob("*.md"))
    for path in candidates:
        store.refresh(path)
