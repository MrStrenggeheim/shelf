"""The browser application, backed by the same checks as `kb`."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hashlib
import json
import logging
import mimetypes
from pathlib import Path, PurePosixPath
from time import monotonic
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse, Response, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field
from watchfiles import awatch

from .checks import check
from . import finish as completion
from . import __version__
from .config import Config, load_config
from .memory import Memory, RefreshFailure
from .render import render
from .search_preview import search_preview
from .store import Store
from .wiki import describe_edit, record_summary

log = logging.getLogger(__name__)
navigation_log = logging.getLogger("uvicorn.error.shelf")


class Edit(BaseModel):
    path: str = Field(max_length=500)
    content: str = Field(max_length=1_000_000)
    checksum: str | None = None
    fix: bool = True
    summary: str = Field(default="", max_length=160)


class CheckPaths(BaseModel):
    paths: list[str] = Field(default_factory=list, max_length=200)
    fix: bool = False
    finish: bool = False
    all: bool = False
    summaries: dict[str, str] = Field(default_factory=dict, max_length=200)
    deferrals: dict[str, str] = Field(default_factory=dict, max_length=200)


def create_app(config: Config | None = None, memory=None) -> FastAPI:
    config = config or load_config()
    config.root.mkdir(parents=True, exist_ok=True)
    config.data.mkdir(parents=True, exist_ok=True)
    store = Store(config)
    memory = memory or Memory(config)
    write_lock = asyncio.Lock()
    triggers = set()
    run_number = 0
    status_lock = asyncio.Lock()
    cached_status = None
    status_expires = 0.0

    async def memory_status():
        nonlocal cached_status, status_expires
        async with status_lock:
            if cached_status is None or monotonic() >= status_expires:
                cached_status = await memory.status()
                status_expires = monotonic() + 30
            return cached_status

    async def refresh_wiki():
        nonlocal run_number
        # One worker serves browser saves and agent completion requests. A burst
        # before a run is combined; edits during a run request one follow-up.
        while app.state.navigation_requested:
            await asyncio.sleep(.25)
            app.state.navigation_requested = False
            run_number += 1
            start = monotonic()
            navigation_log.info("Navigation refresh #%d started trigger=%s pages=%d", run_number,
                                ",".join(sorted(triggers)), len(store.notes))
            triggers.clear()
            try:
                timings = await memory.wiki()
                app.state.navigation_error = None
                app.state.refresh_issue = {}
                navigation_log.info("Navigation refresh #%d completed in %.1fs. %s", run_number, monotonic() - start, timings or "")
            except Exception as error:
                app.state.navigation_error = str(error)
                app.state.refresh_issue = {"issue": error.issue if isinstance(error, RefreshFailure) else "navigation",
                                           "run": run_number}
                navigation_log.error("Navigation refresh #%d failed after %.1fs. %s", run_number, monotonic() - start, error)

    async def watch():
        async for changes in awatch(config.root, debounce=200):
            for _, name in changes:
                path = Path(name)
                if path.suffix == ".md" and path.is_relative_to(config.root) and not any(p.startswith(".") for p in path.relative_to(config.root).parts):
                    store.refresh(path.relative_to(config.root).as_posix())

    @asynccontextmanager
    async def lifespan(app):
        completion.initialize(store)
        task = asyncio.create_task(watch())
        # A restart also recovers a refresh interrupted by a previous shutdown.
        schedule_wiki("startup")
        yield
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        navigation_task = app.state.navigation_task
        if navigation_task is not None:
            navigation_task.cancel()
            try:
                await navigation_task
            except asyncio.CancelledError:
                pass

    app = FastAPI(title="Knowledge", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.state.store = store
    app.state.navigation_task = None
    app.state.navigation_requested = False
    app.state.navigation_error = None
    app.state.refresh_issue = {}

    def schedule_wiki(trigger):
        triggers.add(trigger)
        app.state.navigation_requested = True
        task = app.state.navigation_task
        if task is None or task.done():
            app.state.navigation_task = asyncio.create_task(refresh_wiki())

    def navigation_status():
        task = app.state.navigation_task
        return {"pending": app.state.navigation_requested or (task is not None and not task.done()),
                "error": app.state.navigation_error, **app.state.refresh_issue}

    @app.middleware("http")
    async def request_boundaries(request: Request, call_next):
        original_path = request.scope["path"]
        request.scope["kb_original_path"] = original_path
        if config.base_path:
            if original_path == config.base_path:
                target = config.base_path + "/"
                if request.url.query:
                    target += "?" + request.url.query
                return RedirectResponse(target, status_code=307)
            if original_path.startswith(config.base_path + "/"):
                # Prefix support belongs to the app, so the proxy forwards paths unchanged.
                request.scope["path"] = original_path[len(config.base_path):]
                request.scope["raw_path"] = request.scope["path"].encode()
            elif original_path == "/" or original_path.startswith("/notes/"):
                target = config.base_path + original_path
                if request.url.query:
                    target += "?" + request.url.query
                return RedirectResponse(target, status_code=307)
        hostname = request.headers.get("host", "").split(":")[0]
        trusted = {"127.0.0.1", "localhost", "testserver", urlsplit(config.reader_url).hostname}
        if hostname not in trusted:
            return JSONResponse({"detail": "Request host is not allowed"}, status_code=400)
        if request.method in {"POST", "PUT", "DELETE", "PATCH"}:
            origin = request.headers.get("origin")
            reader = urlsplit(config.reader_url)
            allowed = {f"{reader.scheme}://{reader.netloc}", f"{request.url.scheme}://{request.headers.get('host')}", "http://testserver"}
            if origin and origin.rstrip("/") not in allowed:
                return JSONResponse({"detail": "Request origin is not allowed"}, status_code=403)
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                return JSONResponse({"detail": "Use application/json"}, status_code=415)
            if len(await request.body()) > 1_100_000:
                return JSONResponse({"detail": "Page is too large"}, status_code=413)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["X-Frame-Options"] = "DENY"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.url.path.startswith("/assets/") and response.status_code < 400:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    def get_note(path):
        try:
            return store.read(path)
        except ValueError as error:
            raise HTTPException(400, str(error))
        except FileNotFoundError:
            raise HTTPException(404, "Page does not exist")

    def note_response(path):
        note = get_note(path)
        return jsonable_encoder({"path": path, "content": note.content, "body": note.body,
            "metadata": note.metadata, "checksum": note.checksum, "modified": datetime.fromtimestamp(note.modified, timezone.utc).isoformat(),
            "diagnostics": check(store, path, note.content)["diagnostics"],
            "backlinks": store.backlinks(path), **render(store, path, note.content)})

    @app.get("/healthz")
    async def health():
        return {"ok": True, "version": __version__, "pages": len(store.notes), "revision": store.revision,
                "navigation": navigation_status(), "navigation_error": app.state.navigation_error}

    @app.get("/api/config")
    async def configuration():
        active = load_config(config.root) if (config.root / ".kb" / "config.yaml").exists() else config
        return {"title": active.title, "limits": {name: getattr(active, name) for name in (
            "page_lines", "folder_pages", "title_words", "paragraph_words", "list_item_words", "table_cell_words"
        )}, "basic_memory": await memory_status(), "navigation": navigation_status()}

    @app.get("/api/tree")
    async def tree():
        return {"nodes": store.tree(), "revision": store.revision}

    @app.get("/api/note")
    async def read_note(path: str):
        return note_response(path)

    @app.post("/api/preview")
    async def preview(edit: Edit):
        try:
            store.file(edit.path)
        except ValueError as error:
            raise HTTPException(400, str(error))
        return render(store, edit.path, edit.content)

    @app.post("/api/validate")
    async def validate(edit: Edit):
        return check(store, edit.path, edit.content, fix=edit.fix)

    @app.post("/api/note")
    async def save_note(edit: Edit):
        if PurePosixPath(edit.path).name in {"index.md", "log.md"}:
            raise HTTPException(403, "Navigation pages are generated by Basic Memory. Edit a content page instead.")
        async with write_lock:
            try:
                file = store.file(edit.path)
            except ValueError as error:
                raise HTTPException(400, str(error))
            existing = get_note(edit.path) if file.exists() else None
            if existing and existing.metadata.get("locked") is True:
                raise HTTPException(423, "This note is locked")
            if (existing and existing.checksum != edit.checksum) or (not existing and edit.checksum is not None):
                raise HTTPException(409, {"message": "The page changed since you opened it. Keep your draft, reload, and merge the changes."})
            result = check(store, edit.path, edit.content, fix=True)
            if result["errors"]:
                raise HTTPException(422, {"message": "Fix the structural errors before saving", **result})
            try:
                await memory.write(edit.path, result["content"], edit.checksum)
            except Exception as error:
                message = str(error)
                if "conflict" in message.lower() or "checksum" in message.lower():
                    raise HTTPException(409, {"message": "The page changed concurrently. Reload and merge your draft."})
                log.error("Basic Memory write failed: %s", error)
                raise HTTPException(503, {"message": "Basic Memory could not save the note. Your draft is preserved; try again."})
            store.refresh(edit.path)
            if edit.path not in store.notes:
                raise HTTPException(502, "Basic Memory accepted the write but the file is not available yet")
            if existing is None or existing.checksum != store.read(edit.path).checksum:
                record_summary(config.root, edit.path, store.read(edit.path).content,
                               edit.summary or (describe_edit(existing.content, result["content"]) if existing else "Create page"))
            schedule_wiki("save")
            return note_response(edit.path)

    @app.get("/api/search")
    async def search(q: str = "", limit: int = 15):
        if not q.strip():
            return {"results": [], "mode": "hybrid", "available": True}
        try:
            result = await memory.search(q[:1000], max(1, min(limit, 30)))
            if isinstance(result, dict) and "result" in result and isinstance(result["result"], dict):
                result = result["result"]
            rows = result.get("results", [])
            output, seen = [], set()
            for row in rows:
                entity = row.get("entity")
                path = row.get("file_path") or row.get("path") or (entity.get("file_path") if isinstance(entity, dict) else None)
                if path not in store.notes:
                    permalink = row.get("permalink", "")
                    path = next((p for p, n in store.notes.items() if n.metadata.get("permalink") == permalink), None)
                if not path or path in seen:
                    continue
                seen.add(path)
                snippet = ""
                for context in (row.get("matched_chunk"), row.get("content"), row.get("snippet"), row.get("matched_text"), store.notes[path].metadata.get("description", "")):
                    if isinstance(context, dict):
                        context = context.get("text") or context.get("content")
                    if isinstance(context, str) and context.strip():
                        snippet = context
                        break
                note = store.notes[path]
                output.append({"path": path, "title": note.title,
                    "metadata": jsonable_encoder({key: note.metadata[key] for key in ("type", "status", "tags") if key in note.metadata}),
                    "modified": datetime.fromtimestamp(note.modified, timezone.utc).isoformat(),
                    **search_preview(store, path, snippet, q[:1000]), "score": row.get("score", 0)})
            return {"results": output[:limit], "mode": "hybrid", "available": True}
        except Exception as error:
            log.error("Search failed: %s", error)
            return JSONResponse({"results": [], "mode": "hybrid", "available": False, "message": "Search is temporarily unavailable while Basic Memory starts or indexes notes."}, status_code=503)

    @app.get("/api/graph")
    async def graph(path: str = ""):
        edges = set()
        for origin, note in store.notes.items():
            if PurePosixPath(origin).name in {"index.md", "log.md"}:
                continue
            for link in note.links:
                target = store.resolve(origin, link)
                if target in store.notes and target != origin and PurePosixPath(target).name not in {"index.md", "log.md"}:
                    edges.add((origin, target))
        if path:
            edges = {edge for edge in edges if path in edge}
            chosen = {n for edge in edges for n in edge} | ({path} if path in store.notes else set())
        else:
            chosen = {p for p in store.notes if PurePosixPath(p).name not in {"index.md", "log.md"}}
        chosen = set(sorted(chosen)[:200])
        return {"nodes": [{"id": p, "title": store.notes[p].title, "type": str(store.notes[p].metadata.get("type", "note"))} for p in sorted(chosen)],
                "edges": [{"source": a, "target": b} for a, b in sorted(edges) if a in chosen and b in chosen]}

    @app.get("/api/changes")
    async def changes(since: int = 0):
        health = await memory_status()
        return {"revision": store.revision, "changed": store.revision != since, "navigation": navigation_status(),
                "basic_memory": health}

    @app.get("/api/asset")
    async def asset(path: str):
        try:
            file = store.file(path, markdown_only=False)
        except ValueError as error:
            raise HTTPException(400, str(error))
        if not file.is_file():
            raise HTTPException(404, "Attachment not found")
        media = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        inline = media in {"image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"}
        return FileResponse(file, media_type=media, filename=None if inline else file.name)

    @app.post("/api/check")
    async def check_paths(request: CheckPaths):
        if request.deferrals and (not request.finish or any(not value.strip() or len(value) > 240 for value in request.deferrals.values())):
            raise HTTPException(400, "Use finish with a 1–240 character reason per deferred path")
        if request.finish:
            try:
                completion.refresh_catalog(store, () if request.all else request.paths)
            except ValueError as error:
                raise HTTPException(400, str(error))
        paths = select_paths(store, request.paths, request.all,
                             completion.tracked_paths(store) if request.finish else ())
        if set(request.summaries) - set(paths) or any(not value.strip() or len(value) > 160 for value in request.summaries.values()):
            raise HTTPException(400, "Summaries must describe selected pages and contain 1–160 characters")
        results = []
        growth = None
        async with write_lock:
            for path in paths:
                if path not in store.notes:
                    continue
                note = get_note(path)
                result = check(store, path, note.content, fix=request.fix)
                if request.fix and result["changed"] and not result["errors"]:
                    if note.metadata.get("locked") is True:
                        raise HTTPException(423, "This note is locked")
                    await memory.write(path, result["content"], note.checksum)
                    store.refresh(path)
                results.append({"path": path, **result})
            if request.finish and not any(r["errors"] for r in results):
                try:
                    growth = completion.review(store, paths, request.deferrals)
                except ValueError as error:
                    raise HTTPException(400, str(error))
                for path, summary in request.summaries.items():
                    if path in store.notes:
                        record_summary(config.root, path, store.read(path).content, summary)
                # Navigation should reflect saved edits even when completion needs cleanup.
                schedule_wiki("finish")
        return {"results": results, "errors": sum(r["errors"] for r in results),
                "warnings": sum(r["warnings"] for r in results), "navigation": navigation_status(),
                **({"growth": growth} if growth is not None else {})}

    static = Path(__file__).parent / "static"
    if (static / "assets").exists():
        app.mount("/assets", StaticFiles(directory=static / "assets"), name="assets")

    public_assets = {
        "ios-home-screen.css": "text/css",
        "ios-home-screen.js": "text/javascript",
        "manifest.webmanifest": "application/manifest+json",
        "offline.html": "text/html",
        "favicon.svg": "image/svg+xml",
        "favicon.ico": "image/vnd.microsoft.icon",
        "apple-touch-icon.png": "image/png",
        "icons/icon-192.png": "image/png",
        "icons/icon-512.png": "image/png",
        "icons/maskable-192.png": "image/png",
        "icons/maskable-512.png": "image/png",
    }

    async def public_asset(request: Request):
        path = request.url.path.lstrip("/")
        file = static / path
        if not file.is_file():
            raise HTTPException(404, "Application asset not found")
        if path == "manifest.webmanifest":
            manifest = json.loads(file.read_text())
            for key in ("id", "start_url", "scope"):
                manifest[key] = config.base_path + "/"
            for icon in manifest["icons"]:
                icon["src"] = config.base_path + icon["src"]
            return Response(json.dumps(manifest), media_type=public_assets[path], headers={"Cache-Control": "no-cache"})
        if path == "offline.html":
            return Response(shell_html(file), media_type="text/html", headers={"Cache-Control": "no-cache"})
        return FileResponse(file, media_type=public_assets[path], headers={"Cache-Control": "no-cache"})

    def shell_html(file):
        # Render only this app's explicit shell fields, including Vite's relative asset references.
        html = file.read_text().replace('<meta name="kb-base-path" content="" />',
                                        f'<meta name="kb-base-path" content="{config.base_path}" />')
        html = html.replace('src="./', f'src="{config.base_path}/').replace('href="./', f'href="{config.base_path}/')
        return html.replace('<base href="/" />', f'<base href="{config.base_path}/" />')

    for path in public_assets:
        app.add_api_route(f"/{path}", public_asset, methods=["GET", "HEAD"], include_in_schema=False)

    @app.api_route("/sw.js", methods=["GET", "HEAD"], include_in_schema=False)
    async def service_worker(request: Request):
        if config.base_path and request.scope["kb_original_path"] == "/sw.js":
            # Existing root installations update to a worker with no fetch handler.
            # Retire only the old Knowledge root-shell caches, never other apps' data.
            script = """/* Retire the legacy knowledge-shell- root worker. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (/^knowledge-shell--?[a-f0-9]{20}$/.test(name)) await caches.delete(name);
  }
  await self.registration.unregister();
})()));
"""
            return Response(script, media_type="text/javascript", headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})
        files = [static / name for name in ("index.html", "sw.js", *public_assets)]
        if not all(file.is_file() for file in files):
            raise HTTPException(503, "The browser assets have not been built")
        # A rebuild changes the worker bytes, so its next activation drops the old shell cache.
        version = hashlib.sha256(b"".join(file.read_bytes() for file in files)).hexdigest()[:20]
        script = (static / "sw.js").read_text().replace("__KB_SHELL_VERSION__", version)
        return Response(script, media_type="text/javascript", headers={
            "Cache-Control": "no-cache",
            "Service-Worker-Allowed": config.base_path + "/",
        })

    @app.get("/{path:path}")
    async def frontend(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Unknown API route")
        if path.startswith(("assets/", "icons/")) or (path and not path.startswith("notes/") and PurePosixPath(path).suffix):
            raise HTTPException(404, "Application asset not found")
        if not (static / "index.html").exists():
            raise HTTPException(503, "The browser assets have not been built")
        return Response(shell_html(static / "index.html"), media_type="text/html", headers={"Cache-Control": "no-cache"})

    return app


def select_paths(store: Store, paths: list[str], all_pages: bool = False, previous_paths=()):
    catalog = set(store.notes) | set(previous_paths)
    if all_pages or not paths:
        return sorted(catalog)
    chosen = set()
    for path in paths:
        path = path.rstrip("/")
        if path in catalog:
            chosen.add(path)
        else:
            matches = {p for p in catalog if p.startswith(path + "/")}
            if not matches:
                raise HTTPException(404, f"No knowledge pages at {path}")
            chosen.update(matches)
    return sorted(chosen)
