"""Thin client for the installed Basic Memory service."""

import asyncio
import json
import logging
from pathlib import Path
import shutil
from time import monotonic

from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from .config import Config

log = logging.getLogger(__name__)

# Cold embedding-model startup and incremental search indexing share this background budget.
WIKI_TIMEOUT = 300


class RefreshFailure(RuntimeError):
    def __init__(self, detail, stage):
        super().__init__(detail)
        self.issue = "search_index" if stage in {"indexing project for search", "finishing rebuild"} else "navigation"


async def run_wiki(*command, timeout=WIKI_TIMEOUT):
    start = monotonic()
    process = await asyncio.create_subprocess_exec(*command, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    # Keep draining the same pipes after killing the child so its last progress marker survives.
    output = asyncio.create_task(process.communicate())
    expired = False
    try:
        stdout, stderr = await asyncio.wait_for(asyncio.shield(output), timeout)
    except (TimeoutError, asyncio.CancelledError) as error:
        if process.returncode is None:
            process.kill()
        stdout, stderr = await output
        if isinstance(error, asyncio.CancelledError):
            raise
        expired = True

    stages = [(start, "launching worker")]
    other_lines = []
    for line in stderr.decode(errors="replace").splitlines():
        if line.startswith("SHELF_STAGE "):
            _, stamp, name = line.split(" ", 2)
            stages.append((float(stamp), name))
        else:
            other_lines.append(line)
    end = monotonic()
    durations = ", ".join(f"{name} {until - since:.1f}s"
                          for (since, name), (until, _) in zip(stages, [*stages[1:], (end, "")]))
    if expired:
        raise RefreshFailure(f"Timed out after {timeout}s while {stages[-1][1]}. Timings: {durations}", stages[-1][1])
    if process.returncode:
        detail = ("\n".join(other_lines) or stdout.decode(errors="replace")).strip()[-1500:]
        raise RefreshFailure(f"Worker exit {process.returncode} while {stages[-1][1]}: {detail}. Timings: {durations}", stages[-1][1])
    return durations


class Memory:
    def __init__(self, config: Config):
        self.config = config

    async def call(self, tool: str, args: dict, timeout: int = 45):
        # Connection contexts are kept in the same task as MCP requires.
        async with asyncio.timeout(timeout):
            async with streamable_http_client(self.config.memory_url) as streams:
                async with ClientSession(streams[0], streams[1]) as session:
                    await session.initialize()
                    result = await session.call_tool(tool, args)
                    if result.is_error:
                        raise RuntimeError(" ".join(c.text for c in result.content if hasattr(c, "text")))
                    if result.structured_content:
                        return result.structured_content
                    text = "\n".join(c.text for c in result.content if hasattr(c, "text"))
                    try:
                        return json.loads(text)
                    except json.JSONDecodeError:
                        return {"text": text}

    async def search(self, query: str, limit: int = 15):
        return await self.call("bm_search", {"query": query, "mode": "hybrid", "project": self.config.project, "page_size": limit, "output_format": "json"})

    async def write(self, path: str, content: str, checksum: str | None):
        args = {"identifier": path, "content": content, "project": self.config.project, "output_format": "json"}
        if checksum:
            args.update(expected_checksum=checksum, overwrite=True)
        else:
            args["overwrite"] = False
        return await self.call("bm_write", args)

    async def status(self):
        try:
            async with asyncio.timeout(4):
                async with streamable_http_client(self.config.memory_url) as streams:
                    async with ClientSession(streams[0], streams[1]) as session:
                        await session.initialize()
            return {"available": True, "message": "Basic Memory connected"}
        except Exception as error:
            log.warning("Basic Memory health check failed: %s", error)
            return {"available": False, "message": "Basic Memory is temporarily unavailable; notes remain readable."}

    async def wiki(self):
        executable = self.config.memory_python
        if not executable:
            launcher = shutil.which("bm")
            if not launcher:
                raise RuntimeError("Basic Memory worker requires bm on PATH or KB_MEMORY_PYTHON set to its Python interpreter.")
            executable = Path(launcher).resolve().with_name("python")
        return await run_wiki(str(executable), str(Path(__file__).with_name("wiki.py")), self.config.project, str(self.config.root))
