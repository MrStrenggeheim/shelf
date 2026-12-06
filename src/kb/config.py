"""One configuration for the server and command line."""

from dataclasses import dataclass
import os
from pathlib import Path
import re

DEFAULT_PORT = 8765


@dataclass(frozen=True)
class Config:
    root: Path
    data: Path
    project: str = "knowledge"
    memory_url: str = "http://127.0.0.1:8766/mcp"
    title: str = "Knowledge"
    page_lines: int = 100
    folder_pages: int = 7
    title_words: int = 5
    paragraph_words: int = 35
    list_item_words: int = 25
    table_cell_words: int = 15
    reader_url: str = f"http://127.0.0.1:{DEFAULT_PORT}"
    base_path: str = ""
    memory_python: str | None = None

    def __post_init__(self):
        prefix = self.base_path.rstrip("/")
        if prefix and not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)+", prefix):
            raise ValueError("KB_BASE_PATH must be an absolute URL path, such as /knowledge")
        object.__setattr__(self, "base_path", prefix)


def load_config(root: Path | None = None, *, port: int | None = None) -> Config:
    import yaml

    root = (root or Path(os.environ.get("KB_ROOT", "~/knowledge")).expanduser()).resolve()
    file = root / ".kb" / "config.yaml"
    raw = yaml.safe_load(file.read_text()) if file.exists() else {}
    raw = raw or {}
    if port is None:
        port = int(os.environ.get("KB_PORT", DEFAULT_PORT))
    limits = raw.get("limits", {})
    for name, default in (("page_lines", 100), ("folder_pages", 7), ("title_words", 5),
                          ("paragraph_words", 35), ("list_item_words", 25), ("table_cell_words", 15)):
        if type(limits.get(name, default)) is not int or limits.get(name, default) < 1:
            raise ValueError(f"Invalid positive integer limit: {name}")
    return Config(
        root=root,
        data=Path(os.environ.get("KB_DATA", "~/.local/state/kb")).expanduser().resolve(),
        project=os.environ.get("KB_PROJECT", raw.get("project", Config.project)),
        memory_url=os.environ.get("KB_MEMORY_URL", raw.get("memory_url", "http://127.0.0.1:8766/mcp")),
        title=raw.get("title", "Knowledge"),
        page_lines=limits.get("page_lines", 100),
        folder_pages=limits.get("folder_pages", 7),
        title_words=limits.get("title_words", 5),
        paragraph_words=limits.get("paragraph_words", 35),
        list_item_words=limits.get("list_item_words", 25),
        table_cell_words=limits.get("table_cell_words", 15),
        reader_url=os.environ.get("KB_READER_URL", raw.get("reader_url", f"http://127.0.0.1:{port}")),
        base_path=os.environ.get("KB_BASE_PATH", ""),
        memory_python=os.environ.get("KB_MEMORY_PYTHON", raw.get("memory_python")),
    )
