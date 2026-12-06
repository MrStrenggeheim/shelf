"""Textbook callouts using portable blockquote markers and ordinary Markdown bodies."""

import re

from markdown_it.token import Token


LABELS = {
    "definition": "Definition",
    "theorem": "Theorem",
    "algorithm": "Algorithm",
    "example": "Example",
    "remark": "Remark",
    "proof": "Proof",
}
MARKER = re.compile(r"^\[!(DEFINITION|THEOREM|EXAMPLE|ALGORITHM|REMARK|PROOF)\](?:[ \t]+([^\n]*))?(?:\n|$)", re.I)


def _tag(name, tag, nesting, classes=""):
    token = Token(name, tag, nesting)
    token.block = tag in {"section", "div", "details", "summary"}
    if classes:
        token.attrSet("class", classes)
    return token


def _inline(content):
    token = Token("inline", "", 0)
    token.content = content
    token.children = []
    return token


def callout_blocks(state):
    result, quotes = [], []
    index = 0
    while index < len(state.tokens):
        token = state.tokens[index]
        if token.type == "blockquote_open":
            paragraph = state.tokens[index + 1:index + 4]
            match = (MARKER.match(paragraph[1].content)
                     if len(paragraph) == 3 and [item.type for item in paragraph]
                     == ["paragraph_open", "inline", "paragraph_close"] else None)
            quotes.append("")
            if match:
                kind, title = match.group(1).lower(), (match.group(2) or "").strip()
                container = "details" if kind == "proof" else "section"
                header = "summary" if kind == "proof" else "div"
                quotes[-1] = container
                result.extend([
                    _tag("callout_open", container, 1, f"callout callout-{kind}"),
                    _tag("callout_header_open", header, 1, "callout-header"),
                ])
                if title:
                    title_token = _inline(title)
                    if paragraph[1].map:
                        title_token.map = [paragraph[1].map[0], paragraph[1].map[0] + 1]
                    result.extend([
                        _tag("callout_title_open", "span", 1, "callout-title"),
                        title_token,
                        _tag("callout_title_close", "span", -1),
                    ])
                result.extend([
                    _tag("callout_label_open", "span", 1, "callout-label"),
                    _inline(LABELS[kind]),
                    _tag("callout_label_close", "span", -1),
                    _tag("callout_header_close", header, -1),
                    _tag("callout_body_open", "div", 1, "callout-body"),
                ])
                # A blank quote line after the marker is optional.
                rest = paragraph[1].content[match.end():]
                if rest:
                    paragraph[1].content = rest
                    for item in paragraph[:2]:
                        if item.map:
                            item.map = [item.map[0] + 1, item.map[1]]
                    result.extend(paragraph)
                index += 4
                continue
        elif token.type == "blockquote_close":
            container = quotes.pop()
            if container:
                result.extend([
                    _tag("callout_body_close", "div", -1),
                    _tag("callout_close", container, -1),
                ])
                index += 1
                continue
        result.append(token)
        index += 1
    state.tokens = result


def callout_plugin(md):
    md.core.ruler.after("block", "textbook_callouts", callout_blocks)
