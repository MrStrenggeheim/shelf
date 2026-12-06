# Set up Shelf

These commands assume a Unix shell, Python 3.12 or newer and uv.
Building from a checkout also needs npm and Node.js 22.12 or newer.
Run both Shelf and Basic Memory as the same user so they share the project registration and can read and write the same Markdown files.

## Install the commands

Install Shelf with the [release wheel command](../README.md#install).
To build it yourself instead, run these commands from the repository root.
Build the browser first so Hatch can include its output in the package.

```sh
(cd frontend && npm ci && npm run build)
uv build --wheel --out-dir dist
```

Pass the exact wheel path printed by the build to uv, especially if `dist/` contains older versions.
For a first install with only the newly built wheel in that directory, run `uv tool install dist/agent_kb-*.whl`.
With Shelf installed, add the Basic Memory service and CLI:

```sh
uv tool install 'basic-memory==1.0.0'
uv tool update-shell
```

Open a new shell if uv updated your PATH.
Check that `kb --help` and `bm --version` work.
The wheel contains the web interface, Python backend and CLI.
Basic Memory is a separate tool and Shelf's navigation worker uses its Python environment.
For both a source archive and a wheel built from that archive, run `uv build` after the frontend build.

## Bootstrap a library

Choose a **new** directory for this example.
The project name in Shelf's YAML, the Basic Memory registration and the MCP startup command must match.
Installing either tool alone leaves this registration to you.

```sh
export KB_ROOT="$HOME/shelf-notes"
mkdir -p "$KB_ROOT/.kb"
cat > "$KB_ROOT/.kb/config.yaml" <<'YAML'
project: shelf-demo
YAML
cat > "$KB_ROOT/welcome.md" <<'MARKDOWN'
---
title: Welcome
type: reference
description: First page in this library.
status: stable
---

# Welcome

This page belongs to my Shelf library.
MARKDOWN
kb --root "$KB_ROOT" check welcome.md
bm project add shelf-demo "$KB_ROOT" --local
```

Expect one checked page with zero errors and warnings.
Registration indexes existing files and may download an embedding model on first use.
For an existing library, preserve its Markdown and `.kb/` files and check `bm project list` before registering it.
Shelf generates `index.md` and `log.md` during navigation refresh.

## Start and verify

In one terminal start Basic Memory:

```sh
bm mcp --transport streamable-http --host 127.0.0.1 --port 8766 --project shelf-demo
```

In another terminal start Shelf:

```sh
export KB_ROOT="$HOME/shelf-notes"
kb serve --host 127.0.0.1 --port 8765
```

Open [the local reader](http://127.0.0.1:8765), select Welcome and search for a word from its body.
In Source, add an observation, enter a short change summary and save.
Initial indexing makes files searchable. The generated change log records revisions accepted by Basic Memory, including this first save.
In a third terminal run:

```sh
export KB_ROOT="$HOME/shelf-notes"
kb status --json
kb finish welcome.md --summary 'welcome.md=Record first observation'
kb status --json
```

Look for `basic_memory.available`, `application.ok` and a completed navigation refresh without an error.
Finish can return while the refresh is pending.
The online CLI contacts Shelf on loopback port 8765 by default.
For another port, set `KB_PORT` in the server and CLI terminals, or pass `--port` to each subcommand.
An explicit `kb --root DIR check --all` checks local files without either service.
An explicit `kb --root DIR finish …` runs the navigation worker synchronously and needs the Basic Memory installation and project registration.

## Configuration and hosting

| Setting | Purpose |
| --- | --- |
| `KB_ROOT` | Content root containing Markdown and optional `.kb/config.yaml`; defaults to `~/knowledge`. |
| `KB_DATA` | Shelf runtime data directory; defaults to `~/.local/state/kb`. |
| `KB_PORT` | Loopback port for the server and online CLI; defaults to 8765. |
| `KB_PROJECT` | Overrides YAML `project`; defaults to `knowledge` when neither is set. |
| `KB_MEMORY_URL` | Overrides YAML `memory_url`; default MCP endpoint is `http://127.0.0.1:8766/mcp`. |
| `KB_MEMORY_PYTHON` | Overrides YAML `memory_python` for installations where the Basic Memory interpreter cannot be found beside the resolved `bm` launcher. |
| `KB_READER_URL` | Overrides YAML `reader_url`; defaults to loopback at the Shelf port. Include any proxy prefix. |
| `KB_BASE_PATH` | URL prefix such as `/shelf`; omit for root hosting. |

For prefix hosting, set `reader_url` to the full reader URL, set `KB_BASE_PATH=/shelf`, and forward the prefix unchanged from the reverse proxy.
The same bundle serves assets, navigation, API routes and the service worker under the prefix.
Root note links redirect there, and loopback health and CLI API routes remain available.
Restrict reader access at the proxy or private network boundary and keep MCP on loopback.

## Optional systemd user services

The [Basic Memory](../deploy/basic-memory.service) and [Shelf](../deploy/kb-app.service) examples use the library and project name above and uv's default executable directory, `~/.local/bin`.
Complete the bootstrap first.
Adapt the paths if `uv tool dir --bin` reports a different location.
Set matching project and root values in the units and library configuration if you chose different names.
Stop the foreground processes before starting the units on the same ports.

```sh
mkdir -p ~/.config/systemd/user
cp deploy/basic-memory.service deploy/kb-app.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now basic-memory.service kb-app.service
journalctl --user -u basic-memory.service -u kb-app.service
```

Back up your content directory, including authored change summaries and finish checkpoints in `.kb/`.
To rebuild a registered project's search index use `bm project index shelf-demo`, then run `kb finish` on affected pages to refresh navigation.
