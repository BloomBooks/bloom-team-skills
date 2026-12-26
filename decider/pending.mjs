// The deciders that are shown in a chat and wait for an answer, and the one watcher (watcher.mjs)
// that listens for them all. claude-decider.mjs records each decider here as it shows it, the watcher
// takes it away with its answer, and whoever finds deciders pending and no watcher starts one.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WATCHER = fileURLToPath(new URL("./watcher.mjs", import.meta.url));

/** The folder in the OS temp folder that holds the watchers' files and the answers they send. */
export const deciderTemp = (tmp = os.tmpdir()) => path.join(tmp, "bloom-decider");

/**
 * The pending deciders, one file each in the OS temp folder.
 * @typedef {{ id: string, name: string, topic: string, cwd: string, orcaSession: string, orcaEnv: Record<string, string>, createdAt: number, askedAt?: number }} Pending
 *   `orcaEnv` holds the variables that say which Orca the chat is in (withoutOrcaSession keeps them).
 *   `askedAt` is when the developer last asked to be told more; the next watcher needs it too.
 */
export function pendingStore(tmp = os.tmpdir()) {
  const dir = path.join(deciderTemp(tmp), "pending");
  const fileOf = id => path.join(dir, id + ".json");
  return {
    dir,
    /** @param {Pending} pending */
    add(pending) {
      fs.mkdirSync(dir, { recursive: true });
      const part = path.join(dir, pending.id + ".part");
      fs.writeFileSync(part, JSON.stringify(pending));
      fs.renameSync(part, fileOf(pending.id));
    },
    ids() {
      try { return fs.readdirSync(dir).filter(n => n.endsWith(".json")).map(n => n.slice(0, -5)); } catch { return []; }
    },
    /** The decider, or null when it is not there. A file that a power cut left without its text is taken away. */
    read(id) {
      try { return JSON.parse(fs.readFileSync(fileOf(id), "utf8")); }
      catch (e) { if (e instanceof SyntaxError) this.take(id); return null; }
    },
    /** Takes the decider away, and says whether it was there: of several calls, one gets true. */
    take(id) {
      try { fs.unlinkSync(fileOf(id)); return true; } catch { return false; }
    },
  };
}

const PIPES = "\\\\.\\pipe\\";
/** The named pipe that the one watcher of the deciders in `dir` holds. */
export const pipeOf = dir => `${PIPES}bloom-decider-${crypto.createHash("sha256").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 16)}`;

/**
 * Takes the pipe `name`, and resolves to the function that gives it up, or to null when it cannot
 * be had, which is when another process has it.
 */
export function onlyOne(name) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(name, () => resolve(() => new Promise(done => server.close(done))));
  });
}

/**
 * Starts a watcher, detached from this process, when deciders are pending in `store` and none runs.
 * Only a watcher on Windows can read the clipboard, so elsewhere nothing is ever pending. It runs in
 * the home folder, since Windows refuses to delete a folder, such as a chat's worktree, that a process
 * runs in.
 */
export function ensureWatcher(store = pendingStore()) {
  if (!store.ids().length || fs.readdirSync(PIPES).includes(path.basename(pipeOf(store.dir)))) return;
  spawn(process.execPath, [WATCHER], { detached: true, stdio: "ignore", windowsHide: true, cwd: os.homedir() }).unref();
}
