---
name: Obsidian Dataview Guide
description: Helps write Dataview queries (DQL) and run them read-only through Verbex Dataview Bridge to look up note data.
trigger_keywords: [dataview, dql, dataview query, dataview table, query notes, inline field]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-dataview-bridge__query
  - plg__verbex-dataview-bridge__render_note_blocks
required-plugins: [verbex-dataview-bridge, dataview]
---

Apply this skill when the user asks about writing Dataview queries, DQL (Dataview Query Language), or looking up note data with Dataview.

## Dataview overview

Dataview queries the Markdown files of an Obsidian vault like a database. It reads frontmatter (YAML), inline fields, tags and file metadata with DQL, a language that resembles SQL.

## Running queries (Verbex Dataview Bridge)

Two read-only tools run DQL for real. They never change a note.

- `query`: runs one DQL query. Arguments: `query` (DQL text, at most 8,000 characters, no code fences) and optional `origin` (vault path of a Markdown note that `this` refers to in the query).
- `render_note_blocks`: takes a Markdown note path, finds its fenced `dataview` blocks (at most 20), runs each one with that note as `this`, and returns every block's start line, DQL and result.

Rules to state honestly:

- Only DQL runs. `dataviewjs` blocks and inline queries (`` `= ...` `` or `` `$= ...` ``) are never executed; `render_note_blocks` lists them as "not executed". Do not claim a DataviewJS result.
- If Dataview is not enabled the tool answers with an error. Tell the user to turn Dataview on in Settings, Community plugins. If the error says the index is not ready, try again a little later.
- The results come from the Dataview index of the vault. Report what the result shows, and say so when the text was truncated or rows were cut.

## Notes the answer comes from (privacy)

Every row of a result is tied to its source note. If any source note is marked AI-private, Verbex refuses the whole result, not only that row.

- `WITHOUT ID` is fine. The source notes are still tracked.
- `GROUP BY` queries read every note that `FROM` selects, because the group keys do not name notes. The query is refused when it reads more than 256 notes or when the `FROM` source cannot be determined. Narrow `FROM` (a folder, a tag or a link) and try again.
- A result is cut at 256 distinct source notes (rows are kept in order and the rest are dropped; the text says how many rows were returned).
- Values read from other notes (for example `author.name` where `author` links to another note) are not traced. Prefer fields of the queried notes themselves when privacy matters.

## Query types

```
TABLE | LIST | TASK | CALENDAR
FROM source
WHERE condition
SORT order
LIMIT count
```

| Format | Use |
|------|------|
| `TABLE` | Table with columns and rows |
| `LIST` | Bulleted list |
| `TASK` | Checkbox task list |
| `CALENDAR` | Notes by date (listed as date and note link) |

## FROM (source)

| Syntax | Description | Example |
|------|------|------|
| `"folder-name"` | A specific folder | `FROM "Projects"` |
| `#tag` | A specific tag | `FROM #project` |
| `[[file-name]]` | Files that link to that file | `FROM [[Home]]` |
| `outgoing([[file-name]])` | Files that the file links to | |
| `-"folder"` | Exclude | `FROM "" AND -"Archive"` |
| `""` | Whole vault | |

Without `FROM`, a query covers the whole vault.

## WHERE (filter conditions)

```
WHERE status = "done"
WHERE due <= date(today)
WHERE contains(tags, "important")
WHERE file.name != "index"
WHERE !done                  // false or missing
WHERE progress > 50
```

### Commonly used functions

| Function | Description |
|------|------|
| `contains(field, value)` | Whether it contains the value |
| `length(list)` | Length of a list |
| `date(today)` | Today's date |
| `date(now)` | Current date and time |
| `dur(7 days)` | Duration literal |
| `dateformat(date, "yyyy-MM-dd")` | Date formatting |
| `choice(cond, a, b)` | Conditional branch |
| `default(field, "default value")` | Replace null |
| `round(num, decimals)` | Rounding |
| `join(list, ", ")` | List to string |

## SORT (ordering)

```
SORT due ASC
SORT file.mtime DESC          // most recently modified first
SORT priority DESC, due ASC   // multiple sort keys
```

## Examples

```dataview
TABLE status, due, owner
FROM "Projects"
WHERE status != "done"
SORT due ASC
LIMIT 20
```

```dataview
TABLE status AS "Status", (date(today) - due).days AS "Days left"
FROM #project
WHERE due >= date(today) - dur(7 days)
SORT due ASC
```

```dataview
LIST status
FROM "Projects"
WHERE contains(tags, "urgent")
```

```dataview
TASK
FROM "Projects"
WHERE !completed
```

```dataview
CALENDAR due
FROM "Projects"
WHERE due != null
```

## Inline fields

Declare an inline field anywhere in the Markdown body as `key:: value`:

```markdown
status:: in progress
due:: 2026-06-30
owner:: Jane Doe
```

## Guidelines for writing queries

- **Keep the FROM scope small**: a whole-vault query is slow on a large vault and, with `GROUP BY`, is refused above 256 notes. Narrow it with a folder or tag.
- **Use LIMIT** when there may be many results.
- **Guard against null**: if notes without the property cause errors, use `default(field, value)`.
- **Grouped results**: prefer `GROUP BY` on a field of the notes and keep `FROM` narrow.

## Response format

When you give the user a query to keep, wrap it in a `<verbex_block>` tag with a one-line description above it. When inserting into an existing file, set the `filename` attribute:

<verbex_block filename="path/file.md" language="markdown">
> Shows unfinished projects in ascending order of due date.

```dataview
TABLE status, due, owner
FROM "Projects"
WHERE status != "done"
SORT due ASC
```
</verbex_block>

Distinguish clearly between a suggested query, a file change the user approved, and a result that `query` or `render_note_blocks` actually returned. Do not hide errors, refusals or truncation.
