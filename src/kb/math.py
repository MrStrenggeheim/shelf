"""Preserve TeX through Markdown parsing; the browser typesets these tokens."""

from html import escape

from mdit_py_plugins.dollarmath import dollarmath_plugin
from mdit_py_plugins.utils import is_code_block


def brackets_inline(state, silent):
    opening = state.src[state.pos:state.pos + 2]
    if opening not in {r"\(", r"\["}:
        return False
    closing = r"\)" if opening == r"\(" else r"\]"
    end = state.src.find(closing, state.pos + 2)
    while end != -1:
        back = end - 1
        while back >= 0 and state.src[back] == "\\":
            back -= 1
        if (end - back - 1) % 2 == 0:
            break
        end = state.src.find(closing, end + 2)
    if end == -1:
        return False
    if not silent:
        token = state.push("math_inline" if opening == r"\(" else "math_inline_double", "math", 0)
        token.content = state.src[state.pos + 2:end]
        token.markup = opening
    state.pos = end + 2
    return True


def brackets_block(state, start_line, end_line, silent):
    if is_code_block(state, start_line):
        return False
    start = state.bMarks[start_line] + state.tShift[start_line]
    if not state.src.startswith(r"\[", start):
        return False
    # Require the closer to finish its line; otherwise let the inline rule
    # preserve the surrounding paragraph as well.
    for line in range(start_line, end_line):
        if line > start_line and state.sCount[line] < state.blkIndent:
            return False
        end = state.eMarks[line]
        text = state.src[state.bMarks[line]:end].rstrip()
        if text.endswith(r"\]"):
            if silent:
                return True
            token = state.push("math_block", "math", 0)
            token.block = True
            # getLines respects prefixes already consumed by quotes and lists.
            token.content = state.getLines(start_line, line + 1, state.blkIndent, False).strip()[2:-2].strip()
            token.markup = r"\["
            token.map = [start_line, line + 1]
            state.line = line + 1
            return True
    return False


def math_html(content: str, display: bool) -> str:
    tag = "div" if display else "span"
    return f'<{tag} class="math {"display" if display else "inline"}">{escape(content)}</{tag}>'


def math_plugin(md):
    md.use(dollarmath_plugin, allow_labels=False, allow_space=False, double_inline=True)
    md.inline.ruler.before("escape", "math_brackets", brackets_inline)
    md.block.ruler.before("fence", "math_brackets", brackets_block, {"alt": ["paragraph", "reference", "blockquote", "list"]})
    def render(self, tokens, idx, options, env):
        token = tokens[idx]
        # Inline display uses a span to remain valid inside a paragraph.
        if token.type == "math_inline_double":
            return '<span class="math display">' + escape(token.content) + '</span>'
        return math_html(token.content, token.type == "math_block")

    for name in ("math_inline", "math_inline_double", "math_block"):
        md.add_render_rule(name, render)
