"""TeX survives Markdown parsing, sanitization and preview without touching code."""

import pytest

from kb.documents import links
from kb.render import render
from test_knowledge import store, client, source


@pytest.mark.parametrize('expression,kind', [
    (r'$x_i^2 + \frac{1}{2}$', 'inline'),
    (r'\(x_i^2 + \frac{1}{2}\)', 'inline'),
    ('$$\nx_i^2 + \\frac{1}{2}\n$$', 'display'),
    ('\\[\nx_i^2 + \\frac{1}{2}\n\\]', 'display'),
    ('```math\nx_i^2 + \\frac{1}{2}\n```', 'display'),
    (r'Within text $$x^2$$ and more.', 'display'),
])
def test_supported_math_preserves_tex(store, expression, kind):
    result = render(store, 'math.md', source(body=expression))
    assert f'class="math {kind}"' in result['html']
    assert 'x' in result['html']
    if 'frac' in expression:
        assert r'\frac{1}{2}' in result['html']
        assert 'x_i^2' in result['html']


def test_bracket_block_interrupts_paragraph_and_respects_container(store):
    body = 'Compute\n\\[\na_1 + b_2\n\\]\nThen continue.\n\n> \\[\n> c^2\n> \\]\n'
    html = render(store, 'math.md', source(body=body))['html']
    assert html.count('class="math display"') == 2
    assert 'a_1 + b_2' in html and 'c^2' in html
    assert 'Then continue.' in html


def test_code_currency_and_escaped_delimiters_stay_literal(store):
    body = r'Code `$x_i$` and `\(a\)`; price \$5 or $10 and $20.' + '\n\n```python\nvalue = "$a$"\n\\[b\\]\n```\n\n    \\[c\\]\n'
    html = render(store, 'math.md', source(body=body))['html']
    assert 'class="math ' not in html
    assert '$x_i$' in html and r'\(a\)' in html and '$10 and $20' in html


def test_math_cannot_inject_html_and_is_not_interpreted_as_links(store):
    body = r'\(x_{[label](missing.md)} + <img src=x onerror=alert(1)>\)'
    html = render(store, 'math.md', source(body=body))['html']
    assert '<img' not in html
    assert '&lt;img' in html
    assert links(body) == []


def test_preview_and_reader_share_math_parser(client):
    path = 'one.md'
    note = client.get('/api/note', params={'path': path}).json()
    content = source('One', '## Detail\n\n' + r'Inline \(\alpha_i\) and $x^2$.' + '\n\n$$\n\\sum_i x_i\n$$\n')
    saved = client.post('/api/note', json={'path': path, 'content': content, 'checksum': note['checksum']})
    assert saved.status_code == 200
    preview = client.post('/api/preview', json={'path': path, 'content': content}).json()
    assert saved.json()['html'] == preview['html']
    assert preview['html'].count('class="math ') == 3
