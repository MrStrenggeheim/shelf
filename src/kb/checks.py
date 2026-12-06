"""Deterministic checks shared by the CLI and browser save path."""

from dataclasses import asdict, dataclass
from pathlib import PurePosixPath
import yaml

from .documents import split_source
from .citations import collect_references, normalize_sources
from .density import density_warnings
from .config import load_config
from .store import Store, parse_note


@dataclass(frozen=True)
class Diagnostic:
    rule: str
    severity: str
    message: str
    path: str
    line: int | None = None


def check(store: Store, path: str, content: str, *, fix: bool = False) -> dict:
    original = content
    if fix:
        content = content.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    findings = []
    def add(rule, severity, message, line=None, affected=path):
        findings.append(Diagnostic(rule, severity, message, affected, line))
    if (store.root / ".kb" / "config.yaml").exists():
        try:
            store.config = load_config(store.root)
        except (ValueError, yaml.YAMLError) as error:
            add("configuration", "error", f"Repair .kb/config.yaml: {error}")
            return _result(content, original, findings)
    try:
        store.file(path)
    except ValueError as error:
        add("path", "error", str(error))
        return _result(content, original, findings)
    try:
        metadata, body, offset = split_source(content)
    except (ValueError, yaml.YAMLError) as error:
        add("metadata.parse", "error", str(error), 1)
        return _result(content, original, findings)
    body_offset = content[:len(content) - len(body)].count("\n")
    sources = {}
    for source in normalize_sources(metadata.get("sources")):
        if source.key is None:
            continue
        if source.key in sources:
            add("citation.duplicate", "error", f"Duplicate source ID: {source.key}", 1)
        else:
            sources[source.key] = source
    for reference in collect_references(body):
        source = sources.get(reference.key)
        line = body_offset + reference.line
        if source is None:
            add("citation.unresolved", "error", f"Missing source for citation: {reference.key}", line)
        elif reference.titled and not source.title.strip():
            add("citation.title", "error", f"Add a title to the source for [@@{reference.key}]", line)
    reserved = PurePosixPath(path).name in {"index.md", "log.md"}
    if not reserved:
        for field in ("title", "type", "description", "status"):
            if not isinstance(metadata.get(field), str) or not metadata[field].strip():
                add("metadata.required", "error", f"Add a non-empty {field} field to the YAML metadata", 1)
        if metadata.get("status") and metadata["status"] not in {"draft", "stable", "deprecated"}:
            add("metadata.status", "error", "Status must be draft, stable, or deprecated", 1)
        title = metadata.get("title")
        if isinstance(title, str) and len(title.split()) > store.config.title_words:
            add("title.words", "warning", f"Title has {len(title.split())} words; soft limit is {store.config.title_words}. Prefer 2–3 words.", 1)
        # Authored logs keep concise entries but may accumulate unlimited history.
        if str(metadata.get("type", "")).casefold() != "log" and len(body.splitlines()) > store.config.page_lines:
            add("page.lines", "warning", f"Page body has {len(body.splitlines())} lines; soft limit is {store.config.page_lines}. Consider a focused split.")
        for rule, message, line in density_warnings(body, store.config):
            add(rule, "warning", message, body_offset + line if line else None)
        folder = PurePosixPath(path).parent
        siblings = {p for p in store.notes if PurePosixPath(p).parent == folder and PurePosixPath(p).name not in {"index.md", "log.md"}}
        siblings.add(path)
        if len(siblings) > store.config.folder_pages:
            add("folder.pages", "warning", f"Folder contains {len(siblings)} content pages; soft limit is {store.config.folder_pages}. Use a coherent subfolder if useful.")
        identity = metadata.get("permalink")
        if identity and any(n.metadata.get("permalink") == identity for p, n in store.notes.items() if p != path):
            add("metadata.identity", "error", "This permalink already belongs to another page", 1)
    candidate = parse_note(path, content)
    intentional = metadata.get("kb_unresolved_links", [])
    if not isinstance(intentional, list):
        intentional = []
    for link in candidate.links:
        if link.target in intentional:
            continue
        target = store.resolve(path, link, candidate)
        if not target:
            historical = PurePosixPath(path).name == "log.md"
            add("link.historical" if historical else "link.target", "info" if historical else "error", f"Link target does not exist or is ambiguous: {link.target}", link.line + offset)
        elif link.fragment:
            target_note = candidate if target == path else store.notes.get(target)
            if target_note and link.fragment not in target_note.anchors:
                add("link.anchor", "error", f"Section #{link.fragment} does not exist in {target}", link.line + offset)
    # Cached link information also detects a removed heading referenced elsewhere.
    previous = store.notes.get(path)
    removed = previous.anchors - candidate.anchors if previous else set()
    if removed:
        for origin, note in store.notes.items():
            if origin == path:
                continue
            for link in note.links:
                if link.fragment in removed and store.resolve(origin, link) == path:
                    add("link.inbound", "error", f"This edit removes #{link.fragment}, linked from {origin}")
    return _result(content, original, findings)


def _result(content, original, findings):
    return {"content": content, "diagnostics": [asdict(f) for f in findings],
            "errors": sum(f.severity == "error" for f in findings),
            "warnings": sum(f.severity == "warning" for f in findings), "changed": content != original}
