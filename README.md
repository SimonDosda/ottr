<p align="center"><img src="app-icon.svg" width="128" alt="OTTR"></p>

# OTTR

**Databases. Made delightful.**

Tired of writing a `JOIN` just to see what `customer_id = 318` points to? In OTTR, the free Postgres client, you click it, and the customer's columns join your table, right next to it, ready to sort, filter and edit. No second tab to search in.

<p align="center"><img src="artwork/demo.gif" width="800" alt="OTTR demo: clicking customer_id joins the customer into the orders table, then editing a value, saving the view and opening a row"></p>

A small native app for macOS, Windows and Linux, and an extension for VS Code, built with Tauri, Rust and React. Free and open source.

**[Website](https://simondosda.github.io/ottr/)** · **[Download](https://github.com/SimonDosda/ottr/releases/latest)** · **[VS Code extension](https://marketplace.visualstudio.com/items?itemName=SimonDosda.ottr)**

```bash
curl -fsSL https://simondosda.github.io/ottr/install.sh | sh
```

## Features

- **Foreign key expansion**: the link button on a foreign key column joins the referenced row's columns in, right after the key. Foreign keys of joined columns can be expanded in turn, and composite keys are supported. Joined columns can be sorted, filtered and edited like the table's own; edits go to the referenced row, which needs a primary key.
- **Saved views**: save a table with its filters, sort and expanded foreign keys under a name. Views are listed under their connection, above the schemas, and can be updated or saved as new.
- **SQL sandbox**: write any SQL on a connection and run the statement under the cursor with ⌘↵, or everything with ⇧⌘↵. Statements run as written, as in `psql`, so writes are saved. Queries can be saved under a name.
- **Value editing**: double-click a cell to edit it, or set it to `NULL`. Only tables with a primary key are editable; the row is matched on its full primary key and the cell shows the value as Postgres stored it.
- **Saved connections** with host, port, database, user and SSL mode. Passwords are saved in a local file only your user account can read, like `~/.pgpass`. Untick **Save password** and OTTR asks for it when you connect, and keeps it in memory until you quit; it asks again when Postgres turns a password down. Leave the password empty and OTTR reads it from your `~/.pgpass` (or `PGPASSFILE`, or `%APPDATA%\postgresql\pgpass.conf` on Windows), like `psql`.
- **Test connection** before saving, showing the server version.
- **Schema tree** listing tables, views, materialized views and foreign tables, grouped by schema.
- **Table view** with 50 rows per page, values shown exactly as `psql` prints them, `NULL`s marked, and primary keys flagged.
- **Sorting** on any column, server-side, with the primary key as tie-breaker so paging stays stable.
- **Per-column filters**: contains, `=`, `≠`, `<`, `≤`, `>`, `≥`, is null and is not null, combined with AND and applied server-side.

## Install

On **macOS** and **Linux**, install is one line in your terminal:

```bash
curl -fsSL https://simondosda.github.io/ottr/install.sh | sh
```

- **macOS**: installs `OTTR.app` in `/Applications` and opens it.

  Or with [Homebrew](https://github.com/SimonDosda/homebrew-ottr):

  ```bash
  brew tap simondosda/ottr
  brew trust --cask simondosda/ottr/ottr
  brew install --cask ottr
  ```

- **Linux** (x86_64): installs the AppImage as `~/.local/bin/ottr` and adds OTTR to your applications menu. It needs FUSE 2; the script tells you how to install it if it is missing.

OTTR then updates itself: when a new version is out, it downloads it in the background and offers to restart.

On **Windows**, run the `.msi` installer from the [latest release](https://github.com/SimonDosda/ottr/releases/latest). SmartScreen may show "Windows protected your PC": click **More info**, then **Run anyway**.

## VS Code extension

OTTR also runs in VS Code, from its icon in the activity bar: connections and tables are in the sidebar, and each table opens in an editor tab. The extension shows the same React components in webviews and runs the Rust backend as `ottr-server`, a binary it talks to in JSON over stdin and stdout. Connections, passwords and saved views are shared with the desktop app.

In VS Code, the SQL panel can also write a query from what you ask, such as "orders over 100 € from this month", with GitHub Copilot's language model. It sends the database's table and column names, never its rows, and the query only runs when you run it.

To try it from source, build it and start VS Code with it loaded:

```bash
cd vscode
npm install
npm run build
code --extensionDevelopmentPath="$PWD"
```

`npm run package` builds a `.vsix` for your machine, and `npm run package -- --target <rust target>` for another platform. The release workflow builds one for each platform.

## Getting started

Prerequisites:

- Node.js and npm
- Rust (install with [rustup](https://rustup.rs))
- macOS: Xcode Command Line Tools, `xcode-select --install`
- Windows and Linux: the [Tauri prerequisites](https://tauri.app/start/prerequisites/). On Linux, also `libdbus-1-dev` and `pkg-config`.

Run the app in development mode:

```bash
npm install
npm run tauri dev
```

The first build compiles the Rust dependencies and takes a few minutes. After that, frontend changes hot-reload and Rust changes rebuild the app automatically.

Build a release bundle for your system:

```bash
npm run tauri build
```

On macOS the bundle is signed ad-hoc, which is enough to run on Apple Silicon without the "damaged" error.

## Releasing

Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml) with [tauri-action](https://github.com/tauri-apps/tauri-action).

1. Bump `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`, and commit.
2. Tag the commit with the same version and push it:

   ```bash
   git tag v0.2.0 && git push origin main v0.2.0
   ```

3. The workflow builds the macOS (Apple Silicon and Intel), Windows and Linux installers, with the signed update files and the `latest.json` the app checks for updates, and the VS Code extension for each platform. Once every build is done, it publishes the GitHub release and the extension on the Marketplace. Intel Macs are the exception: their builds don't hold back the release, and add their files to it and publish their extension when they are done. Signing needs the `TAURI_SIGNING_PRIVATE_KEY` repository secret, the private key matching the `pubkey` in `src-tauri/tauri.conf.json`. Without that key, installed apps cannot update.

The macOS builds run on a self-hosted runner labelled `ottr-mac`, because GitHub's macOS runners are often unavailable. It is set up in `~/actions-runner` on the maintainer's Mac, which must be on when a release is tagged; until then the macOS jobs wait. `./svc.sh status` in that folder shows whether it runs. Workflows from forks' pull requests need approval, so they cannot run on it.

## Project structure

```
src/                         React frontend
├── App.tsx                  Layout: sidebar and main panel
├── bindings.ts              Generated from Rust, do not edit
├── features/
│   ├── connections/         Connection list and form
│   ├── layout/              Resizable panels, empty states, update notice
│   ├── schema/              Schema tree
│   ├── results/             Result grid, cell editor, row inspector, JSON view
│   └── table/               Table view, SQL panel and editor, saved views
└── stores/                  Zustand stores

src-tauri/src/               Desktop app (Tauri)
├── lib.rs                   App setup and command registration
└── commands/                Thin Tauri command wrappers around ottr-core

crates/ottr-core/src/        Shared Rust backend, used by the app and ottr-server
├── lib.rs                   Backend: everything the UI can ask for
├── error.rs                 AppError, with Postgres' message, detail and hint
├── state.rs                 Open Postgres sessions, one per connection
├── storage/
│   ├── json_list.rs         Records in a JSON file only the user can read
│   ├── pgpass.rs            Fallback passwords from ~/.pgpass
│   ├── profiles.rs          Connection profiles
│   ├── secrets.rs           Passwords (local file)
│   └── views.rs             Saved views
└── pg/
    ├── mod.rs               Connecting with tokio-postgres and native TLS
    ├── introspect.rs        Catalog queries: tables and columns
    ├── browse.rs            Paged queries on tables and on SQL the user wrote
    ├── query.rs             Wrapping a query to describe it or read one page
    ├── edit.rs              Cell updates, inserts and deletes by primary key
    ├── layout.rs            Turning views saved before SQL views into SQL
    └── sql.rs               Identifier and literal quoting, text-form queries

crates/ottr-server/src/      Backend for the VS Code extension
├── main.rs                  One JSON request per line on stdin, answers on stdout
└── command.rs               The app's Tauri commands, same names and arguments

vscode/                      VS Code extension: starts ottr-server, hosts the React UI in webviews
```

The Rust backend owns everything that touches the database: connections, passwords and queries. It lives in `ottr-core`, so the desktop app and the VS Code extension share it: the app calls it through Tauri commands, and the extension through `ottr-server`, which answers the same commands over stdin and stdout. The frontend only renders data and calls commands.

## Brand

Follows the OTTR brand brief: Deep Navy `#1F2D55`, Clear Blue `#4385C5`, Soft Sky `#8CCBFA`, Warm Peach `#F6B783` and Warm Cream `#FBF7F0`, with Geist Sans for the interface and Geist Mono for data and SQL.

- **Theme tokens** live in `src/index.css`. Use `ink-*` for neutrals, `brand-*` for the accent, and `danger-*`, `success-*` and `key` for status. Every token follows the system appearance, so a class like `bg-ink-950` is the app background in both light and dark mode.
- **The otter** (`src/assets/otter.svg`) appears in empty states only; the rest of the UI stays restrained.
- **App icons** are generated from `app-icon.svg` with `npx tauri icon app-icon.svg`.
- **Artwork** for outside the app lives in `artwork/`: the logo (1024×1024) and the GitHub social preview (1280×640), each as SVG with a PNG export, and `demo.gif`, a recording of the website's demo for the READMEs.
- **The website** is the static page in `docs/`, served by GitHub Pages from the `main` branch. Its download button reads the latest release from the GitHub API, so it needs no change when you publish a new version. `docs/icon.svg` and `docs/otter.svg` are copies of the app's artwork. `docs/install.sh` is the install script for macOS and Linux: it downloads `OTTR_<arch>.app.tar.gz` and the AppImage listed in `latest.json` from the latest release, so keep those assets when changing the release workflow.

## Development notes

- **Type-safe commands.** Rust commands and their types are exported to `src/bindings.ts` by [tauri-specta](https://github.com/specta-rs/tauri-specta) each time a debug build starts. Commit the regenerated file along with the Rust change.
- **Where data lives.** Connection profiles, saved views and passwords are stored in the app config folder: `~/Library/Application Support/dev.ottr.app` on macOS, `%APPDATA%\dev.ottr.app` on Windows and `~/.config/dev.ottr.app` on Linux. Passwords are in plain text in `passwords.json`, keyed by connection id. On macOS and Linux, OTTR's files can only be read by your user account.
- **Values as text.** Table pages use Postgres' simple query protocol, so every value arrives in its text form and any type, including enums, arrays, JSON and custom types, displays without per-type decoding.
- **SQL safety.** Identifiers are always quoted. Sort and filter columns are checked against the table's real columns. Filter and edited values are escaped like Postgres' `quote_literal` and sent as untyped literals, so Postgres parses them with the column's own type.

Run the Rust tests:

```bash
cargo test --workspace
```

Run the integration tests, which browse, edit and expand foreign keys against a real Postgres. Each test creates and drops its own `ottr_test_*` schema in the database the `PG*` variables point to:

```bash
docker run --rm -d -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres
PGHOST=localhost PGUSER=postgres cargo test -p ottr-core --test postgres -- --ignored
```

Run the frontend tests and type-check the frontend:

```bash
npm test
npx tsc --noEmit
```

CI runs all of these, the integration tests against the oldest and newest supported Postgres.

## Support

OTTR is free. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/cottr) ☕

## License

[MIT](LICENSE)
