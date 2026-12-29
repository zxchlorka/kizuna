# Changelog

Notable changes per release. Each heading matches a git tag, so `git show v0.5.0`
gives the same notes from the command line.

## v0.19.1 — 2026-12-29

- Settings end with **About**: the project on GitHub, and an email and
  Telegram for questions and suggestions.
- Both READMEs describe the map.

## v0.19.0 — 2026-12-28

### Map

- A map draws saved links and Postgres foreign keys together. **Map** opens
  it from the list of connections or from an open connection, and **Show on
  map** opens it on the current table.
- Up to 40 linked objects stand as layers: Kafka, Postgres and Redis side by
  side. A click lights up the links of an object and lists them, a click on a
  line shows the link, and a saved one can be edited there.
- A larger map starts as groups: the schemas of a database, or tables that
  are linked with each other, called after the most linked one. A click opens
  a group, a click on a line opens both of its groups.
- With Shift, a click or a frame selects several groups or objects, and
  **Show selected** leaves only them. The address keeps the selection.
- A double click puts an object in the centre with its fields: what leads to
  it on the left, where it leads on the right. `+N` opens neighbours further
  out.
- Foreign keys and links can be switched off separately, and the search finds
  a table, topic or key pattern. Tables without links are not drawn.
- The map of everything reads foreign keys only of databases that are linked
  or open.

### Postgres

- A foreign key no longer leads to a wrong table when two tables of one
  schema have keys with the same name. A key of several columns joins each
  column with its own pair.
- Primary keys, foreign keys and **Referenced By** are shown to a user who may
  only read the tables. Before, such a user saw none of them.
- The structure of a table opens faster in a large database: about 0.04 s
  instead of 1 s with 300 tables.
- A `uuid` of any version can be saved. Before, versions 6, 7 and 8 were
  refused.

## v0.18.1 — 2026-12-25

### Postgres

- `date` and `timestamp` have no time zone and are shown without one:
  `2026-12-26`, not `2026-12-26T00:00:00Z`. The table no longer moves a
  `date` to the local time zone. `timestamptz` is unchanged.
- `time`, `interval`, ranges, `bit`, `tsvector`, `box`, `circle` and the
  other geometric types are shown as Postgres prints them, not as objects.
  `xml`, `macaddr` and `bytea` are no longer base64, and a `uuid` in the SQL
  console is no longer a list of numbers.
- Saving an edited `bytea` or `xml` cell stores what the cell shows. Before,
  the cell held base64, and saving it wrote that base64 to the database.
- `NaN` or `Infinity` in a float column no longer breaks the whole result.
  An infinite `numeric` is no longer shown as 0, and typing `Infinity` into a
  number cell no longer stores NULL.
- A row with a `date` in its primary key can be edited and deleted, and
  `interval`, range and large `oid` values can be saved.

## v0.18.0 — 2026-12-25

### Links

- **Create link** looks for the clicked value in the open tabs and in the
  Redis keys loaded in the tree, and offers the tables, topics and keys that
  hold it. Several can be ticked and saved at once.
- A Redis key can depend on a field of the message: with **Depends on a
  field**, `type = cookie` opens `c:*` and `type = partner` opens
  `partner:{partner_id}:*`. The values of the field are filled in from the
  loaded messages. A value without a key has no link.
- All fields of a key are read from the array element you clicked. Before,
  they could come from another element of the same list.
- **Find** for Redis asks which likely keys exist for the ids in the loaded
  messages and fills in the patterns. It uses the loaded keys; when there
  are none, it loads the first page. Values are not read.
- **Find** for Postgres lists the columns that hold the value. It looks only
  in columns an index starts with, at most 300 per search, in a read-only
  transaction. **Cancel** stops it on the server too.
- Linked values have a dotted underline in Kafka messages and columns,
  Postgres tables and SQL results. One link opens at once, several open a
  menu.
- Link menus show the icon of the database, the object and the connection.
- A tab opened from a Kafka message has a strip that leads back to that
  message, with the loaded pages and the search kept.
- A link to a Kafka topic that is already open searches the whole topic, not
  the range or partition left in the tab.

### Investigate

- One id on one screen: every linked table, key and topic with what it
  found, and the contents next to them. It starts from the menu of a linked
  value, from **Links** of a Redis key, or from an id typed in ⌘K.
- Only places joined by saved links are read, at most four at a time. Kafka
  is read for the last 24 hours by default. Each search can be cancelled,
  and a topic search goes on from where it stopped.
- Ids of different types in one field stay apart when the key depends on the
  type.

### Interface

- A pasted link opens its own object when the last tab belonged to another
  connection.
- **Back** in a Postgres table returns to a tab of another connection.

## v0.17.0 — 2026-12-17

### Links

- Right-click a field of an expanded Kafka message, in the table or in
  **Expand**, to follow its links or to create one from that field. The
  field is found by where you clicked, so two equal values in different
  fields stay apart.
- A Redis key can be built from several message fields with `{path}`
  placeholders, for example `device:{id_type}:{id}`.
- **Create link** is a short form: Field, To, Key and an **Opens** line that
  shows what the link opens for this message. **Save & open** follows it
  right away.
- The field tree and the target connection open in their own dialogs. The
  connection dialog has the type tabs, the search and the folders of the
  connection list.
- From a Redis key, the dialog lists only the ways this key can give a
  value: the `*` in the key, a hash or JSON field, the whole value, the
  element or the text you right-click. Each shows the value it gives now.
  The **Value from** list of modes is gone.
- Links in Settings are grouped by connection and database, folded, with a
  search.

### Kafka

- An own date-time picker replaces the browser one: a calendar, hours to
  milliseconds, **Now**. Pasted RFC 3339 times and epoch milliseconds are
  accepted and shown in local time.
- The toolbar reads a range: **From** and **To**, each a time or an
  offset, both included. **Newest** and **Oldest** only set the order.
  Browse, search and paging stay inside the range.
- **Search topic** no longer has its own start time; the toolbar range
  applies. The applied conditions and range show under the toolbar.
- The filter draft belongs to its tab. Before, a tab could show the
  conditions of another one.
- The message toolbar fits one line. Its **Refresh** is gone: the one in
  the topic header reloads the messages too.
- The export dialog keeps its buttons on screen with any number of
  columns. Before, the preview could cover **Download CSV**.
- Export: **Add all** takes every field the tree shows, or every field the
  name filter matches. **{} whole** on an object or array takes all of it
  as one JSON column.
- The export preview reads for at most 4 s and shows what it found. The
  download does not wait for it.

### Postgres

- **Filter tables** above the schemas finds tables by name, or by
  `schema.name`, in every schema the schema filter shows. **Enter** opens
  the exact match first, then one that starts with the text.

## v0.16.3 — 2026-12-15

### Interface

- Object tree icons keep 16×16 at the same left edge next to long names.
  Before, the row squeezed them and the column of icons stepped.
- A middle click closes an object tab or a connection tab, as in a browser.
  A console with an open transaction still asks first.

## v0.16.2 — 2026-12-10

### Kafka

- CSV export moves from the message toolbar to the topic header and opens
  its own dialog. The dialog has its own partition, **From** and **To**, and
  conditions, edited the same way as in the filter dialog. It opens with the
  partition, time seek, search or filter and table columns of the tab.
- **To** sets an upper time bound, so **From** and **To** together export
  the messages between two moments. The file always runs oldest first.
- Fields are chosen by clicking them in the JSON tree. A second click
  removes the field. The chosen columns show as chips in order. The
  **Add field** input is gone.
- A preview shows the first 5 rows of the file. It updates 400 ms after the
  last change and uses the same writer as the download.

## v0.16.1 — 2026-12-08

### Interface

- **+** sits right after the open connection tabs, as in a browser, and
  opens the connection list instead of a long dropdown. The list shows the
  same tabs with **Connections** active, so the search, folders and tags
  are at hand and the open connections stay where they were. Clicking a
  card opens it as a tab, or switches to it if it is already open.
  **Back** works the same way. Closing **Connections** returns to the last
  open connection. With nothing open, the list looks as before.

## v0.16.0 — 2026-12-04

### Interface

- A visual pass over every screen. Neutral graphite surfaces in both themes,
  with amber as the one accent: primary buttons, selection, warnings and
  unsaved cells. The graph-paper background, glows, corner brackets and
  amber hovers are gone. Hover is now a small surface step.
- Labels are in sentence case at 11px and up. Buttons, titles, labels and
  explanations use the interface font; monospace stays on data: hosts, keys,
  values, SQL and counts. Corners are rounded by size: 6px on tags, 8px on
  buttons and inputs, 12px on cards, 16px on dialogs.
- Colour marks categories. Environment tags are red for `production`, blue
  for `dev` and violet for `stage`. Tree and tab icons have one colour per
  object type. Postgres column types and Kafka message formats are tinted
  text, and Redis key types are soft chips. Kafka screens use amber instead
  of their own orange.
- The `production` banner is red, like the tag.
- Connection card: the address, user and tags read top to bottom. The type
  shows as a word, such as `Postgres` or `Dragonfly`, next to a steady status
  dot with the latency in milliseconds. Move, Edit and Delete appear on hover.
  A Kafka card shows its brokers instead of `:0/`.
- The SQL editor gutter and active line follow the graphite palette.
  **Explain** and **Analyze** have plain icons.
- Redis CLI: tables such as the `HGETALL` result span the full width, like a
  plain value. Long values are cut at the edge of their column and open on
  click.

### Links

- **Target connection** in Create link is a searchable list instead of a long
  dropdown. Type any words from the name, type, tag, folder or host, such as
  `stage redis`. Each row shows the type icon, environment tags, folder and
  address, so connections with the same name in different folders are told
  apart. Arrow keys and Enter pick one, and **Change** opens the list again.

## v0.15.1 — 2026-12-02

### Redis

- A Redis connection can be marked as Dragonfly. **Server** in the
  connection form switches between Redis and Dragonfly. A Dragonfly
  connection gets a violet dragonfly icon and a `DRAGONFLY` badge on its
  card, in the open connection chips, in ⌘K and in Recently deleted. It
  connects the same way as before, so switching does not ask for a new
  **Test**. Existing connections stay Redis until switched in Edit.

## v0.15.0 — 2026-12-02

### Kafka

- Schema Registry. A Kafka connection takes an optional Registry URL, with a
  username and password for basic auth. Values written by the Confluent
  protobuf serializer, a zero byte, a 4-byte schema ID and the message index
  before the protobuf, are read with the schema the Registry holds for that
  ID and shown as JSON with field names. Schemas that reference other subjects
  work. Browse, Search topic and the CSV export use it.
- Kizuna asks the Registry once per schema ID and keeps the schema. A failed
  ID is asked again after a minute at the earliest. When the Registry is down,
  the topic still opens and the values show as they did before.
- **Test** in the connection wizard checks the Registry too. The background
  health check does not, so a Registry outage never marks the connection down.
  Only protobuf is read: Avro and JSON Schema values show as before.
- **Add proto** reads values in the Confluent format as well: it skips the
  header the serializer puts in front of the protobuf.
- The **Add proto** dialog lists the last 10 `.proto` files attached or
  removed anywhere. A click attaches one to the current topic, so a removed
  file comes back without finding it on disk.
- Control bytes in text values, keys and headers show as small red hex codes,
  such as `00` or `1A`, instead of blanks or empty boxes. **Copy** still copies
  the value as it is.
- **Save loaded** writes every loaded message, narrowed by Filter loaded, to
  one JSON file, in the same layout as the search export.

### Connections

- A deleted connection goes to **Recently deleted** under the connection list
  for 30 days, counted from the delete, so a container restart or update
  keeps it. **Restore** brings back its settings, password, folder, attached
  `.proto` files and the links whose other end still exists. **Delete
  forever** asks for a second click. The toast after a delete has **Undo**.
- On an empty type tab, such as Kafka with no Kafka connections, **New Kafka
  connection** opens the wizard straight on the Kafka form. **New** in the
  header does the same on a type tab.

### Postgres

- An empty table shows its columns, types and filter row instead of a blank
  page.

## v0.14.2 — 2026-11-30

### Postgres

- The bottom bar of a table shows its full path, such as
  `shop.public.orders`. A click copies the path as is, without quotes. Each
  tab shows the path of its own table.

## v0.14.1 — 2026-11-24

### Kafka

- A `.proto` that is older than the producer still reads the topic. Fields
  the contract does not declare no longer turn the whole message into base64:
  they show in the JSON under their field number, such as `"17": "text"`, as a
  number, text, nested object or array, and Search topic and the CSV export
  see them too. A value stays base64 when most of its bytes do not fit the
  message type.

### Fixed

- The Produce dialog no longer scrolls sideways with long JSON. One long line
  stretched the dialog past the screen; preview lines now wrap on screen while
  the produced value stays as typed. The same fix applies to every dialog.

## v0.14.0 — 2026-11-20

### Kafka

- Protobuf messages are readable. **Add proto** in the topic header attaches
  a `.proto` file to the topic, and Kizuna picks its likely top-level message
  type: the first one no other message refers to. Another type can be chosen
  from the list, and the file can be replaced or removed. The contract is kept
  in the Kizuna config, per topic, until removed.
- Binary values are read as that message and shown as JSON, with the field
  names of the `.proto` and 64-bit integers kept exact. Columns, Filter loaded,
  Search topic, links and the CSV export all work on them as on JSON. JSON and
  text messages stay as they are; a value that does not fit the message type
  stays base64, so a wrong type never shows made-up fields.
- A file that does not compile shows the compiler error with its line. Only
  the well-known `google/protobuf` imports resolve; types from other files
  have to be in the same file.

### Fixed

- A 16-digit integer past 2^53, such as 9007199254740993, no longer shows
  rounded by one. The check for numbers a double cannot hold skipped anything
  shorter than 17 characters.

## v0.13.1 — 2026-11-09

### Kafka

- The export panel moved to the bottom-right corner and stays folded to one
  line, even with a single export, so it no longer covers the page. A click
  opens it.
- The cross is gone. A running export stops only through **Stop**, which warns
  first that the progress will be lost, since an export cannot resume.
  Finished exports are cleared with **Dismiss**.

## v0.13.0 — 2026-11-09

### Kafka

- Export chosen JSON fields of a topic to CSV. **Export** in the topic toolbar
  opens a list of field paths, pre-filled from the JSON columns added to the
  table, with the field picker beside each. The file covers what the toolbar
  shows: the selected partition, the seek offset or time read in the chosen
  direction, and the applied filter or search.
- The download is streamed, so a topic of hundreds of millions of messages
  goes straight to disk. It reads up to the end offsets taken at the moment
  you click, so an export of a live topic finishes.
- One column per field. A path through `[]`, such as `items[].id`, puts every
  element into one cell as a JSON array. A message with none of the fields is
  left out; a missing field leaves its cell empty. Integers above 2^53 keep
  their digits.
- A panel bottom-left shows each export as it runs: messages read of the
  total, rows written, the rate and the time left. An export can be stopped
  from there. Several exports fold into one line that opens on click.

## v0.12.3 — 2026-11-06

### Connections

- Folders keep the order you give them. Drag a folder onto the top or bottom
  third of another folder's header to place it before or after; the middle
  still drops it inside. Folders used to sort by name only. New and moved
  folders go to the end; existing folders keep their alphabetical order until
  you move one. Backed by `PUT /api/folders/arrange` and a `position` on each
  folder.
- A nested folder or connection can be dragged out again. Starting the drag
  showed the "move to top level" strip above the list, and that shift under
  the pointer made Chrome cancel the drag at once.
- The page scrolls while you drag near its top or bottom edge, faster closer
  to the edge, so a folder off screen is reachable. The browser alone scrolled
  only in a strip a few pixels tall.
- Creating a folder no longer switches to All. An empty folder now shows on
  every type tab and tag, ready for connections to be dragged in; a folder
  holding only connections a filter hides stays hidden. A search by name still
  shows only folders with matches, so creating a folder clears just the
  search.

## v0.12.2 — 2026-11-04

### Connections

- Folders fold on the Postgres, Redis and Kafka tabs and with a tag selected,
  not only on All. Any filter used to force every folder open with the chevron
  disabled; now only a search by name does, so a match never hides in a folded
  folder. The tabs share one folded state with All.

## v0.12.1 — 2026-11-03

### Navigation

- ⌘K / Ctrl+K opens the palette in any keyboard layout. It matched the
  character the key produces, which is `л` with a Russian layout, so the
  shortcut did nothing there; it now matches the physical K key.

### Docs

- Both READMEs spell the shortcut out: ⌘K on macOS, Ctrl+K on Windows and
  Linux.
- Updating is one command: `docker run --pull always` fetches the newest image.
  A plain `docker run` reuses the image already on the machine, so repeating
  the install command alone kept the old version.

## v0.12.0 — 2026-11-03

### SQL console

- A transaction now lives across runs. `BEGIN`, then the migration statement by
  statement, a `SELECT` to check it, and `COMMIT` at the end — each as its own
  Run — applies as one transaction. Before, every run took a different pooled
  connection, the pool threw the open transaction away, and nothing in it was
  applied. Outside a transaction a run still borrows a connection and returns
  it right after.
- A bar shows where the transaction stands: open, with Commit and Rollback;
  failed, where only Rollback gets out; or rolled back, after a Stop or a
  dropped connection undid it. Closing a tab with an open transaction asks
  first and rolls it back.
- A transaction left idle for 30 minutes — a closed browser, a forgotten tab —
  is rolled back, so it stops holding locks and a pool connection. The next
  run in that tab is refused once with the reason, so statements meant for the
  old transaction are never autocommitted. Running statements have no timeout,
  as before.
- Opening a failed or skipped statement's result no longer blanks the whole
  page. If a screen ever fails to render, it says so and offers a way back
  instead of leaving a white page.

### Connections

- Nested folders on the connection list: `Project → service → prod / dev /
  stage`, as deep as needed. Drag a connection onto a folder, or use Move to
  on its card; drop it on the left or right half of another card to set the
  order inside a folder. Deleting a folder moves its contents one level up.
- ⌘K shows each connection's folder path and matches on it.
- Tags stay as filters; Group by tag is replaced by folders.
- Picking another database in the Postgres switcher no longer saves a copy of
  the connection. The other database opens with the parent's current host and
  credentials and leaves nothing behind on the connection list.

## v0.11.1 — 2026-10-28

### Distribution

- A ready image is published on every release, to Docker Hub as
  `zxchlorka/kizuna` and to GHCR as `ghcr.io/zxchlorka/kizuna`, for amd64 and
  arm64. Trying Kizuna no longer means cloning the repository and building it:
  one `docker run` is the whole install, and an update is a `docker pull`.
- The image builds without emulation on any platform: the frontend is bundled
  once and Go cross-compiles, so the arm64 half of a release costs the same as
  the amd64 one.

### Docs

- The README starts from the published image and lists what the last few
  releases added — ⌘K, Show DDL, the Overview tabs, key comparison, offset
  reset — next to the source each belongs to.

## v0.11.0 — 2026-10-26

### Navigation

- ⌘K (Ctrl K elsewhere) jumps to any connection, table, view or topic from any
  page. Typing `ord` lists `public.orders` on every Postgres it is known on, and
  a second word narrows by connection: `orders stage`. It searches only what the
  browser already holds — connection names and the trees opened so far — so
  opening it never sends a query anywhere, production included.
- Redis namespaces are remembered from every tree you have opened, so `nms`
  finds `nms:*` on each connection that has it, even straight after a reload,
  and opens that connection already filtered. Keys themselves are never
  searched from here: Redis has no prefix index, and finding `nms:*` by SCAN
  means walking the whole keyspace.
- A `Go to… ⌘K` button sits in the header and the sidebar. Nobody discovers a
  shortcut they were never shown, so the button carries the hint, and the
  palette explains in one line what it can and cannot find.

### Connections

- The list can be searched by name, filtered by tag and grouped by tag. A tag
  click works like a label in Gmail: it shows only that tag, clicking it again
  shows everything, and ⌘/Shift-click adds a tag to the selection.

### PostgreSQL

- `DDL → Show DDL` prints the statement that recreates a table, view or
  materialized view: columns with defaults, identity and generated columns,
  primary, foreign, unique, check and exclusion constraints, indexes and the
  partition key — along with what changes behaviour without changing the
  shape: column collations, identity and serial sequence options such as
  `START WITH 100`, storage parameters, and a view's `security_invoker` and
  check option. Every name comes out schema-qualified, as `pg_dump` writes it,
  so the statement means the same thing wherever it is pasted, and a `serial`
  column is printed as `serial` instead of a `nextval()` default pointing at a
  sequence the output never creates. Triggers, grants and comments are not
  included.

### Kafka

- A consumer group's offsets can be reset on a topic — to the earliest
  retained message, to the end, or to the first message at or after a moment
  in time. The dialog says what that means in messages before anything is
  sent: "the group will re-read 1 200 messages", "the group will skip 6 unread
  messages". A group with live consumers is refused up front, naming how many
  are still attached, since Kafka only accepts the reset on an empty group. On
  a connection tagged `production` the group's name has to be typed to confirm.

## v0.10.0 — 2026-10-16

### Kafka

- Chosen JSON fields can be shown as their own columns. The `Value` column
  truncates exactly where the meaning starts, so twenty rows read
  `{"api_key":"","event_type":"batch","file":"/opt/log…` and none of them say
  which event they are. Pick a field — from the same tree the filters use — and
  it becomes a column of its own, before the raw payload rather than instead of
  it. A path through an array shows the first couple of values and a count; a
  dash means the field is absent, which on a mixed topic is how two different
  message shapes announce themselves. The set is remembered per connection and
  topic, because the fields worth seeing belong to the shape of that topic's
  messages.

### Redis

- Keys can be compared to find what they have in common. Not a diff — these
  keys did not change into one another — but the question behind it: two
  profiles carrying the same cookie or the same install id are two profiles
  that probably should have been one, and finding that across sixteen fields
  and four keys by eye is an afternoon. Up to five keys of the same type, with
  the shared values named above the table and highlighted inside it.
- A field holding a comma-separated list is compared element by element. The
  whole strings `a,b,c` and `a,d` differ while sharing the id `a`, and that
  shared id is the entire reason to open the screen.
- Every id under a namespace can be saved as a JSON list, named after the
  namespace it came from. Sample data — a few hundred device ids to drive a
  test or a generator — otherwise gets copied out of the tree by hand.
- Picking a key to compare no longer means typing one. Keys are uuids; a prefix
  is enough to find one, a list pasted from a log or a message becomes several,
  and the dialog no longer covers the tree a key's name is read from.

## v0.9.1 — 2026-09-20

### Fixed

- Test fixtures no longer carry captured data. A sampler fixture had been pasted
  from a live message and brought an internal hostname, a real product and a
  customer's search text along with it; the schema sampler is tested on the
  shape of a payload — nesting, arrays of objects, a null, an integer past
  2^53 — and never on what the values say, so every one of them is now invented.
  The same went for two comments naming internal hosts.
- The repository history was rewritten to remove those values from every commit
  and tag that carried them, so checking out an older tag no longer reproduces
  them.

## v0.9.0 — 2026-09-04

### Redis

- A cluster's Overview shows which slots each master owns. The Masters table
  already said how much a node held; it could not say which part of the keyspace
  to move off it, and moving slots is the only way a cluster is rebalanced. A
  ribbon over the whole 16384-slot space sits above the table, colourable by
  owner, by keys per slot, or by memory, and a slot nobody claims appears in the
  position it is missing from — the per-node figures cannot show that, because
  every node they list is present and healthy. The table gained the ranges, the
  slot count, the density and the replica count, the last of which is coloured
  like a fault when it is zero.
- Slot ownership is matched to a node by its cluster id rather than by the
  address it announces. Behind a proxy, inside Docker, or with
  `cluster-announce-ip` set, the announced address is not the address a client
  dialled, and matching those strings left every slot column empty while every
  other figure was right.
- Duplicating a key works on a connection that is not allowed to run `RESTORE`.
  `DUMP`/`RESTORE` remains the path taken first — it is atomic, one round trip
  per side, and the only one that carries a stream's entry ids exactly — but
  both are separate ACL permissions, and a user who creates keys all day is
  routinely refused them. Refused, the key is now rebuilt with the ordinary
  write commands that user does have.
- A key can be copied to another connection. Both ends are resolved on the
  server, so the contents never make a round trip through the browser and no
  exchange format had to be invented. A destination tagged production says so
  before the copy is made.
- Copying a key out of a read-only connection is offered, because it only reads
  it. Both the transfer and the new "copy as JSON" were hidden there, which
  removed the one thing that connection is for.
- A key can be copied as a JSON document for a chat or a file, in every type.
  It is read whole on the server: the viewer pages large collections, and a
  document assembled from the visible rows would be a truncated key wearing a
  full key's name.
- The "Scan more keys" control stays reachable when a filter matches nothing.
  It was rendered below an early return for "no keys", so it disappeared in the
  one case it exists for — a selective filter that found nothing in the first
  budgeted page. The rarer the key, the more certainly the button vanished.
- A key's memory badge is omitted rather than reading "0 B" when the server
  answers zero. Redis never does that for a key that exists; Dragonfly does, for
  small values.

### Kafka

- A topic scan says where it has got to: the share of the topic covered and the
  record time it has reached. A bare "scanned 3 770 403" on a topic of twelve
  billion answers neither how much is left nor whether the record being looked
  for is still ahead.
- Starting a scan on a very large topic warns that one pass covers a fraction of
  it, and offers a starting time in the same dialog. Setting one also turns the
  walk to run forwards, since a time is the point you want to begin from.
- The filter dialog says what two conditions over the same array mean: each is
  answered on its own, so they need not land on the same element.

### Workspace

- Tabs can be closed in bulk — close others, close to the right, or close all —
  from a right-click on any tab.

## v0.8.1 — 2026-08-25

### Fixed

- Values too large for a double are shown as they are stored, everywhere.
  An int64 id — a Postgres `bigint`, a snowflake in a Redis value or a Kafka
  payload — used to be rounded on its way to the screen: `2091885016401416192`
  read as `2091885016401416200`, an id matching no row and no key. Copying one
  out of Kizuna and looking it up found nothing.
- The rounding had several doors, all now closed. Every API response is parsed
  without putting numbers through a JavaScript `Number`, so a `bigint` column
  arrives with its digits intact. Postgres `json`/`jsonb` is read as the text
  Postgres renders instead of being decoded into a Go map, where each number
  became a float64 before it ever reached the browser — this covers the SQL
  console as well as the table view. A `numeric` amount keeps every digit in
  both directions, rather than losing the tail past the seventeenth.
- Pretty-printing re-indents the text instead of re-serializing a parse of it.
  The old path rounded any large integer inside the document, and in an editor
  it saved the rounded value back — so opening a value and pressing Save could
  change it.
- A Redis string is no longer treated as JSON just because it parses as JSON. A
  bare number is valid JSON, which is what turned the string viewer for a
  snowflake id into a JSON viewer and pulled it through the rounding above.
- Following a link out of a JSON field builds the key from the exact value, so a
  link on an id field lands on the key that exists.
- Searching Kafka by a field holding a large id compares digit for digit. A
  query for a rounded id no longer matches the message that stores a different
  one, and a `contains` search over such a field reads the real digits.

## v0.8.0 — 2026-08-19

### Postgres

- Connections can use TLS, from `prefer` through `verify-full`, with the CA and
  an optional client certificate pasted in as PEM rather than named as files on
  disk — a path recorded on one machine means nothing in the container the
  config is mounted into. The private key is encrypted alongside the password
  and is never sent back to the browser.
- `require` with a CA given verifies the chain, as libpq documents; `verify-ca`
  and `verify-full` fall back to the system trust store when no CA is supplied,
  which is the whole configuration for a managed database with a publicly
  signed certificate. A connection saved before any of this existed keeps
  connecting exactly as it did.
- A pasted connection string that names an `sslmode` now sets it, instead of
  filling the rest of the form and leaving the connection in the clear.
- A password containing `@`, `/` or `?` no longer changes which host is dialled.
  The connection string was assembled by hand and those characters ended the
  credentials early.
- One row can be copied as a `SELECT`, `INSERT`, `UPDATE` or `DELETE`. The two
  destructive statements are written only against a complete primary key —
  without one they are not offered, since a `WHERE` over ordinary columns looks
  just as precise and can match rows nobody looked at.

### Redis

- A key can be renamed. An existing name is refused rather than overwritten,
  which is what Redis's own RENAME does silently. In a cluster, where a rename
  across hash slots is impossible, the key is copied to the new slot and the old
  one dropped; the copy happens first, so an interruption leaves the original
  in place.
- A link that reads a key's value can be followed from that value, and every
  link a key can be walked along is shown beneath its name. Previously both
  required opening the Links menu, so a link just created looked like one that
  had not been saved.
- A key's link menu is about that key alone. What else the connection is wired
  to moved to the tab bar, beside Overview.
- The key header keeps the pencil on the name it renames; refresh, duplicate and
  delete are icons with hover labels. The type, connection and mode panels are
  gone — the type was already a badge, and the other two belong to the
  connection, which now names itself once in the tab bar.

### Kafka

- Messages can be searched by record key or by a header, not only by a path into
  the payload. Both are strings the broker delivers beside the value, so they
  match on a record whose body is binary or never parses as JSON — which is much
  of what a search by correlation id is for.
- Conditions take a `contains` comparison in addition to `equals`, on the key, a
  header, or a payload field.

### Workspace

- The address bar carries the open object and any filters applied to it, so an
  investigation can be handed to someone else as a link. Opening one restores
  the object and its filters; browser Back and Forward walk the objects visited.

### Removed

- `schema_registry_url` is gone from the connection type. It was declared but
  nothing ever read it, so it promised decoding the product does not do.

## v0.7.0 — 2026-08-16

### Postgres

- New Overview tab: sessions that are running something with the one holding the
  lock named, the workload ordered by total time from pg_stat_statements, tables
  by size next to dead tuples and last autovacuum, replication lag in bytes and
  in time, indexes nothing has read, and sequences measured against the ceiling
  of the column they feed rather than their own max_value.
- A missing extension, or a role that may only read its own statistics, is named
  as such — including which grant reveals the rest. Postgres reports the first as
  an ordinary "relation does not exist" and the second by silently replacing the
  query text, and neither says anything a reader can act on.
- Every section states what its numbers do not cover: statements are counted
  since the last reset, activity is only what the current role may see.
- A pasted connection string fills the form. Both shapes Postgres accepts are
  read, credentials are decoded, and a partial string fills what it has.
- "View row" opens one record vertically, with each column's type and a copy
  button per value, instead of scrolling a wide table sideways.

### Redis

- The Overview lists the cluster's masters with what each one holds, so a node
  filling faster than the others is visible behind the totals.
- A key shows what it occupies in memory, beside its type and TTL.
- A key can be duplicated under a new name, contents and TTL included. Done with
  DUMP and RESTORE rather than Redis's COPY, which requires both keys in the same
  hash slot and so fails for exactly the keys worth duplicating in a cluster.
- A new collection can be created with all of its entries at once rather than one
  and then the rest by hand.

### Kafka

- A topic's Config shows what each setting falls back to without its override,
  and which broker setting to change to move it for every topic at once.

## v0.6.0 — 2026-08-10

### Redis

- New Overview tab per connection: memory against its configured limit, eviction
  policy, key count, uptime, clients and fragmentation. Every figure is a total
  for the connection — in cluster mode the masters are summed and the per-node
  share is shown beside it. Read from one node, a 24-master cluster reported its
  memory twenty-four times low.
- The meter is drawn only against a real ceiling. `maxmemory 0` means Redis
  enforces none, and it says so instead of showing a bar at 0%.
- The key tree is built from one scan instead of one scan per level. Opening a
  namespace costs no request, and a folder's count is the keys actually behind it
  rather than the result of a second, differently budgeted scan.
- `Scan more keys` continues from the cursor and appends, skipping keys an
  earlier page already returned.
- The tree can be filtered by key pattern, matched by `SCAN MATCH` on the server,
  so it finds keys that were never loaded. Plain text is a contains match;
  anything with `*`, `?` or `[` is passed through as a glob.
- Pasting into the key lookup trims surrounding whitespace. Selecting a key with
  the mouse picks up the spacing between cells, so a paste after a typed prefix
  landed as `profile: 1234` and matched nothing.

### Kafka

- New Config tab on a topic: every broker-reported setting with the source that
  set it, so a value chosen on the topic is distinguishable from a default that
  can move underneath it.
- `retention.bytes` is shown as the per-partition limit Kafka enforces, next to
  the topic-wide ceiling it implies — 250 GB on a 12-partition topic bounds the
  topic at 2.73 TiB, not 233 GiB.
- Message search takes several field conditions combined with AND or OR, edited
  in a dialog behind a Filters button. "Filter loaded" and "Search topic" apply
  the same set.
- Double-clicking a row in the field picker uses that field.

### Connections

- Health re-checks itself: every connection is re-tested when the list screen
  opens, then on a 30-second tick while the tab is in the foreground, paused
  while it is hidden. A reload previously always landed inside the cache window,
  so a server that had come back stayed offline until the per-card test button
  was pressed by hand.

### Docs

- The three README walkthrough clips removed in v0.5.2 are reshot on the current
  build, with their static fallbacks refreshed from the same frames.

## v0.5.2 — 2026-08-05

### Cross-source links

- Link menus show what is wired up on the whole connection, not only what
  applies to the open key, table or topic — a couple of entries inline, the full
  list in a dialog. A key with no links of its own no longer looks like a
  connection with none.
- Both ends of a link are named by their connection, so two links between
  same-named tables on different servers are no longer the same line of text.
- A link that points at what is open but cannot be walked back to its source is
  listed as exactly that, instead of being filed under "elsewhere" beside a
  "no links" line about the same object.
- Long menus stay inside the window and scroll instead of running off the edge.

### SQL console

- History is trustworthy after a cancel: a batch is written in one go rather
  than statement by statement, and the console waits for its own run to appear
  instead of reading before the server has finished writing.
- A history refresh that fails no longer repaints a deliberate cancel as a
  failed statement; the panel reports its own error.
- A cancelled batch is reported as a cancelled batch instead of being blamed on
  its first statement.

### Kafka

- A search that fills the match limit exactly, with the log exhausted, is
  reported as a complete result rather than a truncated one.
- Search results are bounded, and a scan step that has been superseded by a
  newer search can no longer write its rows into it.
- The client-side field filter walks JSON paths the same way the backend scan
  does, so "Filter loaded" and "Search topic" agree on what matches.

### Redis

- The value under the cursor for a selection link is read from the value cell
  rather than the whole row, so clicking a field name, index or score no longer
  offers a link built from the wrong text.

### Copy and export

- Copying a selection after a refresh copies what the grid is showing, not the
  values captured when the rows were ticked.
- Copy and export act on every selected row, including rows selected on a page
  that is no longer loaded, and reproduce unsaved edits rather than the stored
  values behind them.
- A column named `__proto__` survives the JSON export, and the CSV formula guard
  is no longer bypassed by leading whitespace.

### Workspace

- A restored tab that was opened by following a foreign key comes back with its
  filters applied, not just with its label saying so.

### Interface

- The last two native dropdowns — the Kafka match operator and the table filter
  operator — render in the app's own palette instead of the operating system's.

### Under the hood

- Roughly 700 lines of unreachable code, duplicated error handling and
  near-identical dialogs removed, along with three unused dependencies. Repeated
  API error unwrapping, request body decoding and confirmation dialogs each
  became one shared piece.

## v0.5.1 — 2026-08-03

### Security

- The API refuses requests from web pages the user did not open. State-changing
  calls must carry the `X-Kizuna-Client` header, which forces a preflight no
  foreign page can pass, and only loopback names, bare IP literals, and hosts
  listed in `KIZUNA_ALLOWED_HOSTS` are accepted in `Host` — a rebound DNS name is
  none of those.
- The server binds `127.0.0.1:9090` by default instead of every interface;
  `KIZUNA_LISTEN` overrides it. The image still binds `0.0.0.0` because compose
  publishes the port on loopback only.
- The debug profile publishes its Delve and UI ports on loopback only, and
  compose no longer suggests widening the binding to sit behind a proxy — a
  published backend port is a way around the proxy, not through it.
- Fonts are served from the binary instead of Google Fonts, so a local database
  browser no longer announces every launch to a third party and looks the same
  offline.

### SQL console

- A Stop button cancels the query that is running. A canceled query is reported
  as canceled rather than as a timeout, and can no longer land its results on top
  of the run that replaced it.

### Redis

- Links can be extracted from a selection inside a value, from a member of a
  collection, or from the key itself. The element menu offers per-element and
  selection links, a long value no longer stretches the menu across the screen,
  and a dialog lists every link when there are more than the menu can hold.
- Non-UTF-8 values and CLI replies are shown as hex escapes instead of
  replacement characters, so binary data survives a round trip through the eye.

### Kafka

- Search a topic by whether a field is present at all, independent of its value.
- The topic scan can run unbounded and be canceled at any point, instead of
  stopping when a fixed budget runs out.

### Copy and export

- Query results and table data can be copied or exported as CSV or JSON.
  Duplicate column names survive the JSON export, and TSV headers are escaped.

### Workspace

- Open tabs and SQL drafts are restored after a page reload. Every tab in a
  restored snapshot is validated before it is reopened.
- The connection health cache survives a page load instead of being wiped on
  every one.

## v0.5.0 — 2026-07-27

### Kafka

- Reader optimised: fetches are now sized to the read window, and a full page no
  longer waits out the read budget for straggling partitions. On a real
  54-partition topic this cut the data pulled per page by 56x.
- Browse in both directions with a Newest / Oldest toggle.
- Seek by offset or timestamp, inclusive, in either direction. An offset applies
  to every partition and the UI reports how many it landed in; partitions that do
  not contain it are left out rather than clamped to their nearest edge.
- Field search split into an instant client-side "Filter loaded" and a budgeted
  backend "Search topic", with a JSON field picker built from a sample of the
  messages.
- Fixed duplicated and silently skipped messages in the pagination cursor, and
  recovery from a topic being deleted and recreated under the same name.

### Redis

- Key tree Refresh with stale-while-revalidate.

### Connections and links

- Deleting a connection now cascades to its cross-source links and clears the
  related tab and tree caches.

### Interface

- Consumer group lag is readable at a glance.
- The JSON field picker was rebuilt around aligned columns.

### Documentation

- README walkthroughs reshot as animated WebP: sharper, full colour, and smaller
  than the GIFs they replace.

### HTTP API

- Additive only. `has_newer` / `next_after_offsets` join the existing
  `has_older` / `next_before_offsets`, and `partitions_windowed` was added. No
  existing field changed meaning.

## v0.4.3 — 2026-07-19

- SQL console: statement highlighting, collapsible results, and per-database
  switching.

## v0.4.2 — 2026-07-18

- Fixed the Kafka connection ping and several SQL console bugs.
- Removed the hardcoded version card from the settings page.

## v0.4.1 — 2026-07-16

First tagged release, and the point at which the project became Kizuna. It
already carried the shape the tool has today:

- PostgreSQL, Redis, and Kafka behind one connector interface, added through a
  single connection wizard.
- Cross-source links: describe once how a value points at another system, then
  follow it from a record's context menu.
- SQL console, typed Redis key editors with a built-in CLI, and a Kafka message
  browser with a producer.
- One Go binary with the React frontend embedded, shipped as a single container.

Changes before this tag are not itemised here; see the git history.
