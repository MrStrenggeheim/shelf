"""The kb command uses the same checker as the browser."""

import argparse
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener


from .config import DEFAULT_PORT


def local_request(path, payload=None, timeout=45, *, port=DEFAULT_PORT):
    data = json.dumps(payload).encode() if payload is not None else None
    request = Request(f"http://127.0.0.1:{port}" + path, data=data,
                      headers={"Content-Type": "application/json"} if data is not None else {})
    with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:
        return json.load(response)


def main():
    parser = argparse.ArgumentParser(prog="kb", description="Knowledge browser and shared checks")
    parser.add_argument("--root", type=Path, help="Knowledge directory (default: ~/knowledge)")
    sub = parser.add_subparsers(dest="command", required=True)
    endpoint = argparse.ArgumentParser(add_help=False)
    endpoint.add_argument("--port", type=int, default=os.environ.get("KB_PORT", DEFAULT_PORT),
                          help="Shelf service port (default: KB_PORT or 8765)")
    for name in ("check", "fix", "finish"):
        command = sub.add_parser(name, parents=[endpoint])
        command.add_argument("paths", nargs="*")
        command.add_argument("--all", action="store_true", help="Check every page")
        command.add_argument("--json", action="store_true")
        if name == "finish":
            command.add_argument("--summary", action="append", default=[], metavar="PATH=DESCRIPTION",
                                 help="Short description of a changed page; repeat per page")
            command.add_argument("--defer", action="append", default=[], metavar="PATH=REASON",
                                 help="Record why new page/folder size excess is deferred; repeat per path")
    sub.add_parser("status", parents=[endpoint]).add_argument("--json", action="store_true")
    serve = sub.add_parser("serve", parents=[endpoint])
    serve.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    if args.command == "serve":
        import uvicorn
        from .config import load_config
        from .server import create_app
        uvicorn.run(create_app(load_config(args.root, port=args.port)), host=args.host, port=args.port, log_level="info")
        return
    if args.command == "status":
        import asyncio
        from .config import load_config
        from .memory import Memory
        config = load_config(args.root, port=args.port)
        result = {"root": str(config.root), "reader": config.reader_url, "basic_memory": asyncio.run(Memory(config).status())}
        try:
            result["application"] = local_request("/healthz", timeout=3, port=args.port)
        except (URLError, OSError):
            result["application"] = {"ok": False}
        print(json.dumps(result, indent=2) if args.json else f"Knowledge: {config.root}\nReader: {config.reader_url}\nApplication: {'running' if result['application'].get('ok') else 'not running'}\n{result['basic_memory']['message']}")
        if not args.json:
            navigation = result['application'].get('navigation', {})
            print("Navigation: " + ("pending" if navigation.get('pending') else "failed" if navigation.get('error') else "current"))
            if navigation.get('error'):
                print(f"Last navigation refresh failed: {navigation['error']}")
        return
    payload = {"paths": args.paths, "all": args.all, "fix": args.command in {"fix", "finish"}, "finish": args.command == "finish"}
    summaries = {}
    for item in getattr(args, "summary", []):
        path, separator, summary = item.partition("=")
        if not separator or not path or not summary.strip() or len(summary) > 160:
            parser.error("Use --summary 'path/to/page.md=Short change description' (1–160 characters)")
        summaries[path] = summary
    if summaries:
        payload["summaries"] = summaries
    deferrals = {}
    for item in getattr(args, "defer", []):
        path, separator, reason = item.partition("=")
        if not separator or not path or not reason.strip() or len(reason) > 240:
            parser.error("Use --defer 'path=Reason and cleanup trigger' (1–240 characters)")
        deferrals[path] = reason.strip()
    if deferrals:
        payload["deferrals"] = deferrals
    result = None
    if args.root is None:
        try:
            result = local_request("/api/check", payload, port=args.port)
        except HTTPError as error:
            print(f"Knowledge check failed: {error.code} {error.read().decode()}", file=sys.stderr)
            sys.exit(2)
        except (URLError, OSError) as error:
            if payload["finish"]:
                print(f"Cannot reach Shelf on loopback port {args.port}: {error}. Check that the service is running and loopback access is available. No navigation refresh was queued.", file=sys.stderr)
                sys.exit(2)
    if result is None:
        from .checks import check
        from .config import load_config
        from .store import Store
        from .server import select_paths
        config = load_config(args.root, port=args.port)
        store = Store(config)
        from . import finish as completion
        if payload["finish"]:
            completion.initialize(store)
        try:
            selected = select_paths(store, args.paths, args.all,
                                    completion.tracked_paths(store) if payload["finish"] else ())
        except Exception as error:
            print(str(error), file=sys.stderr)
            sys.exit(2)
        results = []
        for path in selected:
            if path not in store.notes:
                continue
            note = store.read(path)
            item = check(store, path, note.content, fix=payload["fix"])
            if payload["fix"] and item["changed"] and not item["errors"]:
                store.write(path, item["content"])
            results.append({"path": path, **item})
        result = {"results": results, "errors": sum(r["errors"] for r in results), "warnings": sum(r["warnings"] for r in results)}
        if payload["finish"] and not result["errors"]:
            import asyncio
            from .memory import Memory
            from .wiki import record_summary
            if set(summaries) - set(selected):
                parser.error("Summaries must describe selected pages")
            try:
                result["growth"] = completion.review(store, selected, deferrals)
            except ValueError as error:
                parser.error(str(error))
            for path, summary in summaries.items():
                if path in store.notes:
                    record_summary(config.root, path, store.read(path).content, summary)
            try:
                asyncio.run(Memory(config).wiki())
            except Exception as error:
                print(f"Navigation refresh failed: {error}", file=sys.stderr)
                sys.exit(2)
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        for item in result["results"]:
            for finding in item["diagnostics"]:
                if "growth" in result and finding["rule"] in {"page.lines", "folder.pages"}:
                    continue  # The grouped growth/debt report below explains these once per scope.
                line = f":{finding['line']}" if finding.get("line") else ""
                print(f"{finding['severity'].upper()} {finding['path']}{line} [{finding['rule']}] {finding['message']}")
        print(f"Checked {len(result['results'])} pages: {result['errors']} errors, {result['warnings']} warnings")
        growth = result.get("growth", {})
        for item in growth.get("pending", []):
            print(f"CLEANUP {item['scope']} {item['path']}: {item['before']} → {item['after']}; "
                  f"{item['added_excess']} added above limit {item['limit']}. "
                  f"Restructure or use --defer '{item['path']}=Reason and cleanup trigger'.")
        for item in growth.get("debt", []):
            print(f"DEFERRED {item['scope']} {item['path']}: {item['after']} (limit {item['limit']})")
            for record in item["records"]:
                print(f"  {record['recorded_at']} · {record['before']} → {record['after']} · {record['reason']}")
        navigation = result.get('navigation', {})
        if payload['finish'] and not result['errors'] and navigation.get('pending'):
            print("Navigation refresh queued in background; kb status shows progress.")
        if navigation.get('error'):
            print(f"Last navigation refresh failed: {navigation['error']}", file=sys.stderr)
    sys.exit(1 if result["errors"] or not result.get("growth", {}).get("ok", True) else 0)


if __name__ == "__main__":
    main()
