"""PWA files are served as real assets, independently of the SPA fallback."""

from pathlib import Path
import re
import shutil
import struct
import subprocess

from fastapi.testclient import TestClient
import pytest

from kb.config import Config
import kb.server as server

PUBLIC = Path(__file__).resolve().parents[1] / "frontend" / "public"
INDEX = PUBLIC.parent / "index.html"


@pytest.fixture
def pwa(tmp_path, monkeypatch):
    # Use the exact public sources Vite copies, without requiring a frontend build.
    static = tmp_path / "static"
    shutil.copytree(PUBLIC, static)
    shutil.copyfile(INDEX, static / "index.html")
    (static / "assets").mkdir(exist_ok=True)
    (static / "assets" / "index-12345678.js").write_text("console.log('shell');")
    monkeypatch.setattr(server, "__file__", str(tmp_path / "server.py"))
    config = Config(root=tmp_path / "knowledge", data=tmp_path / "state")
    # These asset and local read routes never need a Basic Memory connection.
    with TestClient(server.create_app(config, memory=object())) as client:
        yield client, static


def png_size(content):
    assert content[:8] == b"\x89PNG\r\n\x1a\n"
    assert content[12:16] == b"IHDR"
    return struct.unpack(">II", content[16:24])


def test_manifest_and_icon_dimensions(pwa):
    client, _ = pwa
    response = client.get("/manifest.webmanifest")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/manifest+json"
    manifest = response.json()
    assert manifest["name"] == manifest["short_name"] == "Shelf"
    assert manifest["id"] == manifest["start_url"] == manifest["scope"] == "/"
    assert manifest["display_override"] == ["window-controls-overlay", "standalone"]
    assert manifest["display"] == "standalone"
    assert manifest["lang"] == "en" and manifest["description"]
    assert manifest["theme_color"] == manifest["background_color"] == "#f4f4f4"
    assert manifest.get("prefer_related_applications", False) is False
    assert {(icon["purpose"], icon["sizes"]) for icon in manifest["icons"]} == {
        (purpose, size) for purpose in ("any", "maskable") for size in ("192x192", "512x512")
    }
    for icon in manifest["icons"]:
        response = client.get(icon["src"])
        assert response.status_code == 200
        assert response.headers["content-type"] == icon["type"] == "image/png"
        assert png_size(response.content) == tuple(map(int, icon["sizes"].split("x")))
    assert png_size(client.get("/apple-touch-icon.png").content) == (180, 180)
    ico = client.get("/favicon.ico").content
    assert struct.unpack("<HHH", ico[:6]) == (0, 1, 4)
    assert {(ico[offset], ico[offset + 1]) for offset in range(6, 70, 16)} == {
        (16, 16), (32, 32), (48, 48), (64, 64)
    }


@pytest.mark.parametrize(("path", "media"), [
    ("/manifest.webmanifest", "application/manifest+json"),
    ("/sw.js", "text/javascript"),
    ("/offline.html", "text/html"),
    ("/ios-home-screen.css", "text/css"),
    ("/ios-home-screen.js", "text/javascript"),
    ("/favicon.svg", "image/svg+xml"),
    ("/favicon.ico", "image/vnd.microsoft.icon"),
    ("/apple-touch-icon.png", "image/png"),
    ("/icons/icon-192.png", "image/png"),
    ("/icons/maskable-512.png", "image/png"),
])
def test_public_assets_have_explicit_types_and_revalidate(pwa, path, media):
    client, _ = pwa
    for response in (client.get(path), client.head(path)):
        assert response.status_code == 200
        assert response.headers["content-type"].split(";")[0] == media
        assert response.headers["cache-control"] == "no-cache"
        assert response.headers["x-content-type-options"] == "nosniff"


def test_worker_is_root_scoped_and_changes_with_the_bundle(pwa):
    client, static = pwa
    response = client.get("/sw.js")
    assert response.headers["service-worker-allowed"] == "/"
    assert "__KB_SHELL_VERSION__" not in response.text
    assert "addEventListener('fetch'" in response.text
    assert client.get("/sw.js").text == response.text
    for name in ("index.html", "offline.html", "favicon.svg", "sw.js"):
        file = static / name
        file.write_text(file.read_text() + "\n")
        updated = client.get("/sw.js").text
        assert updated != response.text
        response = client.get("/sw.js")


def test_worker_precaches_only_the_public_shell(pwa):
    client, _ = pwa
    script = client.get("/sw.js").text
    precache = re.search(r"const SHELL = \[(.*?)\];", script, re.S).group(1)
    paths = re.findall(r"'([^']+)'", precache)
    assert set(paths) == {
        "/offline.html", "/ios-home-screen.css", "/ios-home-screen.js", "/manifest.webmanifest", "/favicon.svg?shelf=4", "/favicon.ico?shelf=4",
        "/apple-touch-icon.png?shelf=4", "/icons/icon-192.png?shelf=4", "/icons/icon-512.png?shelf=4",
        "/icons/maskable-192.png?shelf=4", "/icons/maskable-512.png?shelf=4",
    }
    for path in paths:
        assert client.get(path).status_code == 200
    for path in ("/api/tree", "/api/search?q=", "/api/note?path=missing.md"):
        assert client.get(path).headers["cache-control"] == "no-store"


def test_worker_leaves_live_data_requests_to_the_network():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is needed to execute the service worker request filter")
    # Execute the real worker's fetch callback. Bypassed requests must never call
    # respondWith or touch Cache Storage, including direct API navigations.
    script = r"""
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const assert = require('node:assert/strict');
const handlers = {};
runInNewContext(readFileSync(process.argv[1], 'utf8'), {
  URL,
  self: {
    location: { origin: 'https://knowledge.test' },
    addEventListener: (name, handler) => { handlers[name] = handler; },
  },
});
for (const path of [
  '/api', '/api/tree', '/api/note?path=private.md', '/api/search?q=private',
  '/api/asset?path=private.png', '/mcp', '/mcp/tool', '/private.md',
  '/notes/private.md', '/drafts/private', '/assets/private.md',
  '/assets/unversioned.js', '/assets/index-12345678.js?draft=private',
  'https://external.test/assets/index-12345678.js',
]) {
  const api = /^\/(api|mcp)(\/|$)/.test(path);
  for (const mode of api ? ['cors', 'navigate'] : ['cors']) {
    handlers.fetch({
      request: { method: 'GET', url: new URL(path, 'https://knowledge.test').href, mode },
      respondWith: () => assert.fail(`Worker intercepted ${path} (${mode})`),
    });
  }
}
handlers.fetch({
  request: { method: 'POST', url: 'https://knowledge.test/api/note', mode: 'cors' },
  respondWith: () => assert.fail('Worker intercepted a write'),
});
"""
    subprocess.run([node, "-e", script, str(PUBLIC / "sw.js")], check=True, capture_output=True, text=True)


def test_spa_fallback_does_not_hide_missing_assets(pwa):
    client, static = pwa
    for path in ("/icons/missing.png", "/assets/missing.js", "/missing.webmanifest", "/generate-icons.py"):
        response = client.get(path)
        assert response.status_code == 404
        assert "<!doctype html>" not in response.text
        assert "immutable" not in response.headers.get("cache-control", "")
    (static / "manifest.webmanifest").unlink()
    assert client.get("/manifest.webmanifest").status_code == 404
    assert client.get("/sw.js").status_code == 503
    for path in ("/", "/notes/some/deep/page"):
        response = client.get(path)
        assert response.status_code == 200 and response.text == INDEX.read_text().replace('href="./', 'href="/').replace('src="./', 'src="/')
        assert response.headers["cache-control"] == "no-cache"
    assert client.get("/api/missing").status_code == 404


def test_metadata_offline_message_and_fingerprinted_asset_headers(pwa):
    client, _ = pwa
    html = client.get("/").text
    assert 'rel="manifest" href="/manifest.webmanifest"' in html
    assert 'rel="apple-touch-icon"' in html
    assert '<title>Shelf</title>' in html
    assert all(color in html for color in ("#f4f4f4", "#202124"))
    offline = client.get("/offline.html").text
    assert "Shelf is offline" in offline
    assert "Check your connection to the Shelf server" in offline and "not cached for offline use" in offline
    assert client.get("/assets/index-12345678.js").headers["cache-control"] == "public, max-age=31536000, immutable"
