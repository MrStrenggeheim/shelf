import sys

import pytest

from kb.memory import RefreshFailure, run_wiki


@pytest.mark.asyncio
async def test_timeout_keeps_worker_phase_and_prior_timing():
    worker = """import sys, time
for stage in ['writing indexes and logs', 'indexing project for search']:
    print(f'SHELF_STAGE {time.monotonic()} {stage}', file=sys.stderr, flush=True)
time.sleep(30)
"""
    with pytest.raises(RefreshFailure, match=r'Timed out after 1s while indexing project for search.*writing indexes and logs') as failure:
        await run_wiki(sys.executable, '-c', worker, timeout=1)
    assert failure.value.issue == 'search_index'


@pytest.mark.asyncio
async def test_failure_retains_cli_reason_and_exit_status():
    with pytest.raises(RuntimeError, match='Worker exit 2.*inputs changed'):
        await run_wiki(sys.executable, '-c', "print('projection inputs changed'); raise SystemExit(2)")
