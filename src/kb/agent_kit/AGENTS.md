# Authoring Shelf notes

Read the collection's local conventions and current page before editing.
Use Basic Memory's revision checksum when saving an existing note.
Run `kb finish` on changed content pages with a short summary for each.

## Evidence

Use the [reference note template](reference.md) for a worked example.
Map stable, page-local keys under YAML `sources` to records with `title`, `resource` and optional short plain-text `notes`.
The resource identifies the work, for example a URL, file path or archive shelfmark.
A string value supplies only the resource.

- Place `[@key]` beside the supported claim for a numbered citation.
- Use `[@@key]` to include the explicit title before the number.
- First use determines the number. Reuse the same key across claims and both citation forms.
- Leave uncited sources in the mapping for unnumbered **Further reading** in declaration order.
- Use the canonical field names and one key per source. Avoid aliases and manual numbering.

When several pages need the same reference, maintain shared context on a reference page and link to it.
Each page resolves its citations from its own source mapping.

Migrate existing evidence one page at a time with human review.
Check the original claim, resource and locator before replacing a link or legacy source list.
Keep ambiguous evidence intact for review and avoid bulk rewrites.
