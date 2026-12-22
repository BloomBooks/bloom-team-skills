// The Nightly tab: how far each repo's nightly ("Nightly Build and Test" on master, NIGHTLIES) is from
// green and what holds them up, from GitHub, the Greenhouse and YouTrack. The service reads it every 15
// minutes while a page shows, and on Refresh (service.mjs, readNightly), and sends it with the state;
// the rail's Nightly item shows its summary from any tab.
//
//   the runs       GitHub's runs of each repo's workflow on master, hand-started ones too; the jobs of
//                  each finished run that the streak needs
//   the triage     the Greenhouse's triage of each repo's newest run (the repo's triage order, GET
//                  .../nightly-runs/newest), and the triages of the streak's runs (GET
//                  .../nightly-runs?after=)
//   the cards      the unresolved cards that the newest triages name, the unresolved cards tagged
//                  "Nightly Failure", and every blocker of the nightly that the Greenhouse lists (GET
//                  /api/blocking?what=nightly, read in blocking.mjs's readBlockers)
//   fix state      each card's work item in the Greenhouse's card-fixing orders (GET /api/orders finds
//                  them by kind; GET .../cards on each), the nightly-fix order 3's first, and its PR's
//                  state on GitHub
import { ghJson } from "./gh.mjs";
import { readBlockers, prKey } from "./blocking.mjs";
import { greenhouseUrl } from "./greenhouse-worker.mjs";
import { callService } from "../../bloom-services/sources.mjs";
import { CLAIM_FIELDS, claimsOf } from "./claims.mjs";

const DESKTOP = "BloomBooks/BloomDesktop";
/** The nightlies that the tab shows, in its order: each repo, its short name for the lines, the Greenhouse's
 * order that triages its runs, and whether a run started by hand can untick its BloomE2E suite. */
export const NIGHTLIES = [
  { repo: DESKTOP, name: "Desktop", triageOrder: 9, canUntickE2e: true },
  { repo: "BloomBooks/bloom-player", name: "Player", triageOrder: 14, canUntickE2e: false },
  { repo: "BloomBooks/BloomLibrary2", name: "Library", triageOrder: 18, canUntickE2e: false },
  { repo: "BloomBooks/BloomReader", name: "Reader", triageOrder: 17, canUntickE2e: false },
];
export const NIGHTLY_WORKFLOW = "Nightly Build and Test";
export const FIX_ORDER = 3;
export const NIGHTLY_TAG = "Nightly Failure";
/** The kind of a Greenhouse order whose work items each fix a YouTrack card. */
export const FIX_KIND = "fix_youtrack_cards";
const E2E_JOB = /^BloomE2E shard\b/;
const TEST_STEP = /^Run .*tests$/;

// ---- the runs --------------------------------------------------------------------------------------

/** Whether a finished run ran the BloomE2E suite: a run started by hand can untick it, and then
 * GitHub skips every shard's job. A run whose jobs are not known counts as having run it. */
export const e2eRan = jobs => !Array.isArray(jobs) || jobs.some(j => E2E_JOB.test(j.name) && j.conclusion !== "skipped");

/** The jobs of a finished run that ran no tests: a job that has test steps ("Run BloomE2E tests") and
 * none of them ran, because a step before them failed. A job that GitHub skipped is left out. */
export const jobsWithoutTests = jobs => (jobs || [])
  .filter(j => j.conclusion !== "skipped")
  .filter(j => { const steps = (j.steps || []).filter(s => TEST_STEP.test(s.name)); return steps.length && !steps.some(s => s.conclusion === "success" || s.conclusion === "failure"); })
  .map(j => j.name)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

/** How many finished runs in a row, newest first, have failed. `runs` are GitHub's runs newest first
 * ({ databaseId, event, status, conclusion, createdAt }); `jobsOf(id)` gives a run's jobs (async).
 * A run still going is not counted. A run that failed extends the streak and one that succeeded ends
 * it, except a run whose BloomE2E suite was unticked, which does neither, and a cancelled run, which
 * does neither either. Only a run started by hand can untick a suite, so only those runs' jobs are
 * read. `ended` is false when every run listed failed, so the streak may be longer. */
export async function streakOf(runs, jobsOf) {
  const failed = [], neutral = [];
  for (const run of runs) {
    if (run.status !== "completed") continue;
    if (run.conclusion !== "success" && run.conclusion !== "failure") { neutral.push({ id: run.databaseId, why: run.conclusion || "unfinished" }); continue; }
    if (run.event === "workflow_dispatch" && !e2eRan(await jobsOf(run.databaseId))) { neutral.push({ id: run.databaseId, why: "e2e-unticked" }); continue; }
    if (run.conclusion === "success") return { count: failed.length, since: failed.at(-1)?.createdAt ?? null, runs: failed.map(r => r.databaseId), neutral, ended: true };
    failed.push(run);
  }
  return { count: failed.length, since: failed.at(-1)?.createdAt ?? null, runs: failed.map(r => r.databaseId), neutral, ended: false };
}

// ---- the cards ---------------------------------------------------------------------------------------

/** The cards that a triage's note names ("BL-17426"), each once, in the order it names them. */
export const cardsIn = note => [...new Set([...String(note ?? "").matchAll(/\bBL-(\d+)\b/gi)].map(m => "BL-" + m[1]))];

/** The repos whose nightly a card's failure was in, from `text` (its description and comments): every
 * repo of NIGHTLIES with a run linked there, since each triage links the run on the card. A card with
 * no such link was tagged by hand and counts as BloomDesktop's. The card's summary cannot say: a
 * triage tags an existing card without renaming it, so a "Bloom Player: ..." card can be a failure
 * of Bloom Library's nightly. */
export function reposOf(text) {
  const linked = NIGHTLIES.map(n => n.repo).filter(repo => String(text ?? "").toLowerCase().includes(`github.com/${repo}/actions/runs/`.toLowerCase()));
  return linked.length ? linked : [DESKTOP];
}

/** The ids of the Greenhouse's card-fixing orders, from GET /api/orders: the nightly-fix order 3
 * always, then every order of the kind FIX_KIND, whatever its status, since a paused or closed
 * order's work item can still hold a card's PR. */
export const fixOrdersOf = orders => [...new Set([FIX_ORDER, ...(Array.isArray(orders) ? orders : []).filter(o => o?.kind === FIX_KIND && o.id != null).map(o => o.id)])];

/** Whether work item `a` says more about its card's fix than `b`: an item in the nightly-fix order 3
 * wins; otherwise one that was not cancelled, since a cancelled item is a fix that nobody will make;
 * otherwise the newer one (the higher id, as the Greenhouse numbers work items in one sequence across
 * its orders), which is the card's latest try. */
const betterItem = (a, b) => (a.order === FIX_ORDER) - (b.order === FIX_ORDER) || (a.status !== "cancelled") - (b.status !== "cancelled") || (Number(a.id) || 0) - (Number(b.id) || 0);

/** Each card's one work item across the card-fixing orders, as `fixStateOf` takes it, with the id of
 * its order added as `order`. `byOrder` is [{ order, items }], `items` being what GET
 * /api/orders/<order>/cards answered (not a list when the read failed). The item that betterItem
 * prefers is the card's. */
export function fixItemsOf(byOrder) {
  const best = new Map();
  for (const { order, items } of byOrder || []) for (const i of Array.isArray(items) ? items : []) {
    if (!i?.card) continue;
    const key = String(i.card).toUpperCase(), item = { ...i, order };
    if (!best.has(key) || betterItem(item, best.get(key)) > 0) best.set(key, item);
  }
  return [...best.values()];
}

/** How a card's fix stands in the Greenhouse, from its work item (fixItemsOf; undefined when it has
 * none) and its PR on GitHub (`pr`: { state, isDraft,
 * createdAt, mergedAt }, undefined while it is not known): { kind, since, pr }, `since` being when
 * that state began where the data says so.
 *   none        no work item          ready       waiting to be claimed     working     a worker on it
 *   needs-help  needs a person        failed      a worker's try failed      cancelled   cancelled
 *   no-pr       finished with no PR   pr-open     PR open, waits on review   pr-draft    PR open as a draft
 *   pr-merged   merged, not yet proven by a nightly (the card is still unresolved)
 *   pr-closed   PR closed without merging          pr-unknown  PR whose state could not be read */
export function fixStateOf(item, pr) {
  if (!item) return { kind: "none", since: null, pr: null };
  const prUrl = item.pr_url || null;
  const simple = { ready: "ready", working: "working", needs_help: "needs-help", failed: "failed", cancelled: "cancelled" }[item.status];
  if (simple) return { kind: simple, since: null, pr: prUrl };
  if (item.status !== "succeeded") return { kind: "none", since: null, pr: prUrl };
  if (!prUrl) return { kind: "no-pr", since: item.finished_at ?? null, pr: null };
  if (!pr) return { kind: "pr-unknown", since: null, pr: prUrl };
  if (pr.state === "MERGED") return { kind: "pr-merged", since: pr.mergedAt ?? null, pr: prUrl };
  if (pr.state === "CLOSED") return { kind: "pr-closed", since: pr.closedAt ?? null, pr: prUrl };
  return { kind: pr.isDraft ? "pr-draft" : "pr-open", since: pr.createdAt ?? item.finished_at ?? null, pr: prUrl };
}

/** The fix states with nobody on them: nothing will happen to the card until a person acts. */
const NOBODY = new Set(["none", "needs-help", "failed", "cancelled", "no-pr", "pr-closed"]);

/** The fix states whose PR is open, so that a claim on it still waits for its review. */
const OPEN_PR = new Set(["pr-open", "pr-draft"]);

/** The YouTrack login of the Greenhouse's worker account, which is no person: a card assigned to it
 * has someone on it only when its work item says so. */
export const WORKER_LOGIN = "Greenhouse_Worker";

/** The person who works on a card: its assignee, while the card is In Progress and assigned to
 * someone other than the Greenhouse's worker account; null otherwise. */
export const personOf = card => (card?.state === "In Progress" && card.assignee && card.assigneeLogin !== WORKER_LOGIN ? card.assignee : null);

/** The person whose answer a card waits on: its assignee, while the card is in Has Comments and
 * assigned to someone other than the Greenhouse's worker account; null otherwise. The Greenhouse
 * Supervisor puts a card there when it moves a worker's question onto the card. */
export const waitsOnOf = card => (card?.state === "Has Comments" && card.assignee && card.assigneeLogin !== WORKER_LOGIN ? card.assignee : null);

/** The person who holds a card that blocks the nightly (`blocks` truthy): its assignee, in any State
 * but Has Comments (which waitsOnOf names), while it is assigned to someone other than the
 * Greenhouse's worker account; null otherwise, and for a card that blocks nothing. A blocker's fix
 * can sit for days in Ready For Code Review or as a draft PR, and the tab must say whom it waits on. */
export const holderOf = (card, blocks) => (blocks && card?.state !== "Has Comments" && card?.assignee && card.assigneeLogin !== WORKER_LOGIN ? card.assignee : null);

/** When a card was last assigned to `login`, as an ISO time, from YouTrack's activities on the card
 * (oldest first, each { timestamp, field: { name }, added: [{ login }] }); null when none says. */
export function assignedAt(activities, login) {
  const last = (activities || []).filter(a => a.field?.name === "Assignee" && (a.added || []).some(u => u.login === login)).at(-1);
  return last ? new Date(last.timestamp).toISOString() : null;
}

/** The Nightly tab's lines, one per card, in the order they show: first the lines that block the
 * nightly (🚧), then the rest; within each, first the lines with nobody on them (no person on the card and a fix state in NOBODY), then the
 * card that has failed the most nights in a row, then by card id.
 *   named     the cards that the newest triages name        tagged   the cards tagged Nightly Failure
 *   blockers  readBlockers("nightly")                        cards    { id: { summary, state, assignee, assigneeLogin,
 *                                                                     resolved, assignedAt, repos } } from YouTrack,
 *                                                                     `repos` by reposOf
 *   items     one work item per card (fixItemsOf)            prs      { prKey: PR state } from GitHub, with
 *                                                                     the PR's open claims (claims.mjs)
 *   triages   { repo: the triages of its streak, oldest first, each with its note }; a card's `nights`
 *             is how many of the newest ones in a row name it, in the repo of its own (`repos`) where
 *             that is most. Another repo's triage can name the card in passing, so it does not count
 * A line's `nightlies` is the names of the nightlies that its card failed in ("Library"), [] for
 * a line whose card is not known. A card that a triage names and YouTrack says is resolved holds nothing up, so it is left out; a
 * blocker stays whatever its card says. A blocker with no card is a line of its own, by its label.
 * A line's `claims` is who claimed its fix's PR for review and when ([{ by, at }]), while the PR is
 * open; [] for none. A line's `waitsOn` is { person, since } while the card waits on that person's
 * answer (waitsOnOf), `since` being when the card was last assigned to them (null when not known);
 * null otherwise. A blocking line's `holds` is { person, since } while its card is assigned to a
 * person in any other State (holderOf), `since` again being when it was assigned to them; null
 * otherwise. Someone is on a card that waits on or is held by a person, so it is not `nobody`. A line's
 * `workItem` is its work item's id, and `workItemOrder` the id of the order that holds it (null when
 * the work item comes from a blocker, which does not say). */
export function nightlyLines({ named = [], tagged = [], blockers = [], cards = {}, items = [], prs = {}, triages = {} }) {
  const blockerOf = new Map(blockers.filter(b => b.card).map(b => [b.card, b]));
  const ids = [...new Set([...blockers.filter(b => b.card).map(b => b.card), ...tagged, ...named.filter(id => cards[id] && !cards[id].resolved)])];
  const itemOf = new Map(items.filter(i => i.card).map(i => [String(i.card).toUpperCase(), i]));
  const notes = Object.fromEntries(Object.entries(triages).map(([repo, list]) => [repo, list.map(t => cardsIn(t.note))]));
  const inARow = (id, of = []) => { let n = 0; for (let k = of.length - 1; k >= 0 && of[k].includes(id); k--) n++; return n; };
  const line = (id, blocker) => {
    const card = id ? cards[id] : null;
    const item = id ? itemOf.get(id) : null;
    const prUrl = item?.pr_url || blocker?.prUrl || null;
    const fix = item ? fixStateOf(item, prs[prKey(prUrl)]) : prUrl ? fixStateOf({ status: "succeeded", pr_url: prUrl }, prs[prKey(prUrl)]) : fixStateOf(undefined);
    const person = personOf(card);
    const waiter = waitsOnOf(card);
    const holder = holderOf(card, blocker);
    const repos = card?.repos ?? [];
    return {
      card: id, label: id ? card?.summary ?? "" : blocker.label, url: id ? `https://issues.bloomlibrary.org/youtrack/issue/${id}` : null,
      state: card?.state ?? null, person, fix, workItem: item?.id ?? blocker?.workItem ?? null, workItemOrder: item ? item.order ?? null : null,
      blocks: blocker ? { reason: blocker.reason } : null,
      named: id ? named.includes(id) : false, tagged: id ? tagged.includes(id) : false,
      nightlies: NIGHTLIES.filter(n => repos.includes(n.repo)).map(n => n.name),
      nights: Math.max(0, ...repos.map(repo => inARow(id, notes[repo]))),
      claims: OPEN_PR.has(fix.kind) ? prs[prKey(fix.pr)]?.claims ?? [] : [],
      waitsOn: waiter ? { person: waiter, since: card.assignedAt ?? null } : null,
      holds: holder ? { person: holder, since: card.assignedAt ?? null } : null,
      nobody: !person && !waiter && !holder && NOBODY.has(fix.kind),
    };
  };
  const lines = [...ids.map(id => line(id, blockerOf.get(id))), ...blockers.filter(b => !b.card).map(b => line(null, b))];
  return lines.sort((a, b) => !!b.blocks - !!a.blocks || b.nobody - a.nobody || b.nights - a.nights || String(a.card ?? a.label).localeCompare(String(b.card ?? b.label), undefined, { numeric: true }));
}

/** Whether a repo's nightly (readOne) needs no look, so that the tab folds it into one line: its newest
 * finished run passed and ran every job's tests, no streak of failures stands (one does when that run
 * had BloomE2E unticked), and its triage neither failed nor needs help. */
export const isClean = n => n.lastFinished?.conclusion === "success" && !n.lastFinished.noTests?.length && !n.streak.count
  && !["failed", "needs_help"].includes(n.triage?.status);

/** The rail's summary of the tab: `failing`, { name, streak } of each nightly whose newest finished run
 * failed; `tone` "failing" while there is one, "green" when every nightly's newest finished run
 * passed, "unknown" otherwise; `nobody`, how many lines have nobody on them. */
export function nightlySummary(read) {
  const nightlies = read?.nightlies ?? [];
  const failing = nightlies.filter(n => n.lastFinished?.conclusion === "failure").map(n => ({ name: n.name, streak: n.streak?.count ?? 0 }));
  let tone = "unknown";
  if (failing.length) tone = "failing";
  else if (nightlies.length && nightlies.every(n => n.lastFinished?.conclusion === "success")) tone = "green";
  return { tone, nobody: (read?.lines || []).filter(l => l.nobody).length, failing };
}

/** What the tab shows after `read`, when `last` was shown before it (null at first). A nightly whose
 * runs could not be listed keeps its last good read, and when none could, so do the lines, so that a
 * failure of GitHub does not empty the tab. The errors are always the new read's. */
export function keepLastGood(last, read) {
  if (!last) return read;
  if (!read.nightlies.some(n => n.newest)) return { ...last, at: read.at, errors: read.errors };
  return { ...read, nightlies: read.nightlies.map(n => (n.newest ? n : last.nightlies.find(l => l.repo === n.repo) ?? n)) };
}

// ---- reading it -----------------------------------------------------------------------------------

/** How many of a nightly's newest runs are read. */
const RUN_LIMIT = 50;
/** GitHub's runs of `repo`'s nightly on master, newest first: the last RUN_LIMIT. */
async function listRuns(repo) {
  return ghJson(["run", "list", "-R", repo, "--workflow", NIGHTLY_WORKFLOW, "--branch", "master", "-L", String(RUN_LIMIT),
    "--json", "databaseId,event,status,conclusion,createdAt,updatedAt,url,headSha,displayTitle"]);
}

// A finished run's jobs do not change, so each run's are read once while the service runs.
const jobsCache = new Map();
async function jobsOf(repo, id) {
  if (!jobsCache.has(id)) jobsCache.set(id, ghJson(["api", `repos/${repo}/actions/runs/${id}/jobs?per_page=100&filter=latest`]).then(j => j.jobs ?? []).catch(e => { jobsCache.delete(id); throw e; }));
  return jobsCache.get(id);
}

async function greenhouse(base, path) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`the Greenhouse answered ${response.status} to ${path}`);
  return response.json();
}

const YT_FIELDS = "idReadable,summary,description,resolved,comments(text),customFields(name,value(name,login,fullName))";
const fieldOf = (issue, name) => issue.customFields?.find(c => c.name === name)?.value ?? null;
/** { id: { summary, state, assignee, assigneeLogin, resolved, repos } } for each card that `query` finds. */
async function ytCards(query) {
  const page = await (await callService("youtrack", `/issues?${new URLSearchParams({ query, fields: YT_FIELDS, $top: "200" })}`)).json();
  if (!Array.isArray(page)) throw new Error(page?.error_description || page?.error || "YouTrack did not answer with a list");
  return Object.fromEntries(page.map(i => {
    const assignee = fieldOf(i, "Assignee");
    return [i.idReadable, { summary: i.summary, state: fieldOf(i, "State")?.name ?? null, assignee: assignee ? assignee.fullName || assignee.name || assignee.login : null, assigneeLogin: assignee?.login ?? null, resolved: !!i.resolved, repos: reposOf([i.description, ...(i.comments ?? []).map(c => c.text)].join("\n")) }];
  }));
}

/** When the card `id` was last assigned to `login` (assignedAt), from its YouTrack activities. */
async function ytAssignedAt(id, login) {
  const query = new URLSearchParams({ categories: "CustomFieldCategory", fields: "timestamp,field(name),added(login)", $top: "500" });
  const page = await (await callService("youtrack", `/issues/${id}/activities?${query}`)).json();
  if (!Array.isArray(page)) throw new Error(page?.error_description || page?.error || "YouTrack did not answer with a list");
  return assignedAt(page, login);
}

/** { prKey: { state, isDraft, createdAt, mergedAt, closedAt, claims } } for each of `urls`, in one
 * GraphQL request; claims is the PR's open claims (claims.mjs, claimsOf). */
async function prStates(urls) {
  // GitHub finds a resource only by its URL as GitHub spells it, so each is asked for as given.
  const unique = [...new Map(urls.filter(Boolean).map(u => [prKey(u), u.trim().replace(/[?#].*$/, "").replace(/\/+$/, "")])).entries()];
  if (!unique.length) return {};
  const query = `query { ${unique.map(([, u], k) => `p${k}: resource(url: ${JSON.stringify(u)}) { ... on PullRequest { state isDraft createdAt mergedAt closedAt ${CLAIM_FIELDS} } }`).join(" ")} }`;
  const data = (await ghJson(["api", "graphql", "-f", "query=" + query])).data || {};
  return Object.fromEntries(unique.map(([key], k) => [key, data[`p${k}`]]).filter(([, v]) => v?.state)
    .map(([key, v]) => [key, { state: v.state, isDraft: v.isDraft, createdAt: v.createdAt, mergedAt: v.mergedAt, closedAt: v.closedAt, claims: claimsOf(v) }]));
}

/** The work items of every card-fixing order, one per card (fixItemsOf). `get(path)` reads the
 * Greenhouse; `attempt(what, fn, fallback)` runs `fn` and gives `fallback` when it throws, naming
 * `what` in the tab's errors. Order 3's work items are read while the orders are listed; when the
 * list cannot be read, only order 3's are. */
export async function readFixItems(get, attempt) {
  const extras = attempt("the Greenhouse's orders", () => get("/api/orders"), null).then(orders =>
    Promise.all(fixOrdersOf(orders).filter(id => id !== FIX_ORDER).map(async order =>
      ({ order, items: await attempt(`the work items of order ${order}`, () => get(`/api/orders/${order}/cards`), []) }))));
  const [items, others] = await Promise.all([attempt("the fix order's work items", () => get(`/api/orders/${FIX_ORDER}/cards`), []), extras]);
  return fixItemsOf([{ order: FIX_ORDER, items }, ...others]);
}

/** One of NIGHTLIES as the tab shows it: { repo, name, newest, lastFinished, streak, triage, clean }, with
 * `triages`, those of its streak, for the lines. `base` is the Greenhouse's URL, null when unknown;
 * `attempt` is readNightly's. */
async function readOne({ repo, name, triageOrder, canUntickE2e }, base, attempt) {
  const runs = await attempt(`${name}'s runs on GitHub`, () => listRuns(repo), []);
  const lastFinished = runs.find(r => r.status === "completed") ?? null;
  const gh = (what, path, fallback) => (base ? attempt(what, () => greenhouse(base, path), fallback) : fallback);
  const triaged = `/api/orders/${triageOrder}/nightly-runs`;
  const [streak, lastJobs, triage] = await Promise.all([
    attempt(`the jobs of ${name}'s runs`, () => streakOf(runs, id => (canUntickE2e ? jobsOf(repo, id) : null)), { count: 0, since: null, runs: [], neutral: [], ended: false }),
    lastFinished ? attempt(`the jobs of ${name}'s last run`, () => jobsOf(repo, lastFinished.databaseId), null) : null,
    gh(`${name}'s newest triage`, triaged + "/newest", null),
  ]);
  // The streak's triages start after the run before its oldest one.
  const triages = streak.runs.length ? await gh(`the triages of ${name}'s streak`, `${triaged}?after=${Math.min(...streak.runs) - 1}`, []) : [];
  const runOf = r => r && { id: r.databaseId, url: r.url, event: r.event, status: r.status, conclusion: r.conclusion, at: r.createdAt, sha: r.headSha?.slice(0, 10) };
  const shown = {
    repo, name, newest: runOf(runs[0] ?? null),
    lastFinished: lastFinished && { ...runOf(lastFinished), e2eRan: !canUntickE2e || e2eRan(lastJobs), noTests: lastJobs ? jobsWithoutTests(lastJobs) : null },
    streak: { count: streak.count, since: streak.since, ended: streak.ended || runs.length < RUN_LIMIT, skipped: streak.neutral.length },
    triage: triage && { id: triage.id, run: triage.nightly_run, status: triage.status, needs: triage.needs ?? null, note: triage.note ?? "", failedMachines: triage.failedMachines ?? 0 },
  };
  return { ...shown, clean: isClean(shown), triages: Array.isArray(triages) ? triages : [] };
}

/** Reads everything the Nightly tab shows: { at, errors, nightlies, lines }, `nightlies` being one
 * readOne for each of NIGHTLIES. Each source that cannot be read is named in `errors`, and the tab
 * shows what the others said. */
export async function readNightly() {
  const errors = [];
  const attempt = async (what, fn, fallback) => { try { return await fn(); } catch (e) { errors.push(`${what}: ${String(e.message).split("\n")[0]}`); return fallback; } };

  const base = await greenhouseUrl();
  if (!base) errors.push("the Greenhouse: Bloom's tool server did not say where it runs");
  const [read, blockers, items, tagged] = await Promise.all([
    Promise.all(NIGHTLIES.map(n => readOne(n, base, attempt))),
    base ? attempt("the nightly's blockers", () => readBlockers("nightly"), []) : [],
    base ? readFixItems(path => greenhouse(base, path), attempt) : [],
    attempt("YouTrack's Nightly Failure cards", () => ytCards(`project: BL tag: {${NIGHTLY_TAG}} #Unresolved`), {}),
  ]);
  const triages = Object.fromEntries(read.map(n => [n.repo, n.triages]));
  const nightlies = read.map(({ triages: _, ...n }) => n);
  const named = [...new Set(nightlies.flatMap(n => cardsIn(n.triage?.note)))];
  const others = [...new Set([...named, ...blockers.map(b => b.card).filter(Boolean)])].filter(id => !tagged[id]);
  const cards = { ...tagged, ...(others.length ? await attempt("the triages' cards in YouTrack", () => ytCards(`issue id: ${others.join(", ")}`), {}) : {}) };
  // A card that waits on a person's answer, or a blocker that a person holds, says since when: one
  // read of its activities each.
  const blocking = new Set(blockers.map(b => b.card).filter(Boolean));
  await Promise.all(Object.entries(cards).filter(([id, c]) => waitsOnOf(c) || holderOf(c, blocking.has(id))).map(([id, c]) =>
    attempt(`when ${id} was assigned to ${c.assignee}`, async () => { c.assignedAt = await ytAssignedAt(id, c.assigneeLogin); })));
  const wanted = new Set([...Object.keys(cards), ...blockers.map(b => b.card).filter(Boolean)]);
  const prUrls = [...items.filter(i => wanted.has(String(i.card).toUpperCase())).map(i => i.pr_url), ...blockers.map(b => b.prUrl)];
  const prs = await attempt("the fixes' PRs", () => prStates(prUrls), {});
  return { at: Date.now(), errors, nightlies, lines: nightlyLines({ named, tagged: Object.keys(tagged), blockers, cards, items, prs, triages }) };
}
