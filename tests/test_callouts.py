"""Callouts share Markdown, math, links and validation with ordinary paragraphs."""

import pytest

from kb.checks import check
from kb.documents import heading_tokens, links, markdown
from kb.render import render
from test_knowledge import client, source, store


@pytest.mark.parametrize("kind", ["definition", "theorem", "example", "algorithm", "remark"])
def test_named_callouts_keep_header_separate_and_parse_body(store, kind):
    body = f'> [!{kind.upper()}] **Gradient**\n>\n> Body with \\(x_i\\) and [evidence](one.md#detail).\n>\n> - First item\n> - Second item\n'
    html = render(store, 'new.md', source(body=body))['html']
    assert f'<section class="callout callout-{kind}">' in html
    assert f'<span class="callout-label">{kind.title()}</span>' in html
    assert '<span class="callout-title"><strong>Gradient</strong></span>' in html
    assert '<div class="callout-body">' in html
    assert '<span class="math inline">x_i</span>' in html
    assert 'href="/notes/one#detail"' in html and '<li>First item</li>' in html
    assert '[!' not in html
    assert check(store, 'new.md', source(body=body))['errors'] == 0


def test_callouts_accept_no_title_or_no_blank_line_and_keep_source_lines(store):
    body = '> [!REMARK]\n> A brief note.\n\n> [!EXAMPLE] [Reference](one.md#detail)\n>\n> A second paragraph.\n'
    html = render(store, 'new.md', source(body=body))['html']
    assert html.count('class="callout-title"') == 1
    assert '<p>A brief note.</p>' in html and '<p>A second paragraph.</p>' in html
    assert 'href="/notes/one#detail"' in html
    tokens = markdown().parse(body)
    paragraph = next(t for t in tokens if t.type == 'inline' and t.content == 'A brief note.')
    assert paragraph.map[0] == 1


def test_nested_quotes_math_and_headings_keep_structure(store):
    body = r'''> [!DEFINITION] Gradient
>
> \[
> \nabla L = \begin{pmatrix} x \\ y \end{pmatrix}
> \]
>
> > [!PROOF] Two parameters
> >
> > \(x=2\).
>
> ## Local heading
>
> > An ordinary quotation.

After the box.
'''
    html = render(store, 'new.md', source(body=body))['html']
    assert html.count('<section class="callout ') == 1
    assert html.count('</section>') == 1
    assert '<details class="callout callout-proof">' in html
    assert html.count('</details>') == 1
    assert '<blockquote>' in html and '<p>After the box.</p>' in html
    assert '<div class="math display">\n' not in html
    assert r'\nabla L = \begin{pmatrix} x \\ y \end{pmatrix}' in html
    assert '&gt; \\' not in html
    assert heading_tokens(body)[1] == [{'id': 'local-heading', 'title': 'Local heading', 'level': 2}]


@pytest.mark.parametrize("marker", ["UNKNOWN", "APPROXIMATION"])
def test_unknown_markers_code_and_later_marker_lines_remain_ordinary(store, marker):
    body = f'> [!{marker}] Title\n> A quotation.\n\n> Quoted first.\n> [!DEFINITION] Later.\n\n```md\n> [!EXAMPLE] Literal\n```\n'
    html = render(store, 'new.md', source(body=body))['html']
    assert 'class="callout' not in html
    assert html.count('<blockquote>') == 2
    assert f'[!{marker}]' in html and '[!DEFINITION]' in html
    assert '<code class="language-md">&gt; [!EXAMPLE] Literal' in html


def test_callout_titles_and_bodies_still_use_sanitization_and_link_checks(store):
    body = '> [!EXAMPLE] <img src=x onerror=alert(1)>\n>\n> [missing](absent.md)\n>\n> <script>alert(1)</script>\n'
    html = render(store, 'new.md', source(body=body))['html']
    assert '<img' not in html and '<script' not in html
    assert '&lt;img' in html and '&lt;script' in html
    assert links(body)[0].target == 'absent.md'
    assert any(d['rule'] == 'link.target' for d in check(store, 'new.md', source(body=body))['diagnostics'])


def test_read_and_preview_share_callout_markup(client):
    content = source(body='> [!EXAMPLE] Small step\n>\n> \\(L(a+h)\\).\n')
    content += '\n> [!PROOF] Small step\n>\n> Start from the definition.\n'
    note = client.get('/api/note', params={'path': 'one.md'}).json()
    # Retain the anchor referenced by the other fixture page.
    content += '\n## Detail\n\nExisting anchor.\n'
    saved = client.post('/api/note', json={'path': 'one.md', 'content': content, 'checksum': note['checksum']})
    assert saved.status_code == 200
    preview = client.post('/api/preview', json={'path': 'one.md', 'content': content})
    assert saved.json()['html'] == preview.json()['html']
    assert 'class="callout callout-example"' in preview.json()['html']
    assert '<details class="callout callout-proof">' in preview.json()['html']


def test_proof_has_a_closed_summary_and_separate_paragraphs_and_equations(store):
    body = '> [!PROOF] Taylor expansion\n>\n> Start from the derivative definition.\n>\n> \\[\n> r(h)/h \\longrightarrow 0.\n> \\]\n>\n> Now take absolute values; see [the detail](one.md#detail).\n'
    html = render(store, 'new.md', source(body=body))['html']
    assert '<details class="callout callout-proof">' in html
    assert '<summary class="callout-header"><span class="callout-title">Taylor expansion</span><span class="callout-label">Proof</span></summary>' in html.replace('\n', '')
    assert '<p>Start from the derivative definition.</p>' in html
    assert '<div class="math display">r(h)/h \\longrightarrow 0.</div>' in html
    assert '<p>Now take absolute values;' in html
    assert 'href="/notes/one#detail"' in html
    assert ' open' not in html and '[!PROOF]' not in html
