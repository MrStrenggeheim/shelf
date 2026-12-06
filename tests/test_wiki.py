"""Log descriptions attach to accepted revisions and survive later edits."""

from hashlib import sha256
from dataclasses import dataclass
import json
from types import SimpleNamespace

from kb.wiki import bind_summaries, content_changes, describe_edit, record_summary


def change(position, content, path="example.md"):
    return SimpleNamespace(partition_position=position, file_path=path, db_checksum=sha256(content.encode()).hexdigest())


def test_summary_binds_to_exact_revision_not_newest_page(tmp_path):
    record_summary(tmp_path, "example.md", "old", "Correct equation")
    assert bind_summaries(tmp_path, [change(1, "old"), change(2, "new")]) == {"1": "Correct equation"}
    record_summary(tmp_path, "example.md", "new", "Add source")
    assert bind_summaries(tmp_path, [change(1, "old"), change(2, "new")]) == {"1": "Correct equation", "2": "Add source"}
    # A later finish must not silently replace the accepted event's summary.
    record_summary(tmp_path, "example.md", "old", "Changed my mind")
    assert bind_summaries(tmp_path, [change(1, "old")])["1"] == "Correct equation"


def test_unaccepted_or_other_path_summary_stays_pending(tmp_path):
    record_summary(tmp_path, "example.md", "same", "Update findings")
    assert bind_summaries(tmp_path, [change(1, "same", "other.md")]) == {}
    data = json.loads((tmp_path / ".kb/change-summaries.json").read_text())
    assert len(data["pending"]) == 1
    assert bind_summaries(tmp_path, [change(2, "same")]) == {"2": "Update findings"}


def test_fallback_names_changed_section_and_normalizes_description(tmp_path):
    assert describe_edit("## Setup\n\nOld", "## Setup\n\nNew") == "Revise Setup"
    record_summary(tmp_path, "example.md", "body", "Fix\n  math formatting")
    assert bind_summaries(tmp_path, [change(1, "body")]) == {"1": "Fix math formatting"}


def test_only_owned_metadata_only_writes_are_skipped():
    @dataclass
    class Result:
        updated: int
        unchanged: int

    @dataclass
    class Plan:
        result: Result
        writes: tuple
        unchanged_paths: tuple = ()

    paths = ['index.md', 'a/index.md', 'a/log.md', 'new/index.md', 'other/log.md', 'race/index.md']
    existing = [SimpleNamespace(path=p, content=b'old:body', checksum='old',
                                projector_owned=p != 'other/log.md') for p in paths if p != 'new/index.md']
    writes = tuple(SimpleNamespace(path=p, content=b'new:edit' if p == 'a/log.md' else b'new:body',
                                  expected_checksum='different' if p == 'race/index.md' else 'old') for p in paths)
    plan = content_changes(Plan(Result(5, 0), writes), SimpleNamespace(reserved_documents=existing),
                           lambda output: output.partition(b':')[2])
    assert plan.unchanged_paths == ('a/index.md',)
    assert [w.path for w in plan.writes] == [p for p in paths if p != 'a/index.md']
    assert plan.result == Result(4, 1)
