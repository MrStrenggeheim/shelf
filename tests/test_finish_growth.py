"""Checkpoints remember growth and reasons without assigning another writer's debt."""

import json
from pathlib import Path
import subprocess
import sys

from fastapi.testclient import TestClient
import pytest

from kb.config import Config
from kb.finish import initialize, refresh_catalog, review
from kb.server import create_app
from kb.store import Store


def note(lines=2, kind="reference"):
    return f'---\ntitle: Example\ntype: {kind}\ndescription: Example page.\nstatus: stable\n---\n\n' + '\n'.join('- Entry.' for _ in range(lines)) + '\n'


@pytest.fixture
def store(tmp_path):
    root = tmp_path / 'knowledge'
    root.mkdir()
    (root / 'a.md').write_text(note())
    return Store(Config(root=root, data=tmp_path / 'state', page_lines=4, folder_pages=3))


def write(store, path, lines=2, kind='reference'):
    store.write(path, note(lines, kind))


def test_pending_growth_does_not_advance_baseline_and_reason_survives(store):
    initialize(store)
    state = store.root / '.kb/finish-state.json'
    original = state.read_bytes()
    write(store, 'a.md', 10)
    for _ in range(2):
        result = review(store, ['a.md'])
        assert not result['ok']
        assert result['pending'][0] == dict(scope='page', path='a.md', before=2, after=10, limit=4, added_excess=6)
        assert state.read_bytes() == original
    accepted = review(store, ['a.md'], {'a.md': 'Waiting for design approval; split on delivery'})
    record = accepted['debt'][0]['records'][0]
    assert review(store, ['a.md'])['debt'][0]['records'] == [record]
    write(store, 'a.md', 11)
    later = review(store, ['a.md'])
    assert later['pending'][0]['added_excess'] == 1
    assert later['debt'][0]['records'] == [record]
    accepted = review(store, ['a.md'], {'a.md': 'Additional intake; reconcile after current pass'})
    assert accepted['debt'][0]['records'][0] == record
    assert len(accepted['debt'][0]['records']) == 2
    write(store, 'a.md', 4)
    assert review(store, ['a.md'])['debt'] == []


def test_bootstrap_inherits_old_debt_and_folder_growth_is_deduplicated(store):
    for i in range(5):
        write(store, f'{i}.md')
    write(store, 'a.md', 20)
    initialize(store)
    first = review(store, ['a.md'])
    assert first['ok'] and len(first['debt']) == 2
    write(store, 'new.md')
    result = review(store, ['new.md', 'a.md'])
    assert len(result['pending']) == 1
    assert result['pending'][0] == dict(scope='folder', path='.', before=6, after=7, limit=3, added_excess=1)
    assert review(store, ['new.md'], {'.': 'Keep intake together until this delivery'})['ok']


def test_unrelated_page_baselines_are_not_advanced(store):
    write(store, 'b.md')
    initialize(store)
    write(store, 'a.md', 10)
    write(store, 'b.md', 10)
    assert review(store, ['a.md'], {'a.md': 'Split after current pass'})['ok']
    result = review(store, ['b.md'])
    assert result['pending'][0]['before'] == 2


def test_logs_and_generated_pages_follow_their_existing_exemptions(store):
    initialize(store)
    write(store, 'journal.md', 300, 'log')
    write(store, 'index.md', 300)
    write(store, 'log.md', 300)
    assert review(store, ['journal.md', 'index.md', 'log.md'])['ok']
    assert json.loads((store.root / '.kb/finish-state.json').read_text())['folders']['.'] == 2


def test_deletions_resolve_debt_and_corrupt_state_is_not_reset(store):
    write(store, 'b.md')
    initialize(store)
    write(store, 'b.md', 10)
    review(store, ['b.md'], {'b.md': 'Archive completed work after pass'})
    (store.root / 'b.md').unlink()
    refresh_catalog(store)
    assert review(store, ['b.md'])['debt'] == []
    state = store.root / '.kb/finish-state.json'
    state.write_text('{broken')
    with pytest.raises(ValueError):
        initialize(store)
    assert state.read_text() == '{broken'


def test_unnecessary_deferrals_are_rejected_without_resetting_checkpoint(store):
    initialize(store)
    state = store.root / '.kb/finish-state.json'
    original = state.read_bytes()
    with pytest.raises(ValueError, match='new size growth'):
        review(store, ['a.md'], {'unrelated.md': 'Hide warning'})
    assert state.read_bytes() == original


class Memory:
    async def wiki(self):
        pass


def test_online_finish_finds_sibling_writes_and_deletions_before_watch_events(store):
    with TestClient(create_app(store.config, Memory())) as client:
        for i in range(4):
            (store.root / f'{i}.md').write_text(note())
        payload = {'paths': ['a.md'], 'finish': True}
        result = client.post('/api/check', json=payload).json()
        assert not result['growth']['ok']
        assert result['growth']['pending'][0]['after'] == 5
        payload['deferrals'] = {'.': 'Temporary intake; reorganize on delivery'}
        assert client.post('/api/check', json=payload).json()['growth']['ok']
        assert client.post('/api/check', json={'paths': ['a.md'], 'finish': True}).json()['growth']['debt']
        (store.root / 'a.md').unlink()
        result = client.post('/api/check', json={'paths': ['a.md'], 'finish': True}).json()
        assert result['growth']['ok']
        assert result['growth']['debt'][0]['after'] == 4


def test_offline_cli_failure_reason_and_repeat_survive_restart(store):
    initialize(store)
    (store.root / '.kb/config.yaml').write_text('limits:\n  page_lines: 4\n')
    write(store, 'a.md', 10)
    # Stub only navigation; retain the real CLI, checker, registry and filesystem.
    script = 'from kb.memory import Memory\nasync def wiki(self): pass\nMemory.wiki=wiki\nfrom kb.cli import main\nmain()'
    args = [sys.executable, '-c', script, '--root', str(store.root), 'finish', 'a.md', '--json']
    result = subprocess.run(args, capture_output=True, text=True, timeout=10)
    assert result.returncode == 1, result.stderr
    assert not json.loads(result.stdout)['growth']['ok']
    result = subprocess.run(args + ['--defer', 'a.md=Split after the current pass'], capture_output=True, text=True, timeout=10)
    assert result.returncode == 0, result.stderr
    again = subprocess.run(args, capture_output=True, text=True, timeout=10)
    assert again.returncode == 0
    assert json.loads(again.stdout)['growth']['debt'][0]['records'][0]['reason'] == 'Split after the current pass'
