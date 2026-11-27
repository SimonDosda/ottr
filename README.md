# Tusk

A fast, lightweight PostgreSQL client for macOS, built with Tauri, Rust and React.

Connect, browse schemas, explore table data and edit values.

## Features

- **Saved connections** with host, port, database, user and SSL mode. Passwords are stored in the macOS Keychain, never on disk in plain text.
- **Test connection** before saving, showing the server version.
- **Schema tree** listing tables, views, materialized views and foreign tables, grouped by schema.
- **Table view** with 50 rows per page, values shown exactly as `psql` prints them, `NULL`s marked, and primary keys flagged.
- **Sorting** on any column, server-side, with the primary key as tie-breaker so paging stays stable.
- **Per-column filters**: contains, `=`, `≠`, `<`, `≤`, `>`, `≥`, is null and is not null, combined with AND and applied server-side.
- **Foreign key expansion**: the link button on a foreign key column joins the referenced row's columns in, right after the key. Foreign keys of joined columns can be expanded in turn, and composite keys are supported. Joined columns can be sorted, filtered and edited like the table's own; edits go to the referenced row, which needs a primary key.
- **Saved views**: save a table with its filters, sort and expanded foreign keys under a name. Views are listed under their connection, above the schemas, and can be updated or saved as new.
- **Value editing**: double-click a cell to edit it, or set it to `NULL`. Only tables with a primary key are editable; the row is matched on its full primary key and the cell shows the value as Postgres stored it.

## Getting started

Prerequisites:

- Node.js and npm
- Rust (install with [rustup](https://rustup.rs))
- Xcode Command Line Tools: `xcode-select --install`

Run the app in development mode:

```bash
npm install
npm run tauri dev
```

The first build compiles the Rust dependencies and takes a few minutes. After that, frontend changes hot-reload and Rust changes rebuild the app automatically.

Build a release `.app` bundle:

```bash
npm run tauri build
```

## Project structure

```
src/                         React frontend
├── App.tsx                  Layout: sidebar and main panel
├── bindings.ts              Generated from Rust, do not edit
├── features/
│   ├── connections/         Connection list and form
│   ├── schema/              Schema tree
│   ├── results/             Result grid, cell editor, column filter popover, icons
│   └── table/               Table view with paging, sort and filters
└── stores/                  Zustand stores

src-tauri/src/               Rust backend
├── lib.rs                   App setup and command registration
├── error.rs                 AppError, sent to the frontend as a message
├── state.rs                 Open Postgres sessions, one per connection
├── commands/                Thin Tauri command wrappers
├── storage/
│   ├── profiles.rs          Connection profiles (JSON file)
│   └── secrets.rs           Passwords (macOS Keychain)
└── pg/
    ├── mod.rs               Connecting with tokio-postgres and native TLS
    ├── introspect.rs        Catalog queries: tables and columns
    ├── browse.rs            Paged table queries with sort and filters
    ├── edit.rs              Single-cell updates by primary key
    └── sql.rs               Identifier and literal quoting, text-form queries
```

The Rust backend owns everything that touches the database: connections, passwords and queries. The frontend only renders data and calls commands.

## Development notes

- **Type-safe commands.** Rust commands and their types are exported to `src/bindings.ts` by [tauri-specta](https://github.com/specta-rs/tauri-specta) each time a debug build starts. Commit the regenerated file along with the Rust change.
- **Where data lives.** Connection profiles are stored in `~/Library/Application Support/dev.tusk.app/connections.json`. Passwords are Keychain items under the service `dev.tusk.app`, keyed by connection id.
- **Values as text.** Table pages use Postgres' simple query protocol, so every value arrives in its text form and any type, including enums, arrays, JSON and custom types, displays without per-type decoding.
- **SQL safety.** Identifiers are always quoted. Sort and filter columns are checked against the table's real columns. Filter and edited values are escaped like Postgres' `quote_literal` and sent as untyped literals, so Postgres parses them with the column's own type.

Run the Rust tests:

```bash
cd src-tauri && cargo test
```

Type-check the frontend:

```bash
npx tsc --noEmit
```
