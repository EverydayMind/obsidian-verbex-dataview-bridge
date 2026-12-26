# Verbex Dataview Bridge

An Obsidian plugin that lets the [Verbex](https://github.com/everydaymind) AI agent run **read-only Dataview (DQL) queries**, look up the fields of your notes before it writes a query, and report the **source note of every result row**, so a result that touches an AI-private note can be refused as a whole.

It is a small provider for the agentinterop protocol (v1). It has no commands, no editor features and no network access.

## Requirements

- **Verbex 0.2.0 or later** (the first Verbex release that hosts Bridges; it advertises `host-capabilities-v1`). Without it the Bridge offers no tools and shows one notice per session when an older Verbex is enabled: "Verbex Dataview Bridge needs a newer Verbex." **Verbex 0.2.1 or later is recommended**: it counts each source note once per chat turn (see Known limits).
- **Dataview** 0.5.x (tested against 0.5.68 and 0.5.70), enabled, with its index built.

## What it adds to Verbex

Three read-only tools (approved once in Verbex like any plugin tool):

| Tool | What it does |
| --- | --- |
| `fields` | Lists the fields of the notes a `FROM` source selects (frontmatter and inline fields): how many notes have each field, the value type (text, number, date, link, list) and the most common values, plus task fields such as `due`. The agent calls it before writing a query when it is not sure of your field names or values. |
| `query` | Runs one DQL query (`TABLE`, `LIST`, `TASK`, `CALENDAR`, up to 8,000 characters) and returns the result as Markdown. Optional `origin` is a vault path of a Markdown note used as `this`. |
| `render_note_blocks` | Takes a Markdown note path, finds its fenced `dataview` blocks (at most 20) and runs each with that note as `this`. Returns every block's start line, DQL and result or error. |

It also ships the **Obsidian Dataview Guide** Skill (English and Korean) for Verbex: how to find field names first, test a query before writing it into a note, and avoid the common DQL traps.

The tool list does not depend on whether Dataview is on, so toggling Dataview never asks you to approve the plugin again. When Dataview is off, still indexing, or lacks an API a tool needs, the tool is hidden from the agent for that request and Verbex's tool settings show why.

## What you can ask

Ask Verbex in your own words. The agent checks your field names with `fields`, writes the DQL, runs it with `query`, and answers from the result. For example (folder and field names are only examples):

| You ask | What runs |
| --- | --- |
| "Show the projects in progress with their owner and due date." | `TABLE owner, due FROM "Projects" WHERE status = "in progress" SORT due ASC` |
| "How many meetings of each kind did we have?" | `TABLE WITHOUT ID key AS "Kind", length(rows) AS "Meetings" FROM "Meetings" GROUP BY kind SORT length(rows) DESC` |
| "Which meetings did Jane attend?" | `LIST FROM "Meetings" WHERE contains(attendees, [[Jane]])` |
| "Who attended the most meetings?" | `TABLE WITHOUT ID person AS "Person", length(rows) AS "Meetings" FROM "Meetings" FLATTEN attendees AS person GROUP BY person SORT length(rows) DESC LIMIT 5` |
| "Total spending per category in Budget." (inline fields `category::`, `amount::`) | `TABLE WITHOUT ID key AS "Category", sum(rows.amount) AS "Total" FROM "Budget" GROUP BY category` |
| "Open tasks due in the first week of August, by note." | `TASK FROM "Daily" WHERE !completed AND due >= date(2026-08-03) AND due <= date(2026-08-09)` |
| "What does this dashboard show right now?" | `render_note_blocks` on the open note |
| "Why is the table in this note empty? Fix it." | `fields` to find the real field names, `query` to test the fix, then a normal Verbex edit you approve |

### Writing a query into a note

Ask for a query and where to put it, for example "add a list of the meetings this person attended to this note, so it also works when I copy it to other people's notes". The agent tests the query with that note as `this` before it proposes the edit, and runs the note's blocks again afterwards. With Verbex 0.10.1 or later, the agent is also pointed to `render_note_blocks` after it saves a note with a `dataview` block. Queries meant to be copied between notes use `this`:

```dataview
LIST FROM "Meetings" WHERE contains(attendees, this.file.link) SORT date DESC
```

```dataview
TASK FROM "Daily" WHERE !completed AND due < this.file.day
```

```dataview
TABLE status AS "Status", owner AS "Owner" FROM "Projects" WHERE contains(this.related, file.link)
```

Verbex's chat renders `dataview` blocks live against the note that is open. A query written for other notes can therefore show "No results" in the chat, so the Skill tells the agent to show such a query as plain text and say which note it was tested with.

## What the results look like

- Dates are ISO (`2026-11-06`, `2026-11-06 14:30`), lists and objects are plain text rather than HTML, and tables have one row per line without column padding. Values are rendered with Dataview's own Markdown renderers.
- Tasks of an ungrouped `TASK` query are listed under `From [[note]]:` lines, so the agent can name the note each task came from.
- A result that looks right although it is not begins with the problem and the way to correct it: a `GROUP BY` that groups nothing, a `SORT` behind `GROUP BY` that orders nothing, a text compared with a link, a field that none of the selected notes has, or a property of the note itself (`this.…`) that is still empty.
- Short `Note:` lines state facts the agent would otherwise miss: a column that is empty in every row (after `GROUP BY`, fields are read as `rows.field`), `SORT` or `WHERE` on a name defined with `AS` (Dataview evaluates them before it builds the columns), `SORT` by a constant text, `WITHOUT ID` hiding the group key, `this` used without `origin`, how many rows the text shows when it was cut, and that Dataview has no `count()`.
- A result is cut at 20,000 characters, and the text says so.

## Read-only, DQL only

- Nothing in your vault is changed.
- **DataviewJS is never executed.** `dataviewjs` blocks and inline queries (`` `= ...` ``, `` `$= ...` ``) are listed by `render_note_blocks` as "not executed". It only reads their text, names a `dv.pages(…)` source that Dataview cannot read, and says when the settings of Dataview keep such a block or an inline query from showing a result. `query` refuses code fences, `dataviewjs`, `$=` and anything that does not start with `TABLE`, `LIST`, `TASK` or `CALENDAR`.

## Privacy behaviour

Verbex refuses a tool result when any note the result came from is marked AI-private. For that, the Bridge reports the source notes of every result (`dev.agentinterop/evidencePaths`):

- **TABLE and LIST** run with Dataview's `forceId` so every row keeps the link of the note it came from. `WITHOUT ID` is honored in the text you see, but the source notes are still reported.
- **TASK** reports each task's file (children and groupings included). **CALENDAR** reports each entry's note.
- **GROUP BY** rows are group keys, not notes, so the Bridge reports a superset: every note the query's `FROM` selects. This applies whenever the query has a `GROUP BY` clause, also when a later `FLATTEN` makes Dataview treat the rows as notes again. The Bridge reads `FROM` with a conservative scanner (folders, tags, links, `outgoing()`, `-`/`!`, `and`/`or`, parentheses; `//` comment lines are skipped); a query without `FROM` reads the whole vault. If it cannot tell what `FROM` selects, or the superset is larger than 150 notes, the query is refused.
- **`fields`** reports every note it summarized.
- A result reports at most **150** source notes. When the rows come from more, rows are kept in order until the 150th distinct note and the rest are dropped; the text says how many rows were returned.
- `origin` (or the note given to `render_note_blocks`) is always included.

**Known limits**

- Values read through links from *other* notes are not traced. For example, in `TABLE author.name` where `author` links to another note, that note is not reported as a source. Prefer fields of the queried notes themselves when privacy matters.
- Whether a result is refused depends on which notes end up in it. A query whose condition excludes an AI-private note is not refused, so repeated queries can learn, one condition at a time, whether a private note matches. The private note's text is never returned.
- Every source note counts toward how many notes Verbex reads in one chat turn (200). Verbex 0.2.0 counts the same note again on every request of a turn, so one or two results with about a hundred source notes can stop the turn with "ReadGrant cumulative budget exceeded". Verbex 0.2.1 counts each note once per turn; there a turn stops only when it really reads more than 200 different notes, for example when the agent goes through the vault folder by folder. Keep `FROM` narrow and use `LIMIT`.

## Settings

The settings tab only shows status: whether Verbex supports the Bridge, whether Dataview is enabled (and its version), whether each tool can run right now, and the Skills offered to Verbex.

## Build

```
npm ci
npm run typecheck
npm run lint
npm run lint:no-node-types   # lint as the Obsidian review bot does, without @types/node
npm test
npm run build        # main.js and dist/ (not minified, on purpose)
npm run build:repro  # builds twice and compares hashes
npm run release:check
```

The Skill data in `src/provider/agent-assets.generated.json` is generated from `agent-skills/` by the Verbex generator (`npx tsx scripts/plugin-skills.ts generate|check <this repository>` from the Verbex repository). The copy of the `host-capabilities-v1` contract in `contracts/` is owned by Verbex and compared with its manifest by `npm test`.

## License

MIT
