"""Measure prose components using the same Markdown parser as the reader."""

from dataclasses import dataclass, field

from .config import Config
from .documents import markdown


@dataclass
class Component:
    kind: str
    line: int | None
    text: list[str] = field(default_factory=list)


def density_warnings(body: str, config: Config):
    limits = {
        "paragraph": ("paragraph.words", "Paragraph", config.paragraph_words, "Split it into short paragraphs or structured components."),
        "list_item": ("list-item.words", "List item", config.list_item_words, "Keep one concise point; split details into child items or a linked page."),
        "table_cell": ("table-cell.words", "Table cell", config.table_cell_words, "Use a short value or label; move explanation outside the cell."),
    }
    kinds = {"paragraph": "paragraph", "list_item": "list_item", "th": "table_cell", "td": "table_cell"}
    stack: list[Component] = []
    for token in markdown().parse(body):
        name = token.type.removesuffix("_open").removesuffix("_close")
        if name in kinds and token.nesting == 1:
            stack.append(Component(kinds[name], token.map[0] + 1 if token.map else None))
        elif name in kinds and token.nesting == -1:
            component = stack.pop()
            # Inline text belongs to the nearest list item/cell, so their paragraphs do not produce duplicate warnings.
            words = sum(any(char.isalnum() for char in word) for word in " ".join(component.text).split())
            rule, label, limit, advice = limits[component.kind]
            if words > limit:
                yield rule, f"{label} has {words} prose words; soft limit is {limit}. {advice}", component.line
        elif token.type == "inline" and stack:
            owner = next((component for component in reversed(stack) if component.kind != "paragraph"), stack[-1])
            if owner.line is None and token.map:
                owner.line = token.map[0] + 1
            # Destinations, markup, code, images and math are not prose words; link labels and emphasis text are.
            owner.text.append("".join(child.content if child.type == "text" else " "
                                      if child.type in {"code_inline", "softbreak", "hardbreak", "image", "footnote_ref"}
                                      or child.type.startswith("math_") else ""
                                      for child in token.children or []))
