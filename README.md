<p align="center"><img src="frontend/public/favicon.svg" alt="" width="80" height="80"></p>
<h1 align="center">Shelf</h1>
<p align="center">A local-first Markdown knowledge browser and editor for Basic Memory.</p>

Read linked notes, search across your library, and edit pages in a browser while keeping the files in a directory you control.
The browser and the `kb` command use the same checks for metadata, links and page structure.

[Setup guide](docs/setup.md) · [Using Shelf](docs/usage.md) · [Browser installation](docs/install.md) · [License](LICENSE)

## Install

Install the wheel with uv and Python 3.12 or newer:

```sh
uv tool install https://github.com/MrStrenggeheim/shelf/releases/download/v0.9.22/agent_kb-0.9.22-py3-none-any.whl
```

The wheel includes the browser assets and installs the `kb` command.
To check existing Markdown files immediately, run `kb --root /path/to/notes check --all`.
For browser saves, search and generated navigation, follow the [setup guide](docs/setup.md) to install Basic Memory and register your notes directory.

## Build from source

From a source checkout, use Python 3.12 or newer, uv, and Node.js 22.12 or newer with npm.

```sh
(cd frontend && npm ci && npm run build)
uv build --wheel --out-dir dist
```

Install the wheel printed by the build with `uv tool install dist/agent_kb-0.9.22-py3-none-any.whl`.

## Develop

The wheel includes the [agent authoring instructions](src/kb/agent_kit/AGENTS.md) and [reference note template](src/kb/agent_kit/reference.md).
In the Python environment containing Shelf, locate both with `python -c "from importlib.resources import files; print(files('kb') / 'agent_kit')"`.

```sh
(cd frontend && npm ci && npm run build)
uv sync --locked
uv run pytest
```

The Python server and checker live in `src/kb/`.
Vite builds the TypeScript frontend into `src/kb/static/`.
See the [frontend development guide](frontend/README.md) for the development server and browser tests.

## License

Shelf uses the [PolyForm Noncommercial License 1.0.0](LICENSE).
