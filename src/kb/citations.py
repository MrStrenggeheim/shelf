"""Page-local sources and Markdown citation references."""

from dataclasses import dataclass
from hashlib import sha256
from html import escape
import re


@dataclass(frozen=True)
class Source:
    key: str | None
    title: str
    resource: str
    notes: str


@dataclass(frozen=True)
class Reference:
    key: str
    titled: bool
    line: int


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def normalize_sources(value) -> list[Source]:
    """Keep declaration order and duplicate keys so validation can report them."""
    if isinstance(value, dict):
        entries = value.items()
    else:
        rows = value if isinstance(value, list) else [value]
        entries = ((row.get("id") if isinstance(row, dict) else None, row) for row in rows)
    sources = []
    for key, row in entries:
        key = str(key).strip() if isinstance(key, (str, int)) else None
        if isinstance(row, str):
            sources.append(Source(key or None, "", row.strip(), ""))
        elif isinstance(row, dict):
            sources.append(Source(key or None, _text(row.get("title")), _text(row.get("resource")), _text(row.get("notes"))))
    return sources


_CITATION = re.compile(r"\[(@@?)([\w][\w.:/-]*)\]")


def citation_inline(state, silent):
    if state.linkLevel or state.src[state.pos] != "[":
        return False
    match = _CITATION.match(state.src, state.pos, state.posMax)
    if not match:
        return False
    if not silent:
        token = state.push("citation", "", 0)
        token.content = match[0]
        previous, line = getattr(state, "_citation_position", (0, 0))
        line += state.src.count("\n", previous, state.pos)
        state._citation_position = (state.pos, line)
        token.meta.update(key=match[2], titled=match[1] == "@@", line=line)
    state.pos = match.end()
    return True


def citation_plugin(md):
    md.inline.ruler.after("link", "citation", citation_inline)
    md.renderer.rules["citation"] = lambda tokens, idx, options, env: escape(tokens[idx].content)


def collect_references(body: str) -> list[Reference]:
    """Return each citation with a one-based Markdown body line."""
    from .documents import markdown

    references = []
    if "[@" not in body:
        return references
    for block in markdown().parse(body):
        line = block.map[0] + 1 if block.map else 1
        for token in block.children or []:
            if token.type == "citation":
                references.append(Reference(token.meta["key"], token.meta["titled"], line + token.meta["line"]))
    return references


class Bibliography:
    def __init__(self, path, value):
        # A colon cannot occur in a Markdown heading slug. Scope targets by note for split views.
        self.prefix = "kb-source:" + sha256(path.encode()).hexdigest()[:16]
        self.sources = normalize_sources(value)
        self.by_key = {}
        for source in self.sources:
            if source.key:
                self.by_key.setdefault(source.key, source)
        self.numbers = {}

    def citation(self, tokens, idx, options, env):
        token = tokens[idx]
        key = token.meta["key"]
        source = self.by_key.get(key)
        if source is None:
            return escape(token.content)
        number = self.numbers.setdefault(key, len(self.numbers) + 1)
        title = escape(source.title or source.resource or key)
        label = f"{title} [{number}]" if token.meta["titled"] and source.title else f"[{number}]"
        return f'<a class="kb-citation" href="#{self.prefix}-{number}" title="{title}">{label}</a>'

    @staticmethod
    def _entry(source):
        resource = escape(source.resource)
        label = escape(source.title or source.resource or source.key or "")
        if re.match(r"^https?://[^/\s]+", source.resource, re.I):
            label = f'<a href="{resource}" rel="noopener noreferrer">{label}</a>'
        if source.title and source.resource and source.title != source.resource:
            label += f' <code class="source-resource">{resource}</code>'
        if source.notes:
            label += f'<div class="source-notes">{escape(source.notes)}</div>'
        return label

    def html(self):
        if not self.sources:
            return ""
        parts = [f'<details class="sources-panel"><summary>Sources ({len(self.sources)})</summary>']
        if self.numbers:
            parts.append("<ol>")
            for key, number in self.numbers.items():
                parts.append(f'<li id="{self.prefix}-{number}">{self._entry(self.by_key[key])}</li>')
            parts.append("</ol>")
        uncited = [s for s in self.sources if s.key not in self.numbers or self.by_key[s.key] is not s]
        if uncited:
            parts.append("<p><strong>Further reading</strong></p><ul>")
            parts.extend(f"<li>{self._entry(source)}</li>" for source in uncited)
            parts.append("</ul>")
        return "".join(parts) + "</details>"
