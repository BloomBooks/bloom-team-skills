#!/usr/bin/env node
// Every Claude Code hook of the dashboard service runs this (install.mjs writes them):
//
//   node hook.mjs <the service's /hook address> <service.key>
//
// It passes the hook's payload on to the service, with the session's process id, which the service
// checks to notice a session that died without saying so. It prints nothing and always exits 0,
// because Claude Code shows a "hook failed" notice for any other result, and the service runs only
// while Orca does. It loads node:http and nothing else, since it starts once for each event,
// PostToolUse included, and a module more is time on every tool call.
import http from "node:http";

const [url, key] = process.argv.slice(2);
// However the request goes, the process ends within two seconds.
setTimeout(() => process.exit(0), 2000).unref();
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { text += chunk; });
process.stdin.on("error", () => {});
process.stdin.on("end", () => {
  let body;
  try { body = JSON.stringify({ payload: JSON.parse(text), pid: Number(process.env.CLAUDE_PID) || null }); } catch { return; }
  try {
    const req = http.request(url, { method: "POST", headers: { "content-type": "application/json", "x-bloom-key": key || "" }, timeout: 1000 }, res => res.resume());
    req.on("error", () => {});
    req.on("timeout", () => req.destroy());
    req.end(body);
  } catch {}
});
