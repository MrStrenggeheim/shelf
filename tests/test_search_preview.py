"""Search previews use local fixtures and never contact Basic Memory."""

from dataclasses import replace
from html.parser import HTMLParser

from fastapi.testclient import TestClient
import pytest

from kb.config import Config
from kb.search_preview import search_preview
from kb.server import create_app
from kb.store import Store


@pytest.fixture
def store(tmp_path):
    root = tmp_path / "knowledge"
    root.mkdir()
    (root / "one.md").write_text("---\ntitle: One\ntype: research\nstatus: stable\ntags: [evidence]\ndescription: Fallback **evidence**.\n---\n\n# One\n\nUnrelated page body.\n")
    return Store(Config(root=root, data=tmp_path / "state"))


def preview(store, source, query="evidence"):
    return search_preview(store, "one.md", source, query)["snippet_html"]


class Elements(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags = []
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))


def test_markdown_and_literal_highlights(store):
    html = preview(store, "# Evidence\n\nThe **EVIDENCE** is *clear*. No evidences here.")
    assert '<strong><mark>EVIDENCE</mark></strong>' in html
    assert '<h1 id="evidence"><mark>Evidence</mark></h1>' in html
    assert "<em>clear</em>" in html
    assert "No evidences here." in html


def test_phrases_stopwords_and_regex_characters(store):
    html = preview(store, 'The C++ evidence supports a HYBRID SEARCH, and hybrid systems.', 'the "hybrid search" C++')
    assert '<mark>HYBRID SEARCH</mark>' in html
    assert '<mark>C++</mark>' in html
    assert '<mark>The</mark>' not in html
    assert '<mark>hybrid</mark> systems' not in html
    assert "<mark>" not in preview(store, "The evidence is here.", "the is a")


@pytest.mark.parametrize("source, expected", [
    (r"Evidence $x_{evidence} + y$ here.", '<span class="math inline">x_{evidence} + y</span>'),
    (r"Evidence \(x_{evidence}\) here.", '<span class="math inline">x_{evidence}</span>'),
    ("Evidence\n\n$$\nx_{evidence} = y\n$$", '<div class="math display">'),
    ("Evidence\n\n\\[\nx_{evidence} = y\n\\]", '<div class="math display">'),
    ("Evidence `evidence <tag>` here.", '<code>evidence &lt;tag&gt;</code>'),
    ("Evidence\n\n```python\nevidence = '<unsafe>'\n```", '<code class="language-python">'),
    ("Evidence\n\n```math\nx_{evidence} = y\n```", '<div class="math display">'),
    ("Evidence\n\n```mermaid\ngraph LR\n evidence --> B\n```", '<pre class="mermaid">'),
])
def test_code_and_math_are_not_highlighted(store, source, expected):
    html = preview(store, source)
    assert expected in html
    assert html.count("<mark>") == 1
    assert "<mark>Evidence</mark>" in html


def test_urls_and_attributes_are_not_highlighted(store):
    html = preview(store, 'Evidence [evidence](https://evidence.example "evidence") https://evidence.example/a?evidence=1')
    assert 'href="https://evidence.example" title="evidence"' in html
    assert '<a href=' in html and '><mark>evidence</mark></a>' in html
    assert 'https://evidence.example/a?evidence=1' in html
    assert html.count('<mark>') == 2


@pytest.mark.parametrize("base_path", ["", "/knowledge"])
def test_note_links_use_shared_renderer_base_path(store, base_path):
    prefixed = Store(replace(store.config, base_path=base_path))
    html = preview(prefixed, "Evidence [one](one.md#one) and [[one.md|related]].")
    assert f'href="{base_path}/notes/one#one"' in html
    assert f'href="{base_path}/notes/one"' in html
    assert '<mark>Evidence</mark>' in html


def test_untrusted_html_and_query_remain_safe(store):
    source = '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))\n\nEvidence & <tag>safe</tag>'
    html = preview(store, source, 'evidence "<script>"')
    for tag, attrs in Elements(html).tags:
        assert tag not in {"script", "iframe", "style"}
        assert not any(name.startswith("on") for name in attrs)
        assert not any(value.startswith("javascript:") for value in attrs.values() if value)
    assert "<mark>Evidence</mark> &amp;" in html
    assert "&lt;script&gt;" in html


def test_relevant_context_is_not_first_450_characters(store):
    source = "\n\n".join(["Unrelated opening. " * 35] * 6 + ["The **evidence** answers this query.", "The surrounding explanation."])
    result = search_preview(store, "one.md", source, "evidence")
    assert '<strong><mark>evidence</mark></strong>' in result["snippet_html"]
    assert "surrounding explanation" in result["snippet"]
    assert len(result["snippet"]) < 1800
    assert "**" not in result["snippet"]


def test_long_plain_paragraph_selects_query_window(store):
    source = "Unrelated opening. " * 300 + "The evidence answers this query. " + "Later discussion. " * 100
    result = search_preview(store, "one.md", source, "evidence")
    assert '<mark>evidence</mark>' in result["snippet_html"]
    assert len(result["snippet"]) <= 1810


def test_normal_sized_math_and_table_remain_whole(store):
    equation = " + ".join(r"\frac{x_i}{y_i}" for _ in range(65))
    source = f"Evidence for the calculation.\n\n$$\n{equation}\n$$\n\n| Item | Value |\n| --- | --- |\n| Evidence | $x_i$ |"
    result = search_preview(store, "one.md", source, "evidence")
    assert equation in result["snippet_html"]
    assert '<table>' in result["snippet_html"]
    assert '<td><mark>Evidence</mark></td>' in result["snippet_html"]
    assert '<span class="math inline">x_i</span>' in result["snippet_html"]


def test_oversized_atomic_blocks_are_omitted_without_clipping(store):
    source = "Evidence remains readable.\n\n$$\n" + r"\frac{x}{y} + " * 1000 + "z\n$$\n\nFollowing explanation."
    html = preview(store, source)
    assert '<mark>Evidence</mark> remains readable.' in html
    assert "Following explanation." in html
    assert "math" not in html and r"\frac" not in html


def test_large_atomic_math_is_kept_whole_or_uses_description(store):
    equation = r"\frac{x_i}{y_i} + " * 150 + "z"
    html = preview(store, "$$\n" + equation + "\n$$")
    assert equation in html and 'class="math display"' in html
    html = preview(store, "$$\n" + equation * 10 + "\n$$")
    assert 'Fallback <strong><mark>evidence</mark></strong>.' in html
    assert 'class="math' not in html


def test_semantic_context_is_returned_without_invented_highlights(store):
    source = "A **related concept** from the returned chunk.\n\nIts useful explanation."
    result = search_preview(store, "one.md", source, "different terminology")
    assert '<strong>related concept</strong>' in result["snippet_html"]
    assert "<mark>" not in result["snippet_html"]
    assert "returned chunk" in result["snippet"]


class FakeMemory:
    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    async def search(self, query, limit):
        self.calls.append((query, limit))
        return {"result": {"results": self.rows}}

    async def wiki(self):
        pass


@pytest.mark.parametrize("context", ["Returned **evidence**.", {"text": "Returned **evidence**."}, {"content": "Returned **evidence**."}])
def test_search_endpoint_preserves_native_results(store, context):
    memory = FakeMemory([
        {"file_path": "missing.md", "matched_chunk": "Do not return this"},
        {"file_path": "one.md", "matched_chunk": context, "content": "Wrong context", "score": .93},
        {"file_path": "one.md", "matched_chunk": "Duplicate"},
    ])
    with TestClient(create_app(store.config, memory)) as client:
        response = client.get("/api/search", params={"q": "evidence", "limit": 5})
        assert response.status_code == 200
        body = response.json()
        assert body["mode"] == "hybrid" and body["available"]
        assert memory.calls == [("evidence", 5)]
        assert len(body["results"]) == 1
        result = body["results"][0]
        assert result["path"] == "one.md" and result["title"] == "One" and result["score"] == .93
        assert result["metadata"] == {"type": "research", "status": "stable", "tags": ["evidence"]}
        assert result["modified"].endswith("+00:00")
        assert result["snippet"] == "Returned evidence."
        assert '<strong><mark>evidence</mark></strong>' in result["snippet_html"]
        assert client.get("/api/search?q=").json()["results"] == []
        assert len(memory.calls) == 1


def test_search_endpoint_description_fallback(store):
    memory = FakeMemory([{"entity": {"file_path": "one.md"}, "matched_chunk": {"text": ""}}])
    with TestClient(create_app(store.config, memory)) as client:
        result = client.get("/api/search?q=evidence").json()["results"][0]
        assert result["snippet"] == "Fallback evidence."
        assert '<strong><mark>evidence</mark></strong>' in result["snippet_html"]


def test_search_endpoint_semantic_match_uses_returned_chunk(store):
    memory = FakeMemory([{"file_path": "one.md", "matched_chunk": "A **related concept**.", "score": .8}])
    with TestClient(create_app(store.config, memory)) as client:
        result = client.get("/api/search?q=evidence").json()["results"][0]
        assert result["snippet"] == "A related concept."
        assert '<strong>related concept</strong>' in result["snippet_html"]
        assert '<mark>' not in result["snippet_html"]
