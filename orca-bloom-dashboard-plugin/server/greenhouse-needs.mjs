// The dashboard page's "Greenhouse needs": how many work items wait for a person's help on the
// Greenhouse, which work items its workers hold now, and the changes that the Greenhouse's own needs page, framed in the dashboard page,
// asks the page to pass on with the developer's GitHub token.
//
// Every read of the Greenhouse counts against its database's daily limit, so the count is read
// only when the page asks (when it opens, when it shows again, after a change), never on a timer,
// and each read sends the ETag of the last answer so that an unchanged list costs the Greenhouse a
// 304.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { greenhouseUrl } from "./greenhouse-worker.mjs";
import { log } from "./env.mjs";

const execFileP = promisify(execFile);
const defaultToken = async () => (await execFileP("gh", ["auth", "token"], { windowsHide: true })).stdout.trim();

/** Whether the framed app may have the service send a change to `path` on the Greenhouse: only the
 * calls under /api/help/, and only a plain path with no query, no "..", and no empty part. */
export function helpPath(path) {
  return typeof path === "string" && /^\/api\/help\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(path);
}

/** The number of work items that wait for a person's help, from the Greenhouse's GET /api/help
 * answer, or null when the answer holds no list. */
export const needsCount = answer => (Array.isArray(answer?.items) ? answer.items.length : null);

/** The work items that workers hold now, each as its summary, from the Greenhouse's GET
 * /api/dashboard answer (its `active`), or null when the answer holds no list. */
export const workingItems = answer => (Array.isArray(answer?.active) ? answer.active.map(a => String(a?.summary ?? "")) : null);

// The last answer of each GET that readNeeds makes: its ETag and what was worked out from it.
const last = { "/api/help": { etag: "", value: null }, "/api/dashboard": { etag: "", value: null } };

/** What `worked` makes of the Greenhouse's answer to GET `path`, sent with the ETag of the last answer
 * so that an unchanged answer costs a 304 and keeps what was worked out before; null when the
 * Greenhouse cannot be read. */
async function readWithEtag(url, path, worked) {
  const kept = last[path];
  try {
    const response = await fetch(url + path, { headers: kept.etag ? { "If-None-Match": kept.etag } : {}, signal: AbortSignal.timeout(20_000) });
    if (response.status === 304) return kept.value;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = worked(await response.json());
    kept.etag = value === null ? "" : response.headers.get("etag") || "";
    kept.value = value;
    return value;
  } catch (error) {
    log(`greenhouse needs: could not read the Greenhouse's ${path}: ${error.message}`);
    return null;
  }
}

let reading = null;

/** { count, working, greenhouseUrl }. `count` is how many work items wait for a person's help, and
 * `working` lists the summaries of the work items that workers hold now; each is null when the
 * Greenhouse cannot be read or its address is not known. GET /api/dashboard is the read that every
 * page of the Greenhouse's app makes, and the Greenhouse answers it from a copy that it keeps for
 * each change of its data. Reads that overlap share one request. */
export function readNeeds() {
  reading ??= (async () => {
    const url = await greenhouseUrl();
    if (!url) return { count: null, working: null, greenhouseUrl: null };
    const [count, working] = await Promise.all([readWithEtag(url, "/api/help", needsCount), readWithEtag(url, "/api/dashboard", workingItems)]);
    return { count, working, greenhouseUrl: url };
  })().finally(() => { reading = null; });
  return reading;
}

/** Sends `body` to `path` on the Greenhouse with the developer's GitHub token, for the framed needs
 * page. Answers { ok: true, body } with the Greenhouse's JSON, or { ok: false, error }, where
 * `error` is the Greenhouse's own `error` when its answer has one. `ghToken` gets the token, from
 * `gh auth token` unless a test gives another. */
export async function passChange({ path, body } = {}, { ghToken = defaultToken } = {}) {
  if (!helpPath(path)) return { ok: false, error: `the dashboard passes on only changes under /api/help/, not ${JSON.stringify(path)}` };
  const url = await greenhouseUrl();
  if (!url) return { ok: false, error: "Bloom's tool server did not say where the Greenhouse runs" };
  let token;
  try { token = await ghToken(); }
  catch (error) { return { ok: false, error: "could not get your GitHub token from `gh auth token`: " + String(error.message).split("\n")[0] }; }
  try {
    const response = await fetch(url + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(30_000),
    });
    const answer = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: answer?.error ?? `the Greenhouse answered ${response.status}` };
    return { ok: true, body: answer };
  } catch (error) {
    return { ok: false, error: "could not reach the Greenhouse: " + error.message };
  }
}
