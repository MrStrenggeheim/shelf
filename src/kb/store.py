"""Live Markdown catalog. The database remains Basic Memory's concern."""

from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path, PurePosixPath
import os
import posixpath
import tempfile
from threading import RLock
import yaml

from .config import Config
from .documents import Link, heading_tokens, links, split_source


@dataclass
class Note:
    path: str
    content: str
    metadata: dict
    body: str
    checksum: str
    modified: float
    links: list[Link]
    anchors: set[str]
    parse_error: str | None = None

    @property
    def title(self):
        return str(self.metadata.get("title") or next((line[2:].strip() for line in self.body.splitlines() if line.startswith("# ")), PurePosixPath(self.path).stem.replace("-", " ").capitalize()))


def parse_note(path: str, content: str, modified: float = 0) -> Note:
    try:
        metadata, body, _ = split_source(content)
        error = None
    except (ValueError, yaml.YAMLError) as exc:
        metadata, body, error = {}, content, str(exc)
    _, toc = heading_tokens(body)
    return Note(path, content, metadata, body, sha256(content.encode()).hexdigest(), modified,
                links(body), {item["id"] for item in toc}, error)


class Store:
    def __init__(self, config: Config):
        self.config = config
        self.root = config.root
        self.notes: dict[str, Note] = {}
        self.revision = 0
        self.lock = RLock()
        self.scan()

    def file(self, path: str, markdown_only: bool = True) -> Path:
        pure = PurePosixPath(path)
        if not path or pure.is_absolute() or "\\" in path or any(p in {"..", "."} or p.startswith(".") for p in pure.parts):
            raise ValueError("Use a path inside the knowledge folder, such as projects/example.md")
        if markdown_only and pure.suffix != ".md":
            raise ValueError("Knowledge pages must have a .md extension")
        target = self.root / pure
        if not target.resolve().is_relative_to(self.root):
            raise ValueError("Path escapes the knowledge folder")
        if any(part.is_symlink() for part in [target, *list(target.parents)[:len(pure.parts)-1]]):
            raise ValueError("Symbolic links are not editable knowledge files")
        return target

    def scan(self):
        if not self.root.exists():
            return
        for folder, dirs, files in os.walk(self.root):
            dirs[:] = [d for d in dirs if not d.startswith(".") and not (Path(folder) / d).is_symlink()]
            for name in files:
                if name.endswith(".md") and not name.startswith("."):
                    self.refresh((Path(folder) / name).relative_to(self.root).as_posix())

    def refresh(self, path: str):
        with self.lock:
            try:
                file = self.file(path)
                if not file.is_file():
                    if self.notes.pop(path, None):
                        self.revision += 1
                    return
                content = file.read_text(encoding="utf-8")
                checksum = sha256(content.encode()).hexdigest()
                if path in self.notes and self.notes[path].checksum == checksum:
                    return
                self.notes[path] = parse_note(path, content, file.stat().st_mtime)
                self.revision += 1
            except (ValueError, UnicodeError, OSError):
                self.notes.pop(path, None)

    def read(self, path: str) -> Note:
        self.file(path)
        self.refresh(path)
        if path not in self.notes:
            raise FileNotFoundError(path)
        return self.notes[path]

    def resolve(self, origin: str, link: Link, candidate: Note | None = None) -> str | None:
        candidates = self.notes
        if candidate:
            candidates = dict(candidates)
            candidates[candidate.path] = candidate
        target = link.target
        if not target:
            return origin
        if target.startswith(("http:", "https:", "mailto:", "memory:")):
            return None
        if not link.wiki:
            target = posixpath.normpath(target.lstrip("/") if target.startswith("/") else posixpath.join(posixpath.dirname(origin), target))
            if target in candidates:
                return target
            try:
                file = self.file(target, markdown_only=False)
                if file.is_file():
                    return target
                if file.is_dir() and (file / "index.md").is_file():
                    return target.rstrip("/") + "/index.md"
            except ValueError:
                return None
            return None
        target = target.lstrip("/")
        if target in candidates:
            return target
        if target + ".md" in candidates:
            return target + ".md"
        for path, note in candidates.items():
            if note.metadata.get("permalink") == target:
                return path
        matches = [p for p, n in candidates.items() if n.title == target or PurePosixPath(p).stem == target]
        return matches[0] if len(matches) == 1 else None

    def write(self, path: str, content: str):
        file = self.file(path)
        file.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=".kb-", dir=file.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as out:
                out.write(content)
                out.flush()
                os.fsync(out.fileno())
            os.replace(temporary, file)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        self.refresh(path)

    def backlinks(self, path: str):
        return [{"path": p, "title": n.title} for p, n in self.notes.items()
                if p != path and any(self.resolve(p, link) == path for link in n.links)]

    def tree(self):
        root = {"children": {}}
        for path, note in sorted(self.notes.items()):
            parts = path.split("/")
            node = root
            for i, part in enumerate(parts[:-1]):
                node = node["children"].setdefault(part, {"path": "/".join(parts[:i + 1]), "title": part.replace("-", " ").capitalize(), "directory": True, "children": {}})
            node["children"][parts[-1]] = {"path": path, "title": note.title, "directory": False,
                "type": str(note.metadata.get("type", "note")), "status": str(note.metadata.get("status", ""))}
        def flatten(node):
            children = list(node.get("children", {}).values())
            for child in children:
                if child["directory"]:
                    child["children"] = flatten(child)
            return sorted(children, key=lambda c: (not c["directory"], c["title"].casefold()))
        return flatten(root)
