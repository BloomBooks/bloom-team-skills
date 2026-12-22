import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { bookFolderName, configure, parseReadonlyTarget, s3Listing, sourceCommands, supabaseLogsRequest, supabaseTarget, unzip, withQueryParameters } from "./sources.mjs";

test("s3Listing reads each file's key and size whatever other elements S3 puts between them", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><KeyCount>2</KeyCount><IsTruncated>true</IsTruncated>`
        + `<NextContinuationToken>a&amp;b</NextContinuationToken>`
        + `<Contents><Key>id/1/زناٞور/a.css</Key><LastModified>2026-12-03T14:33:09.000Z</LastModified><ETag>&quot;95&quot;</ETag>`
        + `<ChecksumAlgorithm>CRC64NVME</ChecksumAlgorithm><ChecksumType>FULL_OBJECT</ChecksumType><Size>6727</Size><StorageClass>STANDARD</StorageClass></Contents>`
        + `<Contents><Key>id/1/Tom &amp; Jerry/b.png</Key><Size>10</Size></Contents></ListBucketResult>`;
    assert.deepEqual(s3Listing(xml), {
        files: [{ key: "id/1/زناٞور/a.css", size: 6727 }, { key: "id/1/Tom & Jerry/b.png", size: 10 }],
        nextToken: "a&b",
    });
});

test("s3Listing gives no next token for the last page", () => {
    assert.equal(s3Listing("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>").nextToken, undefined);
});

test("bookFolderName keeps letters and marks in any script and replaces punctuation", () => {
    assert.equal(bookFolderName("زناٞور"), "زناٞور");
    assert.equal(bookFolderName("The Lazy Goat: part 1?"), "The Lazy Goat_ part 1_");
});

// A zip holding these files, each deflated or stored as `method` says, with names written as
// UTF-8 bytes. It fills in the fields that unzip skips too, so that other zip tools open it.
function makeZip(files) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const { name, content, method } of files) {
        const nameBytes = Buffer.from(name, "utf8");
        const data = method === 8 ? zlib.deflateRawSync(content) : content;
        const crc = zlib.crc32(content);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(content.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        locals.push(local, nameBytes, data);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(method, 10);
        entry.writeUInt32LE(crc, 16);
        entry.writeUInt32LE(data.length, 20);
        entry.writeUInt32LE(content.length, 24);
        entry.writeUInt16LE(nameBytes.length, 28);
        entry.writeUInt32LE(offset, 42);
        central.push(entry, nameBytes);
        offset += local.length + nameBytes.length + data.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unzip-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return path.join(dir, "out");
}

test("unzip writes deflated and stored files, keeping non-ASCII names", (t) => {
    const dir = tempDir(t);
    const html = Buffer.from("<html>" + "page ".repeat(200) + "</html>");
    const order = Buffer.from("order");
    const written = unzip(makeZip([
        { name: "Book-1/Book-1.htm", content: html, method: 8 },
        { name: "Book-1/Koatəplan Nat.BloomBookOrder", content: order, method: 0 },
    ]), dir);
    assert.deepEqual(written, [path.join("Book-1", "Book-1.htm"), path.join("Book-1", "Koatəplan Nat.BloomBookOrder")]);
    assert.deepEqual(fs.readFileSync(path.join(dir, "Book-1", "Book-1.htm")), html);
    assert.deepEqual(fs.readFileSync(path.join(dir, "Book-1", "Koatəplan Nat.BloomBookOrder")), order);
});

test("unzip refuses a zip whose files unpack to more than its limit", (t) => {
    const dir = tempDir(t);
    const zeros = Buffer.alloc(600);
    // Each file alone fits in 1000 bytes; the two together do not.
    assert.throws(() => unzip(makeZip([{ name: "a", content: zeros, method: 8 }, { name: "b", content: zeros, method: 0 }]), dir, 1000), /more than/);
    // One deflated file over the limit is stopped while it unpacks.
    assert.throws(() => unzip(makeZip([{ name: "c", content: Buffer.alloc(5000), method: 8 }]), dir, 1000), /more than/);
});

test("unzip refuses a damaged or cut-off file", (t) => {
    const content = Buffer.from("a page of the book");
    const zip = makeZip([{ name: "page.htm", content, method: 0 }]);
    const damaged = Buffer.from(zip);
    damaged[30 + "page.htm".length] ^= 0xff; // the file's first byte
    assert.throws(() => unzip(damaged, tempDir(t)), /damaged/);
    // The directory says the file is longer than what the zip holds before its end.
    const cutOff = Buffer.from(zip);
    const entry = cutOff.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    cutOff.writeUInt32LE(cutOff.length, entry + 20);
    assert.throws(() => unzip(cutOff, tempDir(t)), /damaged/);
});

test("unzip refuses a file that would land outside its folder", (t) => {
    const dir = tempDir(t);
    const zip = makeZip([{ name: "../escaped.txt", content: Buffer.from("x"), method: 0 }]);
    assert.throws(() => unzip(zip, dir), /must be inside/);
    assert.equal(fs.existsSync(path.join(path.dirname(dir), "escaped.txt")), false);
});

test("withQueryParameters encodes each name=value argument and joins them to the path", () => {
    const parsed = (p) => {
        const url = new URL(p, "https://example.org");
        return [url.pathname, [...url.searchParams]];
    };
    assert.deepEqual(parsed(withQueryParameters("/agiles/89-5/sprints", ["fields=id,name,archived", "$top=200"])),
        ["/agiles/89-5/sprints", [["fields", "id,name,archived"], ["$top", "200"]]]);
    assert.deepEqual(parsed(withQueryParameters("/issues?fields=idReadable", ["query=project: BL tag: {Found by Greenhouse} a&b=c%+"])),
        ["/issues", [["fields", "idReadable"], ["query", "project: BL tag: {Found by Greenhouse} a&b=c%+"]]]);
    assert.equal(withQueryParameters("/users/me", []), "/users/me");
    assert.throws(() => withQueryParameters("/issues", ["=x"]), /name=value/);
    assert.throws(() => withQueryParameters("/issues", ["fields"]), /name=value/);
});

test("parse-readonly reads production unless --env names dev or unittest", () => {
    assert.deepEqual(parseReadonlyTarget(["/schemas"]), { service: "parse", path: "/schemas" });
    for (const [environment, service] of [["prod", "parse"], ["dev", "parse-dev"], ["unittest", "parse-unittest"]]) {
        assert.deepEqual(parseReadonlyTarget(["--env", environment, "/schemas"]), { service, path: "/schemas" });
    }
    assert.equal(parseReadonlyTarget(["/classes/books", "limit=1"]).path, "/classes/books?limit=1");
    assert.throws(() => parseReadonlyTarget(["--env", "staging", "/schemas"]), /usage: parse-readonly/);
    assert.throws(() => parseReadonlyTarget(["--env", "dev"]), /usage: parse-readonly/);
    assert.throws(() => parseReadonlyTarget([]), /usage: parse-readonly/);
    assert.throws(() => parseReadonlyTarget(["--env", "toString", "/schemas"]), /usage: parse-readonly/);
    assert.throws(() => parseReadonlyTarget(["https://evil.example/x"]), /API path starting with \//);
});

/** Runs `work` with the tool server at http://tools.test answered by `answer`, and returns the
 * requests that reached it. */
async function withToolServer(answer, work) {
    const original = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, init) => {
        sent.push({ url, init });
        return answer(url, init);
    };
    configure({ workerUrl: "http://tools.test", token: "caller-token" });
    try {
        await work();
    } finally {
        globalThis.fetch = original;
        configure();
    }
    return sent;
}

test("parse-readonly sends a GET to the tool server's service for that Parse server", async () => {
    const sent = await withToolServer(() => new Response('{"results":[{"objectId":"a1"}]}', { headers: { "Bloom-Bot-Forwarded": "yes" } }), async () => {
        const printed = await sourceCommands["parse-readonly"](["--env", "dev", "/classes/apiAccount", "limit=1", "keys=objectId"]);
        assert.match(printed, /"objectId": "a1"/);
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "http://tools.test/parse-dev/classes/apiAccount?limit=1&keys=objectId");
    assert.equal(sent[0].init.method, "GET");
    assert.equal(sent[0].init.headers.Authorization, "Bearer caller-token");
});

test("parse-readonly passes on the tool server's word when it lacks that server's key", async () => {
    const error = "PARSE_READ_ONLY_MASTER_KEY_UNITTEST is not among the bot's service tokens yet, so the bot has no parse-unittest access. The maintainer adds it.";
    await withToolServer(() => Response.json({ error }, { status: 400 }), async () => {
        await assert.rejects(sourceCommands["parse-readonly"](["--env", "unittest", "/schemas"]), { message: error });
    });
});

const NOW = Date.parse("2026-12-16T12:00:00Z");
const isoRange = ({ start, end }) => [start, end].map((time) => new Date(time).toISOString());

test("supabase-logs reads the last hour of production unless told otherwise", () => {
    const request = supabaseLogsRequest([], NOW);
    assert.equal(request.service, "supabase");
    assert.deepEqual(isoRange(request), ["2026-12-16T11:00:00.000Z", "2026-12-16T12:00:00.000Z"]);
    assert.equal(request.limit, 100);
    assert.equal(supabaseLogsRequest(["--env", "staging"], NOW).service, "supabase-staging");
});

test("supabase-logs takes a time as how long ago or as a UTC time", () => {
    const range = (...args) => isoRange(supabaseLogsRequest(args, NOW));
    assert.deepEqual(range("--since", "30m"), ["2026-12-16T11:30:00.000Z", "2026-12-16T12:00:00.000Z"]);
    assert.deepEqual(range("--since", "1d"), ["2026-12-15T12:00:00.000Z", "2026-12-16T12:00:00.000Z"]);
    assert.deepEqual(range("--until", "3h"), ["2026-12-16T08:00:00.000Z", "2026-12-16T09:00:00.000Z"]);
    assert.deepEqual(range("--since", "2026-12-15T22:40", "--until", "2026-12-15 23:10:30.5Z"), ["2026-12-15T22:40:00.000Z", "2026-12-15T23:10:30.500Z"]);
    assert.deepEqual(range("--since", "2026-12-16", "--until", "2026-12-16T03:00+02:00"), ["2026-12-16T00:00:00.000Z", "2026-12-16T01:00:00.000Z"]);
});

test("supabase-logs refuses arguments that it can't carry out", () => {
    const refused = (message, ...args) => assert.throws(() => supabaseLogsRequest(args, NOW), message, args.join(" "));
    refused(/usage: supabase-logs/, "--env", "dev");
    refused(/usage: supabase-logs/, "--env", "toString");
    refused(/usage: supabase-logs/, "--functions", "fs");
    refused(/usage: supabase-logs/, "fs");
    refused(/usage: supabase-logs/, "--limit", "0");
    for (const filter of [["--function", "fs"], ["--errors"], ["--search", "x"], ["--limit", "5"]]) refused(/usage: supabase-logs/, "--sql", "select 1", ...filter);
    refused(/--limit can be at most 1000/, "--limit", "1001");
    refused(/expected a time such as/, "--since", "yesterday");
    refused(/expected a time such as/, "--since", "2026-13-45");
    refused(/--since must be before --until/, "--since", "1h", "--until", "2h");
    refused(/at most 24 hours/, "--since", "25h");
});

// What Supabase holds of one function's request, its console output and its shutdown.
const opdsId = "55f4a63f-d9a3-46aa-b5b8-1af1487cedfb";
const opdsRows = [
    { timestamp: "2026-12-15T23:39:12.907000", event_message: "shutdown", function_id: opdsId, level: "log", status: "", event_type: "Shutdown", reason: "EarlyDrop",
        cpu_time_used: "915", memory_total: "11156883", memory_heap: "8123864", memory_external: "3033019" },
    { timestamp: "2026-12-15T22:52:16.214000", event_message: "GET | 200 | https://x.supabase.co/functions/v1/opds?key=user%40example.com%3AaBcD1234wxyz", function_id: opdsId, level: "", status: "200", event_type: "" },
    { timestamp: "2026-12-15T22:52:15.576000", event_message: "opds: page\nsize 500\n", function_id: "another-id", level: "warning", status: "", event_type: "Log" },
];

/** Answers as Supabase does: the functions' names for the query that groups by function, and
 * `rows` for any other. */
const supabase = (rows) => (url) => {
    const result = /group by function_id/.test(new URL(url).searchParams.get("sql")) ? [{ function_id: opdsId, pathname: "/functions/v1/opds" }, { function_id: "fs-id", pathname: "/functions/v1/fs/upload/a" }] : rows;
    return new Response(JSON.stringify({ result }), { headers: { "Bloom-Bot-Forwarded": "yes" } });
};

/** One of the subscription's rates, as Supabase gives it. */
const supabaseRate = (meter, quantity, rate = {}) => ({
    meter, variant: null, display_name: meter, unit: { name: "GB", base_units: 1e9 }, included: { quantity, scope: "organization" },
    overage_behaviour: "service_restriction", effective_to: null, ...rate,
});

/** Runs supabase-org against an organization with these `rates`, whose meters have used `used`,
 * by meter and variant: a quantity, or for the projects' own use, `{ total, projects }`. Returns the lines printed and the requests sent. */
async function runSupabaseOrg(rates, used, plan = { id: "pro", name: "Pro" }) {
    const day = 24 * 60 * 60 * 1000;
    const cycle = { start: new Date(Date.now() - 3 * day).toISOString(), end: new Date(Date.now() + 27 * day).toISOString() };
    let printed;
    const sent = await withToolServer((url) => {
        const { pathname, searchParams } = new URL(url);
        const [, meter, top] = /\/usage\/meters\/(\w+)(\/top-projects)?$/.exec(pathname) ?? [];
        const quantity = used[[meter, searchParams.get("variants")].filter(Boolean).join(" ")];
        const data = !meter ? { attributes: { plan, billing_cycle: cycle, rates } }
            : top ? quantity.projects.map((each) => ({ attributes: { quantity: each } }))
            : { attributes: { aggregation: "sum", summary: { quantity: quantity?.total ?? quantity } } };
        return new Response(JSON.stringify({ data }), { headers: { "Bloom-Bot-Forwarded": "yes" } });
    }, async () => {
        printed = await sourceCommands["supabase-org"]([]);
    });
    return { lines: printed.split("\n"), sent, cycle };
}

test("supabase-org prints the plan, the spend cap and each quota's use, the fullest first", async () => {
    const { lines, sent, cycle } = await runSupabaseOrg([
        supabaseRate("egress", 250e9, { variant: "cached", display_name: "Cached egress" }),
        supabaseRate("function_invocations", 2_000_000, { display_name: "Edge Function invocations", unit: { name: "invocations", base_units: 1 } }),
        supabaseRate("logs_ingested", 20e9, { overage_behaviour: "billed_in_future" }),
        supabaseRate("compute_hours", null, { included: null, overage_behaviour: "billed" }),
        supabaseRate("realtime_messages", 5, { effective_to: "2020-01-01T00:00:00Z" }),
    ], { "egress cached": 25e9, function_invocations: 1_900_000, logs_ingested: 0 });
    assert.deepEqual(lines, [
        "plan: Pro",
        "spend cap: on",
        `billing cycle: ${cycle.start.slice(0, 10)} to ${cycle.end.slice(0, 10)}, 10% elapsed`,
        "",
        "metric | used | quota | percent | past the quota",
        "Edge Function invocations | 1,900,000 | 2,000,000 invocations | 95.0% | projects are restricted",
        "Cached egress | 25 | 250 GB | 10.0% | projects are restricted",
        "logs_ingested | 0 | 20 GB | 0.0% | not billed yet",
    ]);
    assert.equal(sent[0].url, "http://tools.test/supabase-org/billing/subscription");
    // Only the quotas in force are asked about, each since the billing cycle began.
    assert.equal(sent.length, 4);
    for (const { url } of sent.slice(1)) assert.equal(new URL(url).searchParams.get("start_at"), cycle.start);
});

test("supabase-org says the spend cap is off when Supabase bills for the extra use, and that the free plan has none", async () => {
    const billed = [supabaseRate("egress", 1, { overage_behaviour: "billed" })];
    assert.equal((await runSupabaseOrg(billed, { egress: 0 })).lines[1], "spend cap: off");
    const free = { id: "free", name: "Free" };
    assert.equal((await runSupabaseOrg([supabaseRate("egress", 1)], { egress: 0 }, free)).lines[1], "spend cap: none on the free plan");
});

test("supabase-org compares a quota that each project has with the project that used the most", async () => {
    const perProject = [supabaseRate("log_drain_events", null, { included: { quantity: 8e9, scope: "project" } })];
    const { lines, sent } = await runSupabaseOrg(perProject, { log_drain_events: { total: 11e9, projects: [6e9, 5e9] } });
    assert.equal(lines.at(-1), "log_drain_events | 6 | 8 GB per project | 75.0% | projects are restricted");
    assert.equal(new URL(sent.at(-1).url).searchParams.get("page[size]"), "1");
    assert.match((await runSupabaseOrg(perProject, { log_drain_events: { total: 0, projects: [] } })).lines.at(-1), /\| 0\.0% \|/);
});

test("supabase-org gives no percent when usage is in GB-hours and the quota in GB, and puts that quota first", async () => {
    const egress = supabaseRate("egress", 10e9);
    const { lines } = await runSupabaseOrg([egress, supabaseRate("storage_size", 100e9)], { egress: 9e9, storage_size: 720e9 });
    assert.match(lines.at(-2), /^storage_size \| 720 \| 100 GB \| \? \(used and quota are in different units\)/);
    const hours = [supabaseRate("storage_size", 1000e9, { unit: { name: "GB-hours", base_units: 1e9 } })];
    assert.match((await runSupabaseOrg(hours, { storage_size: 720e9 })).lines.at(-1), /\| 72\.0% \|/);
});

test("supabase-org says that a quota of nothing is over once anything is used", async () => {
    const nothing = [supabaseRate("egress", null, { included: null })];
    const { lines } = await runSupabaseOrg(nothing, { egress: 1e9 });
    assert.equal(lines[1], "spend cap: on");
    assert.equal(lines.at(-1), "egress | 1 | 0 GB | over | projects are restricted");
    assert.match((await runSupabaseOrg(nothing, { egress: 0 })).lines.at(-1), /\| 0\.0% \|/);
});

test("supabase-org fails when a reply has no quotas or no quantity, and doesn't call it nothing used", async () => {
    await assert.rejects(runSupabaseOrg([], {}), /gives no quotas/);
    await assert.rejects(runSupabaseOrg([supabaseRate("egress", 1)], {}), /gives no quantity for egress/);
    const perProject = [supabaseRate("egress", null, { included: { quantity: 1, scope: "project" } })];
    await assert.rejects(runSupabaseOrg(perProject, { egress: { total: 1, projects: [undefined] } }), /gives no quantity for egress/);
});

test("supabase-org fails, naming the missing token, until the tool server holds it", async () => {
    const error = "SUPABASE_ORG_READ_TOKEN is not among the bot's service tokens yet";
    await withToolServer(() => new Response(JSON.stringify({ error }), { status: 400 }), async () => {
        await assert.rejects(sourceCommands["supabase-org"]([]), new RegExp(error));
    });
});

test("supabase-logs prints each row's time, function, level, status and message, and what a shutdown used", async () => {
    await withToolServer(supabase(opdsRows), async () => {
        assert.deepEqual((await sourceCommands["supabase-logs"](["--env", "staging"])).split("\n"), [
            "2026-12-15T23:39:12.907Z | opds | log | - | shutdown: reason EarlyDrop, cpu_time_used 915 ms, memory_used 11.2 MB (heap 8.1 MB, external 3.0 MB)",
            "2026-12-15T22:52:16.214Z | opds | - | 200 | GET | 200 | https://x.supabase.co/functions/v1/opds?key=user%40example.com%3AaBcD1234wxyz",
            "2026-12-15T22:52:15.576Z | another-id | warning | - | opds: page size 500",
        ]);
        assert.match(await sourceCommands["supabase-logs"](["--limit", "3"]), /^only the 3 newest rows between /);
    });
    await withToolServer(supabase([]), async () => {
        assert.match(await sourceCommands["supabase-logs"]([]), /^no log rows between /);
    });
});

test("supabase-logs asks the tool server for the rows that its options name", async () => {
    const sent = await withToolServer(supabase([]), async () => {
        await sourceCommands["supabase-logs"](["--env", "staging", "--function", "opds", "--errors", "--search", "can't 50%", "--limit", "7",
            "--since", "2026-12-15T22:00", "--until", "2026-12-15T23:00"]);
    });
    assert.equal(sent.length, 2);
    for (const { url, init } of sent) {
        assert.ok(url.startsWith("http://tools.test/supabase-staging/analytics/endpoints/logs?"), url);
        assert.equal(init.method, "GET");
    }
    // The function's name is looked for over a whole day, so that it is found after a quiet spell.
    assert.equal(new URL(sent[0].url).searchParams.get("iso_timestamp_start"), "2026-12-14T23:00:00.000Z");
    const query = new URL(sent[1].url).searchParams;
    assert.equal(query.get("iso_timestamp_start"), "2026-12-15T22:00:00.000Z");
    assert.equal(query.get("iso_timestamp_end"), "2026-12-15T23:00:00.000Z");
    const sql = query.get("sql");
    assert.ok(sql.includes(`log_attributes['function_id'] in ('${opdsId}')`), sql);
    assert.ok(sql.includes(">= 500"), sql);
    assert.ok(sql.includes("positionCaseInsensitiveUTF8(event_message, 'can''t 50%') > 0"), sql);
    assert.ok(sql.endsWith("limit 7"), sql);
});

test("supabase-logs filters nothing but the two function sources when no option asks for it", async () => {
    const sent = await withToolServer(supabase([]), async () => {
        await sourceCommands["supabase-logs"]([]);
    });
    assert.match(new URL(sent[1].url).searchParams.get("sql"), /from logs where source in \('function_edge_logs', 'function_logs'\)\norder by timestamp desc limit 100$/);
});

test("supabase-logs names the functions that had requests when the one asked for had none", async () => {
    await withToolServer(supabase([]), async () => {
        await assert.rejects(sourceCommands["supabase-logs"](["--function", "odps"]), /no request reached an Edge Function named odps .* had requests: fs, opds$/);
    });
});

test("supabase-logs refuses a search that Supabase can't run, before sending it", async () => {
    for (const text of ["a\\b", "''"]) {
        await withToolServer(supabase([]), async () => {
            await assert.rejects(sourceCommands["supabase-logs"](["--search", text]), /can't be searched for a backslash or for two apostrophes/);
        });
    }
});

test("supabase-logs sends a query of your own as it is, from a file too, and prints its rows as JSON", async (t) => {
    const file = tempDir(t);
    const sql = "select log_attributes['request.url'] as url\nfrom logs limit 1";
    fs.writeFileSync(file, sql);
    for (const argument of [sql, `@${file}`]) {
        const sent = await withToolServer(supabase([{ url: "https://x.co/opds?key=user%40example.com:aBcD1234wxyz" }]), async () => {
            assert.deepEqual(JSON.parse(await sourceCommands["supabase-logs"](["--sql", argument])), [{ url: "https://x.co/opds?key=user%40example.com:aBcD1234wxyz" }]);
        });
        assert.equal(sent.length, 1);
        assert.equal(new URL(sent[0].url).searchParams.get("sql"), sql);
    }
});

test("supabase-logs reports a query that Supabase answers with an error", async () => {
    const message = "no such column";
    for (const error of [message, { code: 400, errors: [], message, status: "INVALID_ARGUMENT" }]) {
        await withToolServer(() => new Response(JSON.stringify({ error }), { headers: { "Bloom-Bot-Forwarded": "yes" } }), async () => {
            await assert.rejects(sourceCommands["supabase-logs"](["--sql", "select x from logs"]), { message: `Supabase could not run the query: ${message}` });
        });
    }
});

for (const command of ["parse-public", "parse"]) {
    test(`${command} reads production directly with the public application id and no sign-in`, async () => {
        const sent = await withToolServer(() => new Response('{"results":[]}'), async () => {
            await sourceCommands[command](["/classes/books?limit=1"]);
        });
        assert.equal(sent.length, 1);
        assert.equal(sent[0].url, "https://server.bloomlibrary.org/parse/classes/books?limit=1");
        assert.equal(sent[0].init.headers["X-Parse-Application-Id"], "R6qNTeumQXjJCMutAJYAwPtip1qBulkFyLefkCE5");
        assert.equal(sent[0].init.headers.Authorization, undefined);
    });
}

/** Writes a small screenshot into a new folder that the test deletes when it ends, and returns its
 * path; `bigFile(size)` adds a file of that size in the same folder, by default too big for the tool server. */
function uploadFiles(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const shot = path.join(dir, "shot.png");
    fs.writeFileSync(shot, "png bytes");
    const bigFile = (size = 101_000_000) => {
        const trace = path.join(dir, "trace.zip");
        fs.writeFileSync(trace, "");
        fs.truncateSync(trace, size);
        return trace;
    };
    return { dir, shot, bigFile };
}

/** YouTrack's answer to an upload, as the tool server forwards it. */
const attached = (name, id) => new Response(JSON.stringify({ id, name }), { headers: { "Bloom-Bot-Forwarded": "yes" } });

test("youtrack-upload attaches the files that fit and names the one that is too big, without sending it", async (t) => {
    const { shot, bigFile } = uploadFiles(t);
    const trace = bigFile();
    const sent = await withToolServer(() => attached("shot.png", "1"), async () => {
        await assert.rejects(sourceCommands["youtrack-upload"](["BL-1", trace, shot]), (error) => {
            assert.match(error.message, /trace\.zip was not attached: the file is 101.0 MB, and the tool server takes no request over 100 MB/);
            assert.match(error.message, /attached shot\.png \(id 1\) to BL-1/);
            return true;
        });
    });
    assert.equal(sent.length, 1);
    assert.match(new TextDecoder().decode(sent[0].init.body), /filename="shot\.png"/);
});

test("youtrack-upload sends each file on its own, so one that the tool server refuses keeps no other off the card", async (t) => {
    const { dir, shot } = uploadFiles(t);
    const other = path.join(dir, "other.png");
    fs.writeFileSync(other, "more png bytes");
    const sent = await withToolServer((url, init) => new TextDecoder().decode(init.body).includes('filename="shot.png"')
        ? new Response("<html>413 Request Entity Too Large</html>", { status: 413 })
        : attached("other.png", "2"), async () => {
        await assert.rejects(sourceCommands["youtrack-upload"](["BL-1", shot, other]), (error) => {
            assert.match(error.message, /shot\.png was not attached: the tool server takes no request over 100 MB \(Cloudflare answered HTTP 413/);
            assert.match(error.message, /attached other\.png \(id 2\) to BL-1/);
            return true;
        });
    });
    assert.equal(sent.length, 2);
});

test("youtrack-upload prints each attached file when every one fits", async (t) => {
    const { shot } = uploadFiles(t);
    await withToolServer(() => attached("shot.png", "1"), async () => {
        assert.equal(await sourceCommands["youtrack-upload"](["BL-1", shot]), "attached shot.png (id 1) to BL-1");
    });
});

test("attach refuses a file that is too big for the tool server, without sending it", async (t) => {
    const trace = uploadFiles(t).bigFile();
    const sent = await withToolServer(() => attached("trace.zip", "1"), async () => {
        await assert.rejects(sourceCommands.attach(["BL-1", trace]), /the file is 101.0 MB, and the tool server takes no request over 100 MB/);
    });
    assert.equal(sent.length, 0);
});

test("attach sends a file over 100 MB when it calls the service directly, since no tool server stands in the way", async (t) => {
    const trace = uploadFiles(t).bigFile();
    const requests = [];
    // BLOOM_BOT_WORKER_URL, when the shell sets it, sends requests to the tool server instead.
    const workerUrl = process.env.BLOOM_BOT_WORKER_URL;
    delete process.env.BLOOM_BOT_WORKER_URL;
    configure({ direct: async (request) => { requests.push(request); return Response.json({ id: "1", name: "trace.zip" }); } });
    try {
        assert.equal(await sourceCommands.attach(["BL-1", trace]), "attached trace.zip (id 1) to BL-1");
    } finally {
        configure();
        if (workerUrl !== undefined) process.env.BLOOM_BOT_WORKER_URL = workerUrl;
    }
    assert.equal(requests.length, 1);
});

test("attach sends a file just under 100 MB whose request, framing and all, fits", async (t) => {
    const trace = uploadFiles(t).bigFile(100_000_000 - 1000);
    const sent = await withToolServer(() => attached("trace.zip", "1"), async () => {
        assert.equal(await sourceCommands.attach(["BL-1", trace]), "attached trace.zip (id 1) to BL-1");
    });
    assert.equal(sent.length, 1);
});

test("attach refuses a file under 100 MB whose multipart framing takes the request over, without sending it", async (t) => {
    const trace = uploadFiles(t).bigFile(100_000_000 - 10);
    const sent = await withToolServer(() => attached("trace.zip", "1"), async () => {
        await assert.rejects(sourceCommands.attach(["BL-1", trace]), /the request, with the file's multipart framing, is 100\.0 MB, and the tool server takes no request over 100 MB/);
    });
    assert.equal(sent.length, 0);
});

test("supabase reads production unless --env says otherwise, and refuses other arguments", () => {
    assert.deepEqual(supabaseTarget(["/functions"]), { service: "supabase", path: "/functions" });
    assert.deepEqual(supabaseTarget(["--env", "staging", "/health", "services=db"]), { service: "supabase-staging", path: "/health?services=db" });
    for (const args of [[], ["--env", "staging"], ["--env", "dev", "/functions"], ["--env", "toString", "/functions"]]) {
        assert.throws(() => supabaseTarget(args), /usage: supabase /, args.join(" "));
    }
});

test("supabase prints JSON, and asks for a function's source as text and prints it", async () => {
    const answer = (url) => new Response(url.endsWith("/body") ? "--x\r\nDeno.serve(handler);\r\n--x--" : '[{"slug":"opds"}]', { headers: { "Bloom-Bot-Forwarded": "yes" } });
    const sent = await withToolServer(answer, async () => {
        assert.deepEqual(JSON.parse(await sourceCommands.supabase(["/functions"])), [{ slug: "opds" }]);
        assert.match(await sourceCommands.supabase(["--env", "staging", "/functions/opds/body"]), /Deno\.serve\(handler\);/);
    });
    assert.deepEqual(sent.map(({ url, init }) => [url, init.method, init.headers.Accept]), [
        ["http://tools.test/supabase/functions", "GET", "application/json"],
        ["http://tools.test/supabase-staging/functions/opds/body", "GET", "multipart/form-data"],
    ]);
});

test("supabase-sql sends a query, typed or from a file, to the read-only endpoint with the time limit on", async (t) => {
    const file = tempDir(t);
    fs.writeFileSync(file, "select 1 as n");
    for (const argument of ["select 1 as n", `@${file}`]) {
        const sent = await withToolServer(() => new Response('[{"n":1}]', { status: 201, headers: { "Bloom-Bot-Forwarded": "yes" } }), async () => {
            assert.deepEqual(JSON.parse(await sourceCommands["supabase-sql"](["--env", "staging", argument])), [{ n: 1 }]);
        });
        assert.equal(sent.length, 1);
        assert.equal(sent[0].url, "http://tools.test/supabase-staging/database/query/read-only");
        assert.equal(sent[0].init.method, "POST");
        assert.deepEqual(JSON.parse(sent[0].init.body), { query: "select 1 as n", disable_statement_timeout: false });
    }
    for (const args of [[], ["--env", "dev", "select 1"], ["select", "1"]]) {
        await assert.rejects(sourceCommands["supabase-sql"](args), /usage: supabase-sql/, args.join(" "));
    }
});
