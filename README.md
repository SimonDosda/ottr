<p align="center"><img src="app-icon.svg" width="128" alt="OTTR"></p>

# OTTR

**Databases. Made delightful.**

A modern PostgreSQL client for macOS, Windows and Linux, built with Tauri, Rust and React. Powerful enough for serious development, simple enough to feel immediately understandable.

Connect, browse schemas, explore table data and edit values.

## Features

- **Saved connections** with host, port, database, user and SSL mode. Passwords are stored in the system's credential store (macOS Keychain, Windows Credential Manager, or the Secret Service on Linux), never on disk in plain text.
- **Test connection** before saving, showing the server version.
- **Schema tree** listing tables, views, materialized views and foreign tables, grouped by schema.
- **Table view** with 50 rows per page, values shown exactly as `psql` prints them, `NULL`s marked, and primary keys flagged.
- **Sorting** on any column, server-side, with the primary key as tie-breaker so paging stays stable.
- **Per-column filters**: contains, `=`, `≠`, `<`, `≤`, `>`, `≥`, is null and is not null, combined with AND and applied server-side.
- **Foreign key expansion**: the link button on a foreign key column joins the referenced row's columns in, right after the key. Foreign keys of joined columns can be expanded in turn, and composite keys are supported. Joined columns can be sorted, filtered and edited like the table's own; edits go to the referenced row, which needs a primary key.
- **Saved views**: save a table with its filters, sort and expanded foreign keys under a name. Views are listed under their connection, above the schemas, and can be updated or saved as new.
- **Value editing**: double-click a cell to edit it, or set it to `NULL`. Only tables with a primary key are editable; the row is matched on its full primary key and the cell shows the value as Postgres stored it.

## Install

On **macOS** and **Linux**, install OTTR from a terminal:

```bash
curl -fsSL https://simondosda.github.io/ottr/install.sh | sh
```

- **macOS**: installs `OTTR.app` in `/Applications` and opens it, without the "Apple could not verify OTTR" warning.
- **Linux** (x86_64): installs the AppImage as `~/.local/bin/ottr` and adds OTTR to your applications menu. It needs FUSE 2; the script tells you how to install it if it is missing. Saved passwords need a Secret Service provider such as GNOME Keyring or KWallet.

OTTR then updates itself: when a new version is out, it downloads it in the background and offers to restart.

On **Windows**, or to install by hand, download OTTR from **[simondosda.github.io/ottr](https://simondosda.github.io/ottr/)** or pick the installer for your system from the [latest release](https://github.com/SimonDosda/ottr/releases/latest):

- **macOS**: the `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`).
- **Windows**: the `.msi` or the `-setup.exe`.
- **Linux**: the `.AppImage`, `.deb` or `.rpm`. Only the AppImage updates itself.

**First launch on macOS from the `.dmg`.** OTTR is signed but not notarized by Apple, so macOS blocks it the first time with "Apple could not verify OTTR is free of malware". Click **Done**, open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**, then confirm. You only need to do this once.

**First launch on Windows.** SmartScreen may show "Windows protected your PC". Click **More info**, then **Run anyway**.

## Getting started

Prerequisites:

- Node.js and npm
- Rust (install with [rustup](https://rustup.rs))
- macOS: Xcode Command Line Tools, `xcode-select --install`
- Windows and Linux: the [Tauri prerequisites](https://tauri.app/start/prerequisites/). On Linux, also `libdbus-1-dev` and `pkg-config` for the password store.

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

3. The workflow builds the macOS (Apple Silicon and Intel), Windows and Linux installers and attaches them to a **draft** GitHub release named after the version, with the signed update files and the `latest.json` the app checks for updates. Signing needs the `TAURI_SIGNING_PRIVATE_KEY` repository secret, the private key matching the `pubkey` in `src-tauri/tauri.conf.json`. Without that key, installed apps cannot update.
4. Check the draft on GitHub, edit the notes and publish it. Installed apps and the install script only see a release once it is published.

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
│   └── secrets.rs           Passwords (system credential store)
└── pg/
    ├── mod.rs               Connecting with tokio-postgres and native TLS
    ├── introspect.rs        Catalog queries: tables and columns
    ├── browse.rs            Paged table queries with sort and filters
    ├── edit.rs              Single-cell updates by primary key
    └── sql.rs               Identifier and literal quoting, text-form queries
```

The Rust backend owns everything that touches the database: connections, passwords and queries. The frontend only renders data and calls commands.

## Brand

Follows the OTTR brand brief: Deep Navy `#1F2D55`, Clear Blue `#4385C5`, Soft Sky `#8CCBFA`, Warm Peach `#F6B783` and Warm Cream `#FBF7F0`, with Geist Sans for the interface and Geist Mono for data and SQL.

- **Theme tokens** live in `src/index.css`. Use `ink-*` for neutrals, `brand-*` for the accent, and `danger-*`, `success-*` and `key` for status. Every token follows the system appearance, so a class like `bg-ink-950` is the app background in both light and dark mode.
- **The otter** (`src/assets/otter.svg`) appears in empty states only; the rest of the UI stays restrained.
- **App icons** are generated from `app-icon.svg` with `npx tauri icon app-icon.svg`.
- **Artwork** for outside the app lives in `artwork/`: the logo (1024×1024) and the GitHub social preview (1280×640), each as SVG with a PNG export.
- **The website** is the static page in `docs/`, served by GitHub Pages from the `main` branch. Its download button reads the latest release from the GitHub API, so it needs no change when you publish a new version. `docs/icon.svg` and `docs/otter.svg` are copies of the app's artwork. `docs/install.sh` is the install script for macOS and Linux: it downloads `OTTR_<arch>.app.tar.gz` and the AppImage listed in `latest.json` from the latest release, so keep those assets when changing the release workflow.

## Development notes

- **Type-safe commands.** Rust commands and their types are exported to `src/bindings.ts` by [tauri-specta](https://github.com/specta-rs/tauri-specta) each time a debug build starts. Commit the regenerated file along with the Rust change.
- **Where data lives.** Connection profiles and saved views are stored in the app config folder: `~/Library/Application Support/dev.ottr.app` on macOS, `%APPDATA%\dev.ottr.app` on Windows and `~/.config/dev.ottr.app` on Linux. In release builds, passwords are credential-store items under the service `dev.ottr.app`, keyed by connection id. Debug builds keep them in plain text in `src-tauri/target/dev-secrets.json` so rebuilds never trigger Keychain prompts.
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

## Support

OTTR is free. If it saves you time, you can [buy me a coffee on Ko-fi](https://ko-fi.com/cottr) ☕

## License

[MIT](LICENSE)
