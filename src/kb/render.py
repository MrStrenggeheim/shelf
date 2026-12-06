"""One sanitized Markdown renderer for reading and preview."""

import re
from urllib.parse import quote, unquote, urlsplit

import bleach
from markdown_it.token import Token

from .citations import Bibliography
from .documents import Link, heading_tokens, markdown, mermaid_fence
from .store import Store, parse_note


def note_url(path: str, fragment: str = "", base_path: str = "") -> str:
    return base_path + "/notes/" + quote(path.removesuffix(".md"), safe="/") + ("#" + quote(fragment, safe="-") if fragment else "")


def render(store: Store, path: str, content: str) -> dict:
    base_path = store.config.base_path
    candidate = parse_note(path, content)
    bibliography = Bibliography(path, candidate.metadata.get("sources"))
    parser = markdown()
    parser.renderer.rules["citation"] = bibliography.citation
    parser.renderer.rules["fence"] = mermaid_fence
    # Support portable disclosures without allowing arbitrary authored HTML.
    def disclosure_html(tokens, idx, options, env):
        content = tokens[idx].content
        # The task-list plugin emits this fixed, disabled checkbox as inline HTML.
        if tokens[idx].type == "html_inline" and re.fullmatch(
            r'<input class="task-list-item-checkbox" (?:checked="checked" )?disabled="disabled" type="checkbox">', content
        ):
            return content
        return bleach.clean(content, tags={"details", "summary"}, attributes={}, strip=False)
    parser.renderer.rules["html_block"] = disclosure_html
    parser.renderer.rules["html_inline"] = disclosure_html
    tokens, toc = heading_tokens(candidate.body)
    for token in tokens:
        if not token.children:
            continue
        expanded = []
        for child in token.children:
            if child.type == "text" and "[[" in child.content:
                start = 0
                for match in re.finditer(r"\[\[([^\]]+)\]\]", child.content):
                    if match.start() > start:
                        text = Token("text", "", 0); text.content = child.content[start:match.start()]; expanded.append(text)
                    raw, _, label = match.group(1).partition("|")
                    target, _, fragment = raw.partition("#")
                    resolved = store.resolve(path, Link(target, fragment, True), candidate)
                    opening = Token("link_open", "a", 1)
                    opening.attrSet("href", note_url(resolved, fragment, base_path) if resolved else "#")
                    text = Token("text", "", 0); text.content = label or target
                    expanded.extend([opening, text, Token("link_close", "a", -1)])
                    start = match.end()
                if start:
                    text = Token("text", "", 0); text.content = child.content[start:]; expanded.append(text)
                else:
                    expanded.append(child)
            else:
                expanded.append(child)
        token.children = expanded
        for child in expanded:
            if child.type not in {"link_open", "image"}:
                continue
            attr = "href" if child.type == "link_open" else "src"
            href = child.attrGet(attr) or ""
            if href.startswith(base_path + "/notes/"):
                continue
            if base_path and href.startswith("/notes/"):
                child.attrSet(attr, base_path + href)
                continue
            parsed = urlsplit(href)
            if parsed.scheme or parsed.netloc or not parsed.path:
                if child.type == "link_open" and parsed.scheme:
                    child.attrSet("rel", "noopener noreferrer")
                continue
            resolved = store.resolve(path, Link(unquote(parsed.path), unquote(parsed.fragment)), candidate)
            if resolved:
                child.attrSet(attr, note_url(resolved, unquote(parsed.fragment), base_path) if resolved.endswith(".md") else base_path + "/api/asset?path=" + quote(resolved, safe=""))
    html = parser.renderer.render(tokens, parser.options, {}) + bibliography.html()
    tags = set(bleach.sanitizer.ALLOWED_TAGS) | {"p", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "br", "pre", "div", "span", "sup", "sub", "table", "thead", "tbody", "tr", "th", "td", "del", "img", "input", "section", "label", "details", "summary"}
    attrs = {"*": ["id", "class"], "a": ["href", "title", "rel"], "img": ["src", "alt", "title"], "input": ["type", "checked", "disabled"], "th": ["align"], "td": ["align"]}
    return {"html": bleach.clean(html, tags=tags, attributes=attrs, protocols={"http", "https", "mailto"}, strip=True), "toc": toc}
