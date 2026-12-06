"""KB-owned options for the native Basic Memory projector; no dependency edits.

Run this file with Basic Memory's Python so projection still uses its journal,
ownership checks and atomic writes. Summaries are bound to accepted event IDs.
"""

from contextlib import contextmanager
from dataclasses import replace
from difflib import SequenceMatcher
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import tempfile
from time import monotonic

LOG_ENTRIES = 256


def normalize_summary(summary: str) -> str:
    return " ".join(summary.split())[:160]


def describe_edit(before: str, after: str) -> str:
    """Conservative fallback for browser edits without an authored summary."""
    old, new = before.splitlines(), after.splitlines()
    sections = []
    for tag, _, _, start, end in SequenceMatcher(None, old, new).get_opcodes():
        if tag == "equal":
            continue
        heading = next((line.lstrip("# ") for line in reversed(new[:max(end, start + 1)])
                        if line.startswith(("## ", "### "))), None)
        if heading and heading not in sections:
            sections.append(heading)
    return normalize_summary("Revise " + ", ".join(sections[:2]) if sections else "Update page content")


@contextmanager
def summary_registry(root: Path):
    directory = root / ".kb"
    directory.mkdir(exist_ok=True)
    target = directory / "change-summaries.json"
    with (directory / "change-summaries.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = json.loads(target.read_text()) if target.exists() else {"pending": {}, "events": {}}
        before = json.dumps(data, ensure_ascii=False, sort_keys=True)
        yield data
        content = json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
        if json.dumps(data, ensure_ascii=False, sort_keys=True) == before:
            return
        fd, temporary = tempfile.mkstemp(prefix=".summaries-", dir=directory)
        try:
            with os.fdopen(fd, "w") as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)


def record_summary(root: Path, path: str, content: str, summary: str):
    summary = normalize_summary(summary)
    if not summary:
        return
    checksum = sha256(content.encode()).hexdigest()
    with summary_registry(root) as data:
        data["pending"][checksum + ":" + path] = {"path": path, "checksum": checksum, "summary": summary}


def bind_summaries(root: Path, changes) -> dict[str, str]:
    """Match exact accepted checksums, never the current version of a page."""
    with summary_registry(root) as data:
        for key, pending in list(data["pending"].items()):
            match = next((change for change in reversed(changes)
                          if change.file_path == pending["path"] and change.db_checksum == pending["checksum"]), None)
            if match is not None:
                data["events"].setdefault(str(match.partition_position), pending["summary"])
                del data["pending"][key]
        return dict(data["events"])


def content_changes(plan, snapshot, normalize):
    """Keep the root watermark current; other documents keep their last meaningful revision."""
    documents = {doc.path: doc for doc in snapshot.reserved_documents if doc.projector_owned}
    writes, unchanged = [], []
    for write in plan.writes:
        old = documents.get(write.path)
        if (old and write.path != "index.md" and old.checksum == write.expected_checksum
                and normalize(old.content) == normalize(write.content)):
            unchanged.append(write.path)
        else:
            writes.append(write)
    if not unchanged:
        return plan
    result = replace(plan.result, updated=plan.result.updated - len(unchanged),
                     unchanged=plan.result.unchanged + len(unchanged))
    return replace(plan, writes=tuple(writes), unchanged_paths=tuple(sorted((*plan.unchanged_paths, *unchanged))), result=result)


def rebuild(project: str, root: Path):
    def stage(name):
        print(f"SHELF_STAGE {monotonic()} {name}", file=sys.stderr, flush=True)

    stage("starting Basic Memory")
    from basic_memory import db
    from basic_memory.index import local_project, local_wiki_projection as local
    from basic_memory.services import initialization
    from basic_memory.indexing import wiki_projector as projector
    from basic_memory.models import AcceptedProjectNoteChange
    from sqlalchemy import select

    projector.WIKI_LOG_ENTRY_LIMIT = LOG_ENTRIES
    native_snapshot = local._load_local_wiki_snapshot
    native_entry = projector._render_log_entry
    summaries = {}
    parsed = {}

    class SnapshotParser(local.EntityParser):
        async def parse_file_content(self, path, content):
            # The native preflight rereads every file. Reuse parsing only for identical source at the same path.
            digest = sha256(content.encode()).digest()
            cached = parsed.get(path)
            if cached is None or cached[0] != digest:
                cached = parsed[path] = (digest, await super().parse_file_content(path, content))
            return cached[1]

    def plan_projection(request, snapshot):
        plan = projector.plan_wiki_projection(request, snapshot)
        return content_changes(plan, snapshot, projector._without_projection_metadata)

    async def snapshot(project, **kwargs):
        result = await native_snapshot(project, **kwargs)
        async with db.scoped_session(kwargs["session_maker"]) as session:
            changes = (await session.execute(select(AcceptedProjectNoteChange).where(
                AcceptedProjectNoteChange.project_id == project.id,
                AcceptedProjectNoteChange.partition_position <= result.source_partition_position,
            ).order_by(AcceptedProjectNoteChange.partition_position))).scalars().all()
        summaries.update(bind_summaries(root, changes))
        return result

    def entry(change):
        line = native_entry(change)
        summary = summaries.get(str(change.partition_position))
        return line + (" — " + projector._escape_generated_markdown_text(summary) if summary else "")

    local._load_local_wiki_snapshot = snapshot
    local.EntityParser = SnapshotParser
    local.plan_wiki_projection = plan_projection
    projector._render_log_entry = entry
    # The pinned CLI imports these operations when invoked. Instrument only this worker.
    def trace(operation, name):
        async def wrapped(*args, **kwargs):
            if name == "writing indexes and logs":
                plan = args[0].plan
                stage(f"{name} ({len(plan.writes)} changed, {len(plan.unchanged_paths)} unchanged)")
            else:
                stage(name)
            result = await operation(*args, **kwargs)
            if name == "indexing project for search":
                stage("finishing rebuild")
            return result
        return wrapped

    initialization.recover_project_materializations = trace(initialization.recover_project_materializations, "recovering pending writes")
    local.inspect_local_wiki_projection = trace(local.inspect_local_wiki_projection, "planning indexes and logs")
    local.apply_local_wiki_projection = trace(local.apply_local_wiki_projection, "writing indexes and logs")
    local_project.run_local_project_index_for_project = trace(local_project.run_local_project_index_for_project, "indexing project for search")
    from basic_memory.cli.main import app
    sys.argv = ["bm", "wiki", "rebuild", "--project", project, "--json"]
    app()


if __name__ == "__main__":
    rebuild(sys.argv[1], Path(sys.argv[2]))
