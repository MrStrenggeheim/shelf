"""Completion returns validation immediately while one worker refreshes navigation."""

import asyncio
from contextlib import asynccontextmanager
import json
import subprocess
import sys

import httpx
import pytest

from kb.config import Config
from kb.server import create_app


CONTENT = '---\ntitle: Example\ntype: reference\ndescription: A finding.\nstatus: stable\n---\n\n# Example\n\nEvidence.\n'


class Memory:
    def __init__(self, root):
        self.root = root
        self.started = asyncio.Queue()
        self.hold = None
        self.fail = False
        self.calls = 0
        self.active = 0
        self.max_active = 0

    async def status(self):
        return {"available": True, "message": "Connected"}

    async def wiki(self):
        self.calls += 1
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        await self.started.put(self.calls)
        try:
            if self.hold is not None:
                await self.hold.wait()
            if self.fail:
                raise RuntimeError('Cannot refresh navigation')
        finally:
            self.active -= 1

    async def write(self, path, content, checksum):
        (self.root / path).write_text(content)


@asynccontextmanager
async def running_app(tmp_path):
    root = tmp_path / 'knowledge'
    root.mkdir()
    (root / 'example.md').write_text(CONTENT)
    memory = Memory(root)
    app = create_app(Config(root=root, data=tmp_path / 'state'), memory)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://testserver') as client:
            # Startup performs one recovery refresh before the scenario begins.
            await asyncio.wait_for(memory.started.get(), 2)
            await app.state.navigation_task
            memory.calls = 0
            yield app, memory, client


@pytest.mark.asyncio
async def test_finish_bursts_return_without_waiting_and_share_one_refresh(tmp_path):
    async with running_app(tmp_path) as (app, memory, client):
        memory.hold = asyncio.Event()
        for _ in range(4):
            response = await asyncio.wait_for(client.post('/api/check', json={
                'paths': ['example.md'], 'finish': True, 'fix': True,
            }), 1)
            assert response.status_code == 200
            assert response.json()['errors'] == 0
            assert response.json()['navigation'] == {'pending': True, 'error': None}
        await asyncio.wait_for(memory.started.get(), 2)
        assert memory.calls == 1
        memory.hold.set()
        await app.state.navigation_task
        assert (await client.get('/healthz')).json()['navigation'] == {'pending': False, 'error': None}
        assert memory.calls == 1


@pytest.mark.asyncio
async def test_browser_save_and_finishes_during_refresh_share_one_followup(tmp_path):
    async with running_app(tmp_path) as (app, memory, client):
        memory.hold = asyncio.Event()
        payload = {'paths': ['example.md'], 'finish': True}
        await client.post('/api/check', json=payload)
        await asyncio.wait_for(memory.started.get(), 2)
        note = (await client.get('/api/note?path=example.md')).json()
        response = await client.post('/api/note', json={
            'path': 'example.md', 'content': CONTENT + '\nNew evidence.\n', 'checksum': note['checksum'],
        })
        assert response.status_code == 200
        for _ in range(4):
            response = await asyncio.wait_for(client.post('/api/check', json=payload), 1)
            assert response.status_code == 200
        assert memory.calls == 1
        memory.hold.set()
        await app.state.navigation_task
        assert memory.calls == 2
        assert memory.max_active == 1


@pytest.mark.asyncio
async def test_refresh_failure_remains_visible_and_next_request_can_recover(tmp_path):
    async with running_app(tmp_path) as (app, memory, client):
        memory.fail = True
        payload = {'paths': ['example.md'], 'finish': True}
        result = (await client.post('/api/check', json=payload)).json()
        assert result['errors'] == 0 and result['navigation']['pending']
        await app.state.navigation_task
        health = (await client.get('/healthz')).json()
        assert health['navigation'] == {'pending': False, 'error': 'Cannot refresh navigation', 'issue': 'navigation', 'run': 2}
        assert health['navigation_error'] == 'Cannot refresh navigation'
        assert (await client.get('/api/changes')).json()['navigation'] == health['navigation']
        memory.fail = False
        await client.post('/api/check', json=payload)
        await app.state.navigation_task
        assert (await client.get('/healthz')).json()['navigation'] == {'pending': False, 'error': None}


@pytest.mark.asyncio
async def test_invalid_page_never_schedules_refresh_and_fixes_finish_before_return(tmp_path):
    async with running_app(tmp_path) as (app, memory, client):
        (memory.root / 'example.md').write_text('---\ntitle: [\n---\n')
        response = await client.post('/api/check', json={'paths': ['example.md'], 'finish': True, 'fix': True})
        assert response.json()['errors'] == 1
        assert not response.json()['navigation']['pending']
        assert memory.calls == 0
        (memory.root / 'example.md').write_text('\ufeff' + CONTENT)
        response = await client.post('/api/check', json={'paths': ['example.md'], 'finish': True, 'fix': True})
        assert response.json()['errors'] == 0
        assert (memory.root / 'example.md').read_text() == CONTENT
        await app.state.navigation_task


def test_cli_online_imports_stay_lightweight():
    script = '''
import json, sys
import kb.cli as cli
cli.local_request = lambda *a, **k: {'results': [], 'errors': 0, 'warnings': 0, 'navigation': {'pending': True, 'error': None}}
sys.argv = ['kb', 'finish', 'example.md', '--json']
try:
    cli.main()
except SystemExit as e:
    assert e.code == 0
assert not any(name in sys.modules for name in ('mcp', 'fastapi', 'yaml', 'markdown_it', 'httpx', 'kb.memory', 'kb.server'))
'''
    result = subprocess.run([sys.executable, '-c', script], capture_output=True, text=True, timeout=5)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)['navigation']['pending'] is True
