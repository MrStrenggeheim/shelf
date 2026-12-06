# /// script
# requires-python = ">=3.10"
# dependencies = ["vl-convert-python==1.9.0"]
# ///
"""Render a self-contained Vega-Lite file for Shelf at authoring time."""
import argparse
import json
from pathlib import Path

import vl_convert as vl


def palette(dark):
    ink, grid, accent = ("#e0e2e5", "#45484e", "#a9bfd7") if dark else ("#242629", "#dedfe1", "#29445e")
    return {
        "background": "transparent",
        "mark": {"color": accent},
        "text": {"color": ink},
        "view": {"stroke": None},
        "title": {"color": ink, "subtitleColor": ink},
        "axis": {"labelColor": ink, "titleColor": ink, "domainColor": ink, "tickColor": ink, "gridColor": grid},
        "legend": {"labelColor": ink, "titleColor": ink},
        "header": {"labelColor": ink, "titleColor": ink},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="editable .vl.json file")
    parser.add_argument("--pdf", action="store_true", help="also export a light print version")
    args = parser.parse_args()
    base = args.source.name.removesuffix(".vl.json")
    spec = json.loads(args.source.read_text())
    for name in ("light", "dark"):
        svg = vl.vegalite_to_svg(spec, config=palette(name == "dark"), allowed_base_urls=[])
        args.source.with_name(f"{base}.{name}.svg").write_text(svg)
    if args.pdf:
        pdf = vl.vegalite_to_pdf(spec, config=palette(False), allowed_base_urls=[])
        args.source.with_name(f"{base}.pdf").write_bytes(pdf)


if __name__ == "__main__":
    main()
