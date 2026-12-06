# Contributing to Shelf

Shelf serves a Markdown content directory through a Python application and a TypeScript browser.
Keep development and test content separate from personal libraries.
Use a temporary content root and Basic Memory project when testing writes or generated navigation.

- Share validation between the browser and CLI in `src/kb/`.
- Use Basic Memory for search, revision-aware saves and navigation projection.
- Keep credentials, account-specific addresses and local content out of source, examples and rendered output.
- Build from the repository root with `(cd frontend && npm ci && npm run build)` before backend or packaging checks.
- Install development dependencies with `uv sync --locked` and run `uv run pytest`.
- Build the wheel with `uv build --wheel`; see [setup](docs/setup.md) for installation and smoke checks.
- Keep generated `src/kb/static/`, `frontend/node_modules/` and distribution archives out of commits.

Read [Shelf design](docs/shelf-design.md) before changing the interface.
