from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from kb.checks import check
from kb.config import Config
from kb.render import render
from kb.server import create_app
from kb.store import Store


def source(title="Example", body="A durable finding.\n"):
    return f"---\ntitle: {title}\ntype: reference\ndescription: An example.\nstatus: stable\n---\n\n# {title}\n\n{body}"


@pytest.fixture
def store(tmp_path):
    root = tmp_path / "knowledge"
    root.mkdir()
    (root / "one.md").write_text(source("One", "## Detail\n\nThe evidence.\n"))
    (root / "two.md").write_text(source("Two", "See [the detail](one.md#detail).\n"))
    return Store(Config(root=root, data=tmp_path / "state"))


def test_checks_links_headings_and_soft_limits(store):
    assert check(store, "two.md", store.read("two.md").content)["errors"] == 0
    broken = check(store, "two.md", source("Two", "[missing](absent.md)\n[anchor](one.md#absent)"))
    assert {d["rule"] for d in broken["diagnostics"]} == {"link.target", "link.anchor"}
    long = check(store, "large.md", source(body="\n".join(["A line."] * 110)))
    assert long["errors"] == 0
    assert {item["rule"] for item in long["diagnostics"]} == {"page.lines", "paragraph.words"}


def test_title_word_limit_warns_without_rewriting_or_blocking_saves(store, client):
    content = source('One two three four five six')
    expected = check(store, 'new.md', content, fix=True)
    assert expected['errors'] == 0
    assert [d['rule'] for d in expected['diagnostics']] == ['title.words']
    assert expected['content'] == content and not expected['changed']
    browser = client.post('/api/validate', json={'path': 'new.md', 'content': content, 'fix': True})
    assert browser.json() == expected
    assert client.post('/api/note', json={'path': 'new.md', 'content': content}).status_code == 200
    assert not check(store, 'new.md', source('One two three four five'))['diagnostics']
    assert not check(store, 'index.md', source('One two three four five six'))['diagnostics']


def test_title_limit_reads_shared_configuration(store, client):
    folder = store.root / '.kb'
    folder.mkdir(exist_ok=True)
    config = folder / 'config.yaml'
    config.write_text('limits:\n  title_words: 3\n')
    content = source('One two three four')
    expected = check(store, 'new.md', content)
    assert expected['warnings'] == 1
    assert client.post('/api/validate', json={'path': 'new.md', 'content': content, 'fix': False}).json() == expected
    assert client.get('/api/config').json()['limits']['title_words'] == 3
    config.write_text('limits:\n  title_words: 0\n')
    assert check(store, 'new.md', content)['diagnostics'][0]['rule'] == 'configuration'


def test_removed_heading_checks_referrers_outside_edited_page(store):
    result = check(store, "one.md", source("One", "The detail is gone.\n"))
    assert any(d["rule"] == "link.inbound" and "two.md" in d["message"] for d in result["diagnostics"])


def test_generated_history_can_refer_to_removed_pages(store):
    result = check(store, "log.md", "# History\n\n## 2026-10-30\n\n- Removed [old note](old.md).\n")
    assert result["errors"] == 0
    assert result["diagnostics"][0]["rule"] == "link.historical"


@pytest.mark.parametrize('note_type', ['log', 'Log', 'LOG'])
def test_authored_log_can_grow_but_retains_content_checks(store, note_type):
    body = '\n'.join('- Short entry.' for _ in range(300))
    content = source('Dev journal', body).replace('type: reference', f'type: {note_type}')
    result = check(store, 'journal.md', content)
    assert not result['diagnostics']
    # Authoring a log does not make it a generated/reserved navigation file.
    assert check(store, 'journal.md', content.replace('status: stable', 'status: invalid'))['errors'] == 1
    dense = check(store, 'journal.md', content + '\n- ' + ' '.join(['word'] * 26))
    assert {item['rule'] for item in dense['diagnostics']} == {'list-item.words'}
    broken = check(store, 'journal.md', content + '\n- [Missing](absent.md)')
    assert broken['errors'] == 1
    assert broken['diagnostics'][0]['rule'] == 'link.target'


def test_authored_logs_count_toward_folder_limit_and_save_normally(store, client):
    (store.root / '.kb').mkdir(exist_ok=True)
    (store.root / '.kb/config.yaml').write_text('limits:\n  folder_pages: 2\n')
    content = source('Dev journal', '\n'.join('- Short entry.' for _ in range(150))).replace('type: reference', 'type: log')
    result = check(store, 'journal.md', content)
    assert {item['rule'] for item in result['diagnostics']} == {'folder.pages'}
    saved = client.post('/api/note', json={'path': 'journal.md', 'content': content})
    assert saved.status_code == 200
    assert saved.json()['metadata']['type'] == 'log'
    assert saved.json()['content'] == content


def test_safe_fixes_are_idempotent_and_preserve_meaning(store):
    original = "\ufeff" + source().replace("\n", "\r\n").rstrip()
    first = check(store, "new.md", original, fix=True)
    second = check(store, "new.md", first["content"], fix=True)
    assert first["content"] == source().rstrip()
    assert first["changed"] is True and second["changed"] is False
    assert first["errors"] == 0


@pytest.mark.parametrize("raw", ["---\ntitle: [\n---\n", "---\ntitle: first\ntitle: second\n---\n", "---\n- a\n---\n"])
def test_invalid_metadata_is_reported_without_crashing(store, raw):
    result = check(store, "new.md", raw)
    assert result["errors"] == 1 and result["diagnostics"][0]["rule"] == "metadata.parse"


@pytest.mark.parametrize("record", ["Shelf A", "{resource: Shelf A}", "{title: '   ', resource: Shelf A}"])
def test_citation_errors_reach_validation_and_block_save(store, client, record):
    content = source(body="[@manual]\n\n> [@@manual]\n\n- [@missing]\n").replace(
        "status: stable", f"status: stable\nsources:\n  manual: {record}")
    expected = check(store, "new.md", content)
    findings = [(d["rule"], d["line"]) for d in expected["diagnostics"]]
    lines = content.splitlines()
    assert findings == [("citation.title", lines.index("> [@@manual]") + 1),
                        ("citation.unresolved", lines.index("- [@missing]") + 1)]
    assert expected["errors"] == 2
    data = {"path": "new.md", "content": content}
    assert client.post("/api/validate", json=data).json() == expected
    rejected = client.post("/api/note", json=data)
    assert rejected.status_code == 422
    assert rejected.json()["detail"]["diagnostics"] == expected["diagnostics"]
    assert not (store.root / "new.md").exists()


@pytest.mark.parametrize(("sources", "rule"), [
    ("  guide: First\n  guide: Second", "metadata.parse"),
    ("  - {id: guide, title: First}\n  - {id: guide, resource: Second}", "citation.duplicate"),
])
def test_duplicate_source_keys_fail_even_when_uncited(store, sources, rule):
    content = source().replace("status: stable", f"status: stable\nsources:\n{sources}")
    result = check(store, "new.md", content)
    assert result["errors"] == 1
    finding, = result["diagnostics"]
    assert finding["rule"] == rule and "guide" in finding["message"]


def test_unkeyed_legacy_sources_and_code_pass_unchanged(store):
    content = source(body=(
        "See [@guide] and [@@guide].\n\n"
        "Example: `[@@missing]` and \\[@escaped].\n\n"
        "~~~markdown\n[@missing]\n~~~\n\n    [@@missing]\n"
    )).replace("status: stable", """status: stable
sources:
  - An old shelfmark
  - {resource: Another shelfmark}
  - {title: An unkeyed record}
  - {id: guide, title: Printed guide, resource: Box 4}""")
    result = check(store, "new.md", content, fix=True)
    assert result["diagnostics"] == []
    assert result["content"] == content and not result["changed"]


def test_citations_follow_rendered_markdown_contexts(store):
    content = source(body=(
        "| Evidence |\n| --- |\n| [@table] |\n\n"
        "> [!REMARK] Evidence [@heading]\n> A claim [@callout].\n\n"
        "See the note.[^1]\n\n[^1]: In *[@footnote]*.\n\n"
        "A formula $x_{[@math]}$ and [a link](https://example.org/[@url]).\n"
    ))
    result = check(store, "new.md", content)
    findings = result["diagnostics"]
    assert [d["rule"] for d in findings] == ["citation.unresolved"] * 4
    for key in ["table", "heading", "callout", "footnote"]:
        finding, = [d for d in findings if key in d["message"]]
        assert f"[@{key}]" in content.splitlines()[finding["line"] - 1]


def test_paths_cannot_escape_or_read_hidden_files(store, tmp_path):
    for path in ("../secret.md", "/etc/passwd.md", ".kb/config.md", "x/../../outside.md"):
        assert check(store, path, source())["errors"]
    outside = tmp_path / "outside"
    outside.mkdir()
    (store.root / "outside").symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError):
        store.file("outside/secret.md")


def test_renderer_sanitizes_and_read_preview_share_anchor_rules(store):
    result = render(store, "new.md", source(body='<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n## Detail\n\n[one](one.md#detail)\n\n```mermaid\ngraph LR\nA --> B\n```\n'))
    assert "<script>" not in result["html"]
    assert 'href="javascript:' not in result["html"]
    assert 'href="/notes/one#detail"' in result["html"]
    assert '<pre class="mermaid">' in result["html"]
    assert "detail" in {item["id"] for item in result["toc"]}


def test_task_checkboxes_render_without_allowing_authored_form_controls(store):
    content = source(body='- [ ] Pending\n- [x] Done\n  - [X] Nested\n- Ordinary bullet\n\n1. [ ] Ordered task\n\n<input type="text" value="unsafe">\n\nInline <input type="checkbox"> field.\n')
    html = render(store, 'new.md', content)['html']
    from html.parser import HTMLParser
    class Inputs(HTMLParser):
        def __init__(self):
            super().__init__()
            self.inputs = []
        def handle_starttag(self, tag, attrs):
            if tag == 'input':
                self.inputs.append(dict(attrs))
    parsed = Inputs()
    parsed.feed(html)
    assert len(parsed.inputs) == 4
    assert all(item['type'] == 'checkbox' and 'disabled' in item for item in parsed.inputs)
    assert sum('checked' in item for item in parsed.inputs) == 2
    assert '<li>Ordinary bullet</li>' in html
    assert '&lt;input type="text"' in html
    assert '&lt;input type="checkbox"' in html
    assert '&lt;input class="task-list-item-checkbox"' not in html


def test_disclosures_and_citations_render_without_allowing_script_html(store):
    content = source(body='<details>\n<summary>Evidence</summary>\n\nSee [one](one.md#detail).\n\n</details>\n\nA finding.[^source]\n\n[^source]: A source record.\n\n<script>alert(1)</script>\n')
    result = render(store, 'new.md', content)
    assert '<details>' in result['html']
    assert '<summary>Evidence</summary>' in result['html']
    assert 'footnotes' in result['html']
    assert '<script>' not in result['html']
    assert 'href="/notes/one#detail"' in result['html']


class FakeMemory:
    def __init__(self, store):
        self.store = store

    async def status(self):
        return {"available": True, "message": "test"}

    async def write(self, path, content, checksum):
        self.store.write(path, content)

    async def wiki(self):
        return None

    async def search(self, query, limit):
        return {"results": [{"file_path": "one.md", "score": .9, "matched_chunk": "Evidence"}]}


@pytest.fixture
def client(store):
    with TestClient(create_app(store.config, FakeMemory(store))) as client:
        yield client


def test_browser_and_cli_checks_are_identical(store, client):
    raw = "\ufeff" + source(body="[bad](absent.md)\n").replace("\n", "\r\n")
    expected = check(store, "new.md", raw, fix=True)
    actual = client.post("/api/validate", json={"path": "new.md", "content": raw, "fix": True})
    assert actual.status_code == 200 and actual.json() == expected
    response = client.post("/api/note", json={"path": "new.md", "content": raw, "checksum": None})
    assert response.status_code == 422
    assert response.json()["detail"]["diagnostics"] == expected["diagnostics"]
    assert not (store.root / "new.md").exists()


@pytest.mark.parametrize("depth", [1, 4, 8])
def test_creation_builds_and_exposes_every_parent_folder(store, client, depth):
    folders = ["projects", "example", *[f"topic-{i}" for i in range(depth)]]
    path = "/".join([*folders, "finding.md"])
    content = source("Nested finding", "See [evidence](/one.md#detail).\n")
    response = client.post("/api/note", json={"path": path, "content": content, "checksum": None})
    assert response.status_code == 200, response.text
    assert (store.root / path).is_file()
    assert response.json()["diagnostics"] == []
    children = client.get("/api/tree").json()["nodes"]
    for index, folder in enumerate(folders):
        directory = next(node for node in children if node["path"] == "/".join(folders[:index + 1]))
        assert directory["directory"] is True
        children = directory["children"]
    assert children[0]["path"] == path
    # Restarting/rebuilding the derived catalog preserves the hierarchy.
    rebuilt = Store(store.config)
    assert rebuilt.tree() == client.get("/api/tree").json()["nodes"]
    assert rebuilt.read(path).title == "Nested finding"
    assert client.get("/api/note", params={"path": path}).json()["content"] == content


def test_saves_apply_fixes_and_reject_stale_revisions(client):
    note = client.get("/api/note", params={"path": "one.md"}).json()
    edit = {"path": "one.md", "content": source("One", "## Detail\n\nUpdated evidence.\n").replace("\n", "\r\n"), "checksum": note["checksum"]}
    saved = client.post("/api/note", json=edit)
    assert saved.status_code == 200 and "\r" not in saved.json()["content"]
    assert client.post("/api/note", json=edit).status_code == 409


def test_browser_and_agent_change_summaries(store, client):
    import json
    old = client.get('/api/note?path=one.md').json()
    saved = client.post('/api/note', json={"path": "one.md", "content": source("One", "## Detail\n\nNew evidence.\n"),
                                         "checksum": old["checksum"], "summary": "Add evidence source"})
    assert saved.status_code == 200
    registry = store.root / '.kb/change-summaries.json'
    assert next(iter(json.loads(registry.read_text())["pending"].values()))["summary"] == "Add evidence source"
    finished = client.post('/api/check', json={"paths": ["two.md"], "finish": True,
                                             "summaries": {"two.md": "Explain supporting reference"}})
    assert finished.status_code == 200
    summaries = json.loads(registry.read_text())["pending"].values()
    assert {item["summary"] for item in summaries} == {"Add evidence source", "Explain supporting reference"}
    assert client.post('/api/check', json={"paths": ["one.md"], "finish": True,
                                         "summaries": {"two.md": "Wrong page"}}).status_code == 400


def test_origin_and_content_type_checks(client):
    payload = {"path": "new.md", "content": source()}
    assert client.post("/api/note", json=payload, headers={"Origin": "https://foreign.example"}).status_code == 403
    assert client.post("/api/note", content="not json", headers={"Content-Type": "text/plain"}).status_code == 415
    assert client.get("/api/note", params={"path": "../secret.md"}).status_code == 400
    assert client.get("/api/tree", headers={"Host": "foreign.example"}).status_code == 400


def test_rule_changes_apply_to_both_interfaces_without_restart(store, client):
    folder = store.root / ".kb"
    folder.mkdir(exist_ok=True)
    (folder / "config.yaml").write_text("limits:\n  page_lines: 1\n  folder_pages: 1\n")
    content = source()
    direct = check(store, "new.md", content, fix=True)
    browser = client.post("/api/validate", json={"path": "new.md", "content": content, "fix": True}).json()
    assert direct == browser and direct["warnings"] == 2


def test_preview_tree_search_graph_and_backlinks(client):
    one = client.get("/api/note", params={"path": "one.md"}).json()
    assert one["backlinks"] == [{"path": "two.md", "title": "Two"}]
    preview = client.post("/api/preview", json={"path": "one.md", "content": one["content"]}).json()
    assert preview["html"] == one["html"] and preview["toc"] == one["toc"]
    assert len(client.get("/api/tree").json()["nodes"]) == 2
    assert client.get("/api/search?q=meaning").json()["results"][0]["path"] == "one.md"
    graph = client.get("/api/graph?path=one.md").json()
    assert graph["edges"] == [{"source": "two.md", "target": "one.md"}]
