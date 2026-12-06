"""Parse Markdown once, using the same heading and link rules everywhere."""

from dataclasses import dataclass
from html import escape
import re
import unicodedata
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt
from mdit_py_plugins.footnote import footnote_plugin
from mdit_py_plugins.tasklists import tasklists_plugin
import yaml

from .math import math_plugin
from .callouts import callout_plugin
from .citations import citation_plugin


class MetadataLoader(yaml.SafeLoader):
    pass


def _mapping(loader, node, deep=False):
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in result:
            raise ValueError(f"Duplicate metadata key: {key}")
        result[key] = loader.construct_object(value_node, deep=deep)
    return result


MetadataLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _mapping)


def markdown() -> MarkdownIt:
    return (MarkdownIt("commonmark", {"html": True})
            .enable("table").use(footnote_plugin).use(tasklists_plugin).use(math_plugin).use(callout_plugin).use(citation_plugin))


def split_source(content: str) -> tuple[dict, str, int]:
    if not content.startswith("---\n"):
        return {}, content, 0
    match = re.search(r"^---\s*$", content[4:], re.MULTILINE)
    if match is None:
        raise ValueError("Metadata block has no closing ---")
    end = 4 + match.start()
    meta = yaml.load(content[4:end], Loader=MetadataLoader) or {}
    if not isinstance(meta, dict):
        raise ValueError("Metadata must be a YAML mapping")
    if any(not isinstance(key, str) for key in meta):
        raise ValueError("Metadata keys must be strings")
    body_start = 4 + match.end()
    return meta, content[body_start:].lstrip("\n"), content[:body_start].count("\n") + 1


def slug(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).lower().strip()
    text = re.sub(r"[^\w\s-]", "", text, flags=re.UNICODE)
    return re.sub(r"[\s_]+", "-", text).strip("-") or "section"


def heading_tokens(body: str):
    tokens = markdown().parse(body)
    toc, counts = [], {}
    for i, token in enumerate(tokens):
        if token.type == "heading_open":
            inline = tokens[i + 1]
            text = "".join(t.content for t in (inline.children or []) if t.type not in {"html_inline", "footnote_ref"})
            base = slug(text)
            count = counts.get(base, 0)
            counts[base] = count + 1
            identifier = f"{base}-{count}" if count else base
            token.attrSet("id", identifier)
            toc.append({"id": identifier, "title": text, "level": int(token.tag[1:])})
    return tokens, toc


@dataclass(frozen=True)
class Link:
    target: str
    fragment: str = ""
    wiki: bool = False
    line: int = 1


def links(body: str) -> list[Link]:
    result = []
    for token in markdown().parse(body):
        if token.type != "inline":
            continue
        line = token.map[0] + 1 if token.map else 1
        for child in token.children or []:
            if child.type in {"link_open", "image"}:
                target = child.attrGet("href") or child.attrGet("src") or ""
                parsed = urlsplit(target)
                if not parsed.scheme and not parsed.netloc:
                    result.append(Link(unquote(parsed.path), unquote(parsed.fragment), False, line))
            elif child.type == "text":
                for match in re.finditer(r"\[\[([^\]]+)\]\]", child.content):
                    target = match.group(1).split("|", 1)[0]
                    name, _, fragment = target.partition("#")
                    result.append(Link(name, fragment, True, line))
    return result


def mermaid_fence(tokens, idx, options, env):
    token = tokens[idx]
    if token.info.strip() == "mermaid":
        return f'<pre class="mermaid">{escape(token.content)}</pre>\n'
    if token.info.strip() == "math":
        from .math import math_html
        return math_html(token.content, True) + "\n"
    return f'<pre><code class="language-{escape(token.info.strip().split()[0] if token.info.strip() else "text", quote=True)}">{escape(token.content)}</code></pre>\n'
