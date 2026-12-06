import re

from kb.citations import Reference, collect_references, normalize_sources
from kb.render import render
from test_knowledge import client, source, store


def cited_page(sources, body):
    return source(body=body).replace("status: stable\n", f"status: stable\nsources:\n{sources}\n")


def test_shared_api_html_numbers_first_use_and_preserves_metadata(client):
    content = cited_page(
        "  other: Unpublished memo\n"
        "  archive: Shelf 4, box 8\n"
        "  manual: {title: Field manual, resource: https://example.com/manual, notes: See chapter 2}",
        "Evidence [@@manual], [@archive], and again [@manual].",
    )
    request = {"path": "new.md", "content": content}
    preview = client.post("/api/preview", json=request)
    saved = client.post("/api/note", json=request)
    read = client.get("/api/note", params={"path": "new.md"})
    assert preview.status_code == saved.status_code == read.status_code == 200
    html = preview.json()["html"]
    assert saved.json()["html"] == read.json()["html"] == html
    assert read.json()["metadata"]["sources"]["other"] == "Unpublished memo"
    anchors = re.findall(r'<a class="kb-citation" href="#([^"]+)" title="([^"]+)">([^<]+)</a>', html)
    assert [(title, label) for _, title, label in anchors] == [
        ("Field manual", "Field manual [1]"), ("Shelf 4, box 8", "[2]"), ("Field manual", "[1]")
    ]
    first, second, repeated = (target for target, _, _ in anchors)
    assert first == repeated and first != second
    assert html.count(f'id="{first}"') == html.count(f'id="{second}"') == 1
    assert html.index(f'id="{first}"') < html.index(f'id="{second}"') < html.index("Further reading")
    assert '<details class="sources-panel"><summary>Sources (3)</summary>' in html
    assert '<a href="https://example.com/manual"' in html
    assert '<div class="source-notes">See chapter 2</div>' in html
    assert "<ul><li>Unpublished memo</li></ul>" in html


def test_legacy_sources_keep_unkeyed_entries_and_escape_metadata(store):
    content = cited_page(
        '  - {id: record, title: \'"<img> & log\', resource: "javascript:alert(1)", notes: "<script>x</script>"}\n'
        '  - {title: Archive, resource: Box 4}\n'
        '  - Loose leaf copy',
        "[@@record] [@missing]",
    )
    html = render(store, "legacy.md", content)["html"]
    assert 'href="javascript:' not in html and "<script>" not in html and "<img" not in html
    assert "&lt;img&gt; &amp; log [1]" in html and "&lt;script&gt;x&lt;/script&gt;" in html
    assert "javascript:alert(1)" in html and "[@missing]" in html
    assert 'Archive <code class="source-resource">Box 4</code>' in html and "<li>Loose leaf copy</li>" in html
    other = render(store, "second.md", content)["html"]
    assert re.findall('href="#([^"]+)"', html) != re.findall('href="#([^"]+)"', other)


def test_collection_respects_markdown_context_and_body_lines():
    body = (
        "First **[@one]**\nthen [@@two].\n\n"
        "`[@inline]` and \\[@escaped] plus [link](https://example.test/[@destination]).\n\n"
        "~~~markdown\n[@fenced]\n~~~\n\n"
        "    [@indented]\n\n"
        "> [!REMARK] Title [@one]\n>\n> Body [@three].\n\n"
        "- [x] [@one]\n  [@@two]\n"
    )
    assert collect_references(body) == [
        Reference("one", False, 1), Reference("two", True, 2),
        Reference("one", False, 12), Reference("three", False, 14),
        Reference("one", False, 16), Reference("two", True, 17),
    ]


def test_normalization_keeps_duplicate_ids_and_explicit_titles():
    rows = normalize_sources([{"id": "copy", "resource": "Box 1"}, {"id": "copy", "title": "Scan"}, "Loose print"])
    assert [(s.key, s.title, s.resource) for s in rows] == [
        ("copy", "", "Box 1"), ("copy", "Scan", ""), (None, "", "Loose print")
    ]
