// Run with: node --test orca-bloom-dashboard-plugin/server/orca-call.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { withoutOrcaSession, orcaFailure } from "./orca-call.mjs";

const CRASHPAD = "[1203/165200.123:ERROR:registration_protocol_win.cc:108] CreateFile: The system cannot find the file specified. (0x2)";
const CREATE = ["automations", "create", "--name", "x", "--bot", "Greenhouse Worker"];

test("withoutOrcaSession removes an Orca session's variables, however their names are cased", () => {
  const env = {
    Path: "C:\\bin", USERPROFILE: "C:\\Users\\dev", ORCHESTRA: "kept",
    ORCA_AGENT_SESSION_ID: "1", ORCA_AGENT_SESSION_SPAWN_TOKEN: "2", ORCA_BOT_TOOLS_TOKEN: "3", ORCA_STRUCTURED_SESSION: "1",
    ORCA_TERMINAL_HANDLE: "t", ORCA_PAIRING_CODE: "p", ORCA_ENVIRONMENT: "", Orca_Worktree_Id: "w", orca_pane_key: "k",
  };
  assert.deepEqual(withoutOrcaSession(env), { Path: "C:\\bin", USERPROFILE: "C:\\Users\\dev", ORCHESTRA: "kept" });
});

test("withoutOrcaSession keeps the variables that say where the Orca and its CLI are", () => {
  const env = { ORCA_USER_DATA_PATH: "C:\\data", orca_cli_command: "C:\\orca.exe", ORCA_AGENT_SESSION_ID: "1" };
  assert.deepEqual(withoutOrcaSession(env), { ORCA_USER_DATA_PATH: "C:\\data", orca_cli_command: "C:\\orca.exe" });
});

test("withoutOrcaSession leaves the environment that it was given as it was", () => {
  const env = { ORCA_AGENT_SESSION_ID: "1", A: "b" };
  withoutOrcaSession(env);
  assert.deepEqual(env, { ORCA_AGENT_SESSION_ID: "1", A: "b" });
});

test("orcaFailure gives Orca's own error from stdout, not the crash reporter's warning on stderr", () => {
  const failure = {
    code: 1, killed: false, stderr: CRASHPAD + "\r\n", message: "Command failed: orca.exe automations create\n" + CRASHPAD,
    stdout: JSON.stringify({ ok: false, error: { code: "invalid_argument", message: "Looking around can only read. Suggest this as a next step instead." } }, null, 2),
  };
  assert.equal(orcaFailure(CREATE, failure), "orca automations create: invalid_argument: Looking around can only read. Suggest this as a next step instead.");
});

test("orcaFailure reads Orca's error when the call exited with 0 and when text comes before the JSON", () => {
  assert.equal(orcaFailure(["agent", "list"], { stdout: 'warming up\n{"ok":false,"error":{"code":"runtime_unavailable","message":"Orca is not running"}}' }),
    "orca agent list: runtime_unavailable: Orca is not running");
});

test("orcaFailure says that the time limit killed a call that gave no answer", () => {
  assert.equal(orcaFailure(["agent", "list"], { killed: true, signal: "SIGTERM", code: null, stdout: "", stderr: CRASHPAD + "\n" }),
    "orca agent list: killed by the time limit (SIGTERM)");
});

test("orcaFailure gives the exit code and stderr without the crash reporter's warning", () => {
  assert.equal(orcaFailure(["bot", "chats", "--bot", "Greenhouse Worker"], { code: 3, killed: false, stdout: "", stderr: `${CRASHPAD}\r\nError: no such bot\r\n   at somewhere\r\n` }),
    "orca bot chats: exit code 3; stderr: Error: no such bot | at somewhere");
  assert.equal(orcaFailure(["agent", "list"], { code: 3, stdout: "not json {", stderr: CRASHPAD }), "orca agent list: exit code 3");
});

test("orcaFailure says when the CLI could not be run, and falls back to the error's message", () => {
  assert.equal(orcaFailure(["agent", "list"], { code: "ENOENT", message: "spawn orca ENOENT" }), "orca agent list: could not run (ENOENT)");
  assert.equal(orcaFailure(["agent", "list"], new SyntaxError("Unexpected end of JSON input")), "orca agent list: Unexpected end of JSON input");
});

test("orcaFailure is one line of a readable length", () => {
  const line = orcaFailure(["agent", "list"], { code: 1, stdout: "", stderr: "x\n".repeat(2000) });
  assert.ok(!line.includes("\n") && line.length <= 400, line);
});
