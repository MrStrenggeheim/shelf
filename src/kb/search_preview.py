"""Bounded search context using the reader's Markdown parser and sanitizer."""

from html import escape
from html.parser import HTMLParser
import re

from .documents import markdown
from .render import render
from .store import Store


STOPWORDS = frozenset("a an and are as at be by for from how i in is it of on or that the this to was what when where which who why with".split())
URL = re.compile(r"(?:https?://|mailto:|www\.)\S+", re.I)
PREVIEW_SIZE = 1800
MAX_BLOCK_SIZE = 6000


def query_pattern(query: str) -> re.Pattern | None:
    terms = []
    for match in re.finditer(r'"([^"]+)"|\S+', query[:1000]):
        term = (match.group(1) or match.group()).strip('".,;:!?()[]{}')
        if term and term.lower() not in STOPWORDS and len(term) > 1:
            terms.append(term)
    if not terms:
        return None
    return re.compile(r"(?<!\w)(?:" + "|".join(re.escape(t) for t in sorted(set(terms), key=len, reverse=True)) + r")(?!\w)", re.I)


def _plain_window(text: str, pattern: re.Pattern | None) -> str:
    """Only used for parser-confirmed plain prose, never Markdown or TeX."""
    match = pattern.search(text) if pattern else None
    start = max(0, (match.start() if match else 0) - PREVIEW_SIZE // 3)
    if start:
        boundary = text.find(" ", start)
        start = boundary + 1 if boundary != -1 else start
    end = min(len(text), start + PREVIEW_SIZE)
    if end < len(text):
        boundary = text.rfind(" ", start, end)
        end = boundary if boundary > start else end
    return ("… " if start else "") + text[start:end].strip() + (" …" if end < len(text) else "")


def select_context(source: str, pattern: re.Pattern | None) -> str:
    # Source maps keep fences, tables, lists and display math indivisible.
    parser = markdown()
    lines = source.splitlines(keepends=True)
    blocks = []
    for token in parser.parse(source):
        if token.level != 0 or not token.map:
            continue
        start, end = token.map
        block = "".join(lines[start:end]).strip()
        if not block:
            continue
        if len(block) > PREVIEW_SIZE and token.type == "paragraph_open":
            inline = parser.parse(block)
            children = next((t.children for t in inline if t.type == "inline"), []) or []
            if all(t.type in {"text", "softbreak"} for t in children) and not re.search(r"[$\\`<\[\]*_]", block):
                block = _plain_window(block, pattern)
        # Oversized atomic blocks are omitted whole, never cut inside TeX/code.
        if len(block) <= MAX_BLOCK_SIZE:
            blocks.append(block)
    if not blocks:
        return ""
    anchor = max(range(len(blocks)), key=lambda i: len(pattern.findall(blocks[i])) if pattern else 0)
    first = last = anchor
    size = len(blocks[anchor])
    # Keep a contiguous neighborhood, preferring the following explanation.
    while size < PREVIEW_SIZE:
        choices = [i for i in (last + 1, first - 1) if 0 <= i < len(blocks)]
        chosen = next((i for i in choices if size + len(blocks[i]) + 2 <= PREVIEW_SIZE), None)
        if chosen is None:
            break
        size += len(blocks[chosen]) + 2
        first, last = min(first, chosen), max(last, chosen)
    return "\n\n".join(blocks[first:last + 1])


class _Highlight(HTMLParser):
    """Touch text nodes only, after the shared renderer has sanitized HTML."""

    def __init__(self, pattern):
        super().__init__(convert_charrefs=True)
        self.pattern = pattern
        self.stack = []
        self.html = []
        self.text = []

    def handle_starttag(self, tag, attrs):
        self.html.append(self.get_starttag_text())
        classes = dict(attrs).get("class", "") or ""
        protected = tag in {"code", "pre"} or "math" in classes.split()
        if tag not in {"br", "hr", "img", "input", "wbr"}:
            self.stack.append((tag, protected))
        if tag in {"p", "div", "br", "tr", "li", "pre"}:
            self.text.append(" ")

    def handle_startendtag(self, tag, attrs):
        self.html.append(self.get_starttag_text())

    def handle_endtag(self, tag):
        self.html.append(f"</{tag}>")
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break
        self.text.append(" " if tag in {"p", "div", "tr", "li", "pre", "td", "th"} else "")

    def handle_data(self, data):
        self.text.append(data)
        if not self.pattern or any(protected for _, protected in self.stack):
            self.html.append(escape(data))
            return
        urls = list(URL.finditer(data))
        start = 0
        for match in self.pattern.finditer(data):
            if any(match.start() < url.end() and match.end() > url.start() for url in urls):
                continue
            self.html.extend((escape(data[start:match.start()]), "<mark>", escape(match.group()), "</mark>"))
            start = match.end()
        self.html.append(escape(data[start:]))


def search_preview(store: Store, path: str, context: str, query: str) -> dict[str, str]:
    pattern = query_pattern(query)
    selected = select_context(context, pattern)
    if not selected:
        description = store.notes[path].metadata.get("description", "")
        selected = select_context(description, pattern) if isinstance(description, str) else ""
    highlighted = _Highlight(pattern)
    highlighted.feed(render(store, path, selected)["html"])
    highlighted.close()
    return {"snippet": " ".join("".join(highlighted.text).split()), "snippet_html": "".join(highlighted.html)}
