"""Configured paths isolate browser routing while retaining local CLI endpoints."""

from pathlib import Path
import shutil
import subprocess

from fastapi.testclient import TestClient
import pytest

from kb.config import Config, load_config
import kb.server as server


@pytest.fixture
def prefixed(tmp_path, monkeypatch):
    public = Path(__file__).resolve().parents[1] / "frontend" / "public"
    static = tmp_path / "static"
    shutil.copytree(public, static)
    shutil.copyfile(public.parent / "index.html", static / "index.html")
    (static / "assets").mkdir(exist_ok=True)
    (static / "assets" / "index-12345678.js").write_text("console.log('shell');")
    monkeypatch.setattr(server, "__file__", str(tmp_path / "server.py"))
    config = Config(root=tmp_path / "knowledge", data=tmp_path / "state", base_path="/knowledge/",
                    reader_url="https://reader.example.test/knowledge")
    config.root.mkdir()
    (config.root / "one.md").write_text("---\ntitle: One\ntype: reference\ndescription: One.\nstatus: stable\n---\n\n# One\n")
    (config.root / "two.md").write_text("---\ntitle: Two\ntype: reference\ndescription: Two.\nstatus: stable\n---\n\n# Two\n\n[One](one.md)\n\n[[one|Wiki]]\n\n![Image](image.png)\n")
    (config.root / "image.png").write_bytes(b"image")
    with TestClient(server.create_app(config, memory=object())) as client:
        yield client


def test_base_path_routes_and_legacy_local_endpoints(prefixed):
    client = prefixed
    for path in ("/knowledge/", "/knowledge/notes/deep/page"):
        result = client.get(path)
        assert result.status_code == 200
        assert '<meta name="kb-base-path" content="/knowledge" />' in result.text
        assert 'href="/knowledge/manifest.webmanifest"' in result.text
    assert client.get("/knowledge", follow_redirects=False).headers["location"] == "/knowledge/"
    assert client.get("/notes/one?x=1", follow_redirects=False).headers["location"] == "/knowledge/notes/one?x=1"
    assert client.get("/", follow_redirects=False).headers["location"] == "/knowledge/"
    assert client.get("/healthz").json()["ok"] is True
    assert client.get("/knowledge/healthz").json()["ok"] is True
    assert client.get("/api/tree").status_code == 200
    assert client.get("/knowledge/api/tree").headers["cache-control"] == "no-store"
    assert client.get("/knowledge/assets/index-12345678.js").headers["cache-control"] == "public, max-age=31536000, immutable"
    assert client.get("/knowledge/api/missing").status_code == 404
    assert client.get("/knowledge/assets/missing.js").status_code == 404


def test_rendered_links_and_assets_stay_inside_prefix(prefixed):
    html = prefixed.get("/knowledge/api/note?path=two.md").json()["html"]
    assert html.count('href="/knowledge/notes/one"') == 2
    assert 'src="/knowledge/api/asset?path=image.png"' in html
    assert prefixed.get("/knowledge/api/asset?path=image.png").content == b"image"


def test_manifest_and_worker_are_scoped_to_prefix(prefixed):
    manifest = prefixed.get("/knowledge/manifest.webmanifest").json()
    assert manifest["id"] == manifest["scope"] == manifest["start_url"] == "/knowledge/"
    for icon in manifest["icons"]:
        assert icon["src"].startswith("/knowledge/icons/")
        assert prefixed.get(icon["src"]).status_code == 200
    assert '<base href="/knowledge/" />' in prefixed.get("/knowledge/offline.html").text
    worker = prefixed.get("/knowledge/sw.js")
    assert worker.headers["service-worker-allowed"] == "/knowledge/"
    assert "__KB_SHELL_VERSION__" not in worker.text
    retirement = prefixed.get("/sw.js")
    assert "registration.unregister()" in retirement.text
    assert "addEventListener('fetch'" not in retirement.text
    assert "^knowledge-shell--?[a-f0-9]{20}$" in retirement.text


def test_browser_origin_is_not_confused_with_reader_path(prefixed):
    response = prefixed.post("/knowledge/api/validate", headers={"Origin": "https://reader.example.test"},
                             json={"path": "one.md", "content": "# Example\n"})
    assert response.status_code == 200
    response = prefixed.post("/knowledge/api/validate", headers={"Origin": "https://outside.test"},
                             json={"path": "one.md", "content": "# Example\n"})
    assert response.status_code == 403


@pytest.mark.parametrize("path", ["knowledge", "//knowledge", "/../knowledge", "/knowledge?q=1", "/knowledge/other space"])
def test_reject_invalid_base_paths(tmp_path, path):
    with pytest.raises(ValueError, match="KB_BASE_PATH"):
        Config(root=tmp_path, data=tmp_path, base_path=path)


def test_base_path_environment_is_optional(tmp_path, monkeypatch):
    monkeypatch.delenv("KB_BASE_PATH", raising=False)
    assert load_config(tmp_path).base_path == ""
    monkeypatch.setenv("KB_BASE_PATH", "/knowledge/")
    assert load_config(tmp_path).base_path == "/knowledge"


def test_prefixed_worker_does_not_intercept_sibling_apps(prefixed):
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is needed to execute the service worker request filter")
    script = r"""
const { runInNewContext } = require('node:vm');
const assert = require('node:assert/strict');
const handlers = {};
runInNewContext(process.argv[1], { URL, self: {
  location: { origin: 'https://knowledge.test', pathname: '/knowledge/sw.js' },
  addEventListener: (name, callback) => { handlers[name] = callback; },
}});
for (const path of ['/', '/calendar/', '/mail/', '/knowledge/api/tree', '/knowledge/api/note?path=private.md']) {
  handlers.fetch({request: {method:'GET', url:'https://knowledge.test'+path, mode:'navigate'},
    respondWith: () => assert.fail('Intercepted sibling app or live data: ' + path)});
}
"""
    subprocess.run([node, "-e", script, prefixed.get("/knowledge/sw.js").text], check=True, capture_output=True, text=True)
