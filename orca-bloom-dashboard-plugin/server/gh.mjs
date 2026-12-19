// The GitHub CLI, run asynchronously so that a gather's reads of GitHub can overlap. At most
// AT_ONCE gh processes run at a time in this process: GitHub refuses a client that sends many
// requests at once (its secondary rate limit), and each search costs it seconds.

import { execFile } from "node:child_process";

export const AT_ONCE = 4;
let running = 0;
const waiting = [];

/** Runs fn once fewer than AT_ONCE gh calls are running, and returns what it returns. */
export async function inTurn(fn) {
  while (running >= AT_ONCE) await new Promise(resolve => waiting.push(resolve));
  running++;
  try { return await fn(); }
  finally { running--; waiting.shift()?.(); }
}

/**
 * gh's standard output for `args`, as text, with `input` (when given) on its standard input. Rejects
 * with execFile's error, which carries the process's stdout and stderr, when gh exits non-zero.
 */
export function ghText(args, input) {
  return inTurn(() => new Promise((resolve, reject) => {
    const child = execFile("gh", args, { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true }, (e, stdout, stderr) => {
      if (e) { e.stdout = stdout; e.stderr = stderr; reject(e); }
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
  }));
}

/**
 * gh's output for `args`, parsed as JSON. Rejects with an Error that names the command and gives
 * the first line gh wrote to stderr (such as "gh: HTTP 502"), except when a GraphQL query exits
 * non-zero yet still prints data: that happens for a PR it cannot see, and the data is returned.
 */
export async function ghJson(args, input) {
  try {
    return JSON.parse(await ghText(args, input));
  } catch (e) {
    return partialAnswer(args, e);
  }
}
/**
 * What ghJson makes of the error `e` of a gh call with `args`: the answer that gh printed, when it
 * is JSON with data, or else it throws the Error. Anything else that gh prints is the error, not the
 * result: GitHub's refusal of a search, or the HTML page that it sends with an HTTP 502, whose
 * status graphqlBatches (reviewed.mjs) must see in the message to ask again.
 */
export function partialAnswer(args, e) {
  let answer = null;
  try { answer = JSON.parse(e.stdout); } catch { /* not JSON, so not an answer */ }
  if (answer?.data) return answer;
  throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ` + String(e.stderr || e.message).split("\n")[0]);
}

/** A GraphQL query's answer, through ghJson, with the query sent on gh's standard input: a query
 * for many PRs is longer than Windows lets a command line be. */
export const ghGraphql = query => ghJson(["api", "graphql", "--input", "-"], JSON.stringify({ query }));
