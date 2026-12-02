// Builds the extension to run from this folder, or with --package into a .vsix for this machine
// or for the Rust target given with --target.
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { parseArgs } from "node:util";

const VSCODE_TARGETS = {
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-apple-darwin": "darwin-x64",
  "x86_64-unknown-linux-gnu": "linux-x64",
  "aarch64-unknown-linux-gnu": "linux-arm64",
  "x86_64-pc-windows-msvc": "win32-x64",
  "aarch64-pc-windows-msvc": "win32-arm64",
};

const { values } = parseArgs({ options: { package: { type: "boolean" }, target: { type: "string" } } });
const release = values.package ?? false;
const target = values.target ?? execSync("rustc -vV", { encoding: "utf8" }).match(/^host: (.+)$/m)[1];
const vscodeTarget = VSCODE_TARGETS[target];
if (!vscodeTarget) throw new Error(`No VS Code platform for ${target}`);

const root = new URL("../../", import.meta.url);
const extension = new URL("../", import.meta.url);
const run = (command, cwd) => execSync(command, { cwd, stdio: "inherit" });

run("npm run build:vscode", root);

run(`cargo build -p ottr-server --target ${target}${release ? " --release" : ""}`, root);
const binary = target.includes("windows") ? "ottr-server.exe" : "ottr-server";
rmSync(new URL("bin/", extension), { recursive: true, force: true });
mkdirSync(new URL("bin/", extension));
copyFileSync(new URL(`target/${target}/${release ? "release" : "debug"}/${binary}`, root), new URL(`bin/${binary}`, extension));

copyFileSync(new URL("LICENSE", root), new URL("LICENSE", extension));
copyFileSync(new URL("src-tauri/icons/128x128@2x.png", root), new URL("icon.png", extension));

run("npm run compile", extension);

if (release) run(`npx vsce package --target ${vscodeTarget} --no-dependencies`, extension);
