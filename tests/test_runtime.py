"""Portable runtime defaults, discovery, and CLI endpoint selection."""

import io
from pathlib import Path
import sys
from unittest.mock import AsyncMock, Mock

import pytest

from kb import cli
from kb.config import Config, load_config
from kb.memory import Memory


def test_runtime_configuration(tmp_path, monkeypatch):
    for key in ("KB_PROJECT", "KB_READER_URL", "KB_MEMORY_PYTHON", "KB_PORT"):
        monkeypatch.delenv(key, raising=False)
    config = load_config(tmp_path)
    assert (config.project, config.reader_url, config.memory_python) == ("knowledge", "http://127.0.0.1:8765", None)
    monkeypatch.setenv("KB_PORT", "9123")
    assert load_config(tmp_path).reader_url == "http://127.0.0.1:9123"
    assert load_config(tmp_path, port=9210).reader_url == "http://127.0.0.1:9210"
    settings = tmp_path / ".kb" / "config.yaml"
    settings.parent.mkdir()
    settings.write_text("project: team\nreader_url: https://reader.example.test/shelf\nmemory_python: /opt/bm/python\n")
    config = load_config(tmp_path)
    assert (config.project, config.reader_url, config.memory_python) == ("team", "https://reader.example.test/shelf", "/opt/bm/python")
    monkeypatch.setenv("KB_PROJECT", "other")
    monkeypatch.setenv("KB_READER_URL", "https://other.example.test")
    monkeypatch.setenv("KB_MEMORY_PYTHON", "/other/python")
    config = load_config(tmp_path)
    assert (config.project, config.reader_url, config.memory_python) == ("other", "https://other.example.test", "/other/python")


async def test_worker_uses_engine_environment(tmp_path, monkeypatch):
    worker = AsyncMock()
    monkeypatch.setattr("kb.memory.run_wiki", worker)
    monkeypatch.setenv("PATH", str(tmp_path))
    config = Config(tmp_path, tmp_path)
    with pytest.raises(RuntimeError, match="KB_MEMORY_PYTHON"):
        await Memory(config).wiki()
    engine = tmp_path / "engine" / "bin"
    engine.mkdir(parents=True)
    launcher = engine / "bm"
    launcher.touch(mode=0o755)
    (tmp_path / "bm").symlink_to(launcher)
    await Memory(config).wiki()
    executable, script, project, root = worker.await_args.args
    assert (executable, Path(script).name, project, root) == (str(engine / "python"), "wiki.py", "knowledge", str(tmp_path))
    await Memory(Config(tmp_path, tmp_path, memory_python="/custom/python")).wiki()
    assert worker.await_args.args[0] == "/custom/python"


@pytest.mark.parametrize(("args", "port"), [([], 9123), (["--port", "9210"], 9210)])
def test_cli_check_connects_to_selected_port(monkeypatch, args, port):
    monkeypatch.setenv("KB_PORT", "9123")
    monkeypatch.setattr(sys, "argv", ["kb", "check", "--json", *args])
    opener = Mock()
    opener.open.return_value = io.BytesIO(b'{"errors":0,"warnings":0,"results":[]}')
    monkeypatch.setattr(cli, "build_opener", lambda *_: opener)
    with pytest.raises(SystemExit) as result:
        cli.main()
    assert result.value.code == 0
    request = opener.open.call_args.args[0]
    assert request.full_url == f"http://127.0.0.1:{port}/api/check"
