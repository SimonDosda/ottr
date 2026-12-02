import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { chmodSync } from "node:fs";
import { createInterface } from "node:readline";
import * as vscode from "vscode";

type Pending = { resolve: (value: unknown) => void; reject: (error: unknown) => void };
type Response = { id: number; ok?: unknown; error?: unknown };

/** `ottr-server`, OTTR's Rust backend, started on the first request and again after it stops. */
export class Server implements vscode.Disposable {
  private process?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(
    private readonly binary: string,
    private readonly log: vscode.OutputChannel,
  ) {}

  request(cmd: string, args: unknown): Promise<unknown> {
    const process = this.process ?? this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      process.stdin.write(JSON.stringify({ id, cmd, args }) + "\n");
    });
  }

  dispose() {
    this.process?.kill();
  }

  private start() {
    if (process.platform !== "win32") {
      // Unpacking a .vsix can lose the executable bit. A missing binary is reported by spawn.
      try {
        chmodSync(this.binary, 0o755);
      } catch {}
    }
    const child = spawn(this.binary, [], { stdio: "pipe" });
    this.process = child;

    createInterface({ input: child.stdout }).on("line", (line) => this.receive(line));
    child.stderr.on("data", (data: Buffer) => this.log.append(data.toString()));
    child.stdin.on("error", (error) => this.log.appendLine(`Writing to OTTR's backend failed: ${error.message}`));
    child.on("error", (error) => this.stopped(child, `OTTR's backend could not run: ${error.message}`));
    child.on("exit", (code, signal) => this.stopped(child, `OTTR's backend stopped (${signal ?? `code ${code}`})`));
    return child;
  }

  private receive(line: string) {
    let response: Response;
    try {
      response = JSON.parse(line);
    } catch {
      this.log.appendLine(`Unexpected output from OTTR's backend: ${line}`);
      return;
    }
    const request = this.pending.get(response.id);
    if (!request) return;
    this.pending.delete(response.id);
    if ("error" in response) request.reject(response.error);
    else request.resolve(response.ok);
  }

  private stopped(child: ChildProcessWithoutNullStreams, reason: string) {
    if (this.process !== child) return;
    this.process = undefined;
    this.log.appendLine(reason);
    for (const request of this.pending.values()) request.reject(reason);
    this.pending.clear();
  }
}
