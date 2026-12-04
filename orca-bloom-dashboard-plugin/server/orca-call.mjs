// How the dashboard service calls the Orca CLI as itself: the environment that it and its Orca
// calls run with, and what it logs when a call fails.

// The ORCA_ variables that say where the Orca and its CLI are. Every other one belongs to the Orca
// session that set it.
const KEPT = new Set(["ORCA_USER_DATA_PATH", "ORCA_CLI_COMMAND"]);
/** Whether the variable `name` is one of an Orca session's: its ids, tokens and pairing. */
export const isOrcaSessionVariable = name => /^ORCA_/i.test(name) && !KEPT.has(name.toUpperCase());

/**
 * `env` without the variables of an Orca session. Orca works out who calls its CLI from the ORCA_
 * variables of the calling process, and a process started inside a session inherits them. The
 * service outlives every session and acts for the developer, so it must carry none: with the
 * variables of a bot's read-only run, Orca refuses each call of the service that changes anything.
 */
export function withoutOrcaSession(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !isOrcaSessionVariable(name)));
}

// orca.exe prints this warning of Chromium's crash reporter on stderr in every run, also when the call succeeds.
const CRASHPAD_WARNING = /registration_protocol_win\.cc/;
const MOST = 400;

/**
 * One line that says why the Orca call `args` failed. `failure` is what execFile rejects with
 * ({ stdout, stderr, code, killed, signal, message }), or { stdout } alone when the call exited
 * with 0 and its JSON says ok: false. Orca's own error is in the JSON on stdout, and when there is
 * one the line gives its code and message. Otherwise the line gives how the process ended and its
 * stderr.
 */
export function orcaFailure(args, failure) {
  const call = "orca " + args.filter(a => !a.startsWith("-")).slice(0, 2).join(" ");
  const oneLine = text => text.replace(/\s+/g, " ").trim().slice(0, MOST);
  const stdout = String(failure?.stdout ?? "");
  try {
    const error = JSON.parse(stdout.slice(stdout.indexOf("{"))).error;
    if (error?.code || error?.message) return oneLine(`${call}: ${[error.code, error.message].filter(Boolean).join(": ")}`);
  } catch {}
  const ended = failure?.killed ? `killed by the time limit${failure.signal ? ` (${failure.signal})` : ""}`
    : typeof failure?.code === "number" ? `exit code ${failure.code}`
    : failure?.code ? `could not run (${failure.code})`
    : failure?.signal ? `ended by ${failure.signal}`
    : "";
  const stderr = String(failure?.stderr ?? "").split(/\r?\n/).filter(line => line.trim() && !CRASHPAD_WARNING.test(line)).join(" | ");
  const said = stderr ? "stderr: " + stderr : !ended ? String(failure?.message ?? failure ?? "no reason given").split("\n")[0] : "";
  return oneLine(`${call}: ${[ended, said].filter(Boolean).join("; ")}`);
}
