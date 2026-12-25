---
name: Obsidian Dataview Guide
description: Puts a table or list in a note that gathers notes or tasks by condition. It renews itself when the source changes and can group by person or property (a Dataview query). Runs and checks it through Verbex Dataview Bridge.
trigger_keywords: [dataview, dql, dataview query, dataview table, query notes, inline field]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-dataview-bridge__fields
  - plg__verbex-dataview-bridge__query
  - plg__verbex-dataview-bridge__render_note_blocks
required-plugins: [verbex-dataview-bridge, dataview]
---

Apply this skill when the user asks about writing Dataview queries, DQL (Dataview Query Language), or looking up note data with Dataview.

## Dataview overview

Dataview queries the Markdown files of an Obsidian vault like a database. It reads frontmatter (YAML), inline fields, tags and file metadata with DQL, a language that resembles SQL.

## Running queries (Verbex Dataview Bridge)

Three read-only tools inspect the index and run DQL. They never change a note.

- `fields`: inspect field names, types and common values before querying when they are unknown; optional `from` and `origin` narrow the source.

- `query`: runs one DQL query. Arguments: `query` (DQL text, at most 8,000 characters, no code fences) and optional `origin` (vault path of a Markdown note that `this` refers to in the query).
- `render_note_blocks`: takes a Markdown note path, finds its fenced `dataview` blocks (at most 20), runs each one with that note as `this`, and returns every block's start line, DQL and result.

## Workflow

1. Call `fields` if field names or values are uncertain.
   Match the user's words to the values `fields` lists (for example "in progress" is the listed value that means in progress). Filter with `=` on that value; do not exclude one value with `!=` unless the user asked for everything except it.
2. Run `query`, passing `origin` when using `this`.
3. Before inserting a query, run it with the target note as `origin` and inspect the result.
4. After insertion, check again with `render_note_blocks`.
5. To see what a note currently displays, use `render_note_blocks`; reading the file only shows query text.
6. Claim verification only for queries actually run. Do not call DQL DataviewJS.

## Pitfalls

- `count(...)` → `length(rows)`.
- `sum(1)` → `length(rows)`.
- Grouping tasks by person: when the name is a link in the task text → `GROUP BY outlinks[0] AS "Assignee"` (the first link in the text). With several links the first may not be the assignee.
- After GROUP BY, `sum(amount)` → `sum(rows.amount)`.
- `SORT Count DESC` (an AS alias) → `SORT length(rows) DESC`.
- `SORT "Count"` → sort by the expression.
- `WITHOUT ID length(rows) … GROUP BY status` → `WITHOUT ID key AS "Status", length(rows) … GROUP BY status`.
- `contains(attendees, "Jane")` → `contains(attendees, [[Jane]])`.
- Filtering task deadlines by note date → `TASK … WHERE due < date(2026-10-01)`.
- Guessing `status = "in progress"` → check actual values with `fields`.
- `FROM Projects` → `FROM "Projects"`.
- Counting across the whole vault folder by folder → each result's source notes count toward what Verbex reads in one turn; keep to the folders the user asked about.

Rules to state honestly:

- Only DQL runs. `dataviewjs` blocks and inline queries (`` `= ...` `` or `` `$= ...` ``) are never executed; `render_note_blocks` lists them as "not executed". Do not claim a DataviewJS result.
- If Dataview is not enabled the tool answers with an error. Tell the user to turn Dataview on in Settings, Community plugins. If the error says the index is not ready, try again a little later.
- The results come from the Dataview index of the vault. Report what the result shows, and say so when the text was truncated or rows were cut.

## Notes the answer comes from (privacy)

Every row of a result is tied to its source note. If any source note is marked AI-private, Verbex refuses the whole result, not only that row.

- `WITHOUT ID` is fine. The source notes are still tracked.
- Grouped `TABLE` and `LIST` queries read every note that `FROM` selects; grouped `TASK` uses task paths. TABLE and LIST are refused above 150 notes or when the source cannot be determined.
- A result is cut at 150 distinct source notes. Source notes count toward Verbex's per-turn reading limit; narrow FROM and use LIMIT.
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

- **Keep the FROM scope small**: a whole-vault query is slow on a large vault and, with `GROUP BY`, is refused above 150 notes. Narrow it with a folder or tag.
- **Use LIMIT** when there may be many results.
- **Guard against null**: if notes without the property cause errors, use `default(field, value)`.
- **Grouped results**: prefer `GROUP BY` on a field of the notes and keep `FROM` narrow.

Patterns to test with the intended origin:

```
LIST FROM "Projects" WHERE contains(attendees, this.file.link) SORT date DESC
TASK FROM "Daily" WHERE !completed AND due < this.file.day
TABLE status, owner FROM "Projects" WHERE contains(this.related, file.link)
TABLE WITHOUT ID key AS "Status", length(rows) AS "Count" FROM "Projects" GROUP BY status SORT length(rows) DESC
```

## Response format

When the request is to create or change a note, save the query in that note with a file tool and do not repeat the block in the answer. Only when showing a query for the current note in the chat, use `<verbex_block filename="…" language="markdown">`; chat executes it against the current note:

<verbex_block filename="path/file.md" language="markdown">
> Shows unfinished projects in ascending order of due date.

```dataview
TABLE status, due, owner
FROM "Projects"
WHERE status != "done"
SORT due ASC
```
</verbex_block>

For another note's query, including a template using `this`, wrap the entire `dataview` block in a four-backtick `text` fence. State which note was tested and the result.

Distinguish clearly between a suggested query, a file change the user approved, and a result that `query` or `render_note_blocks` actually returned. Do not hide errors, refusals or truncation.
