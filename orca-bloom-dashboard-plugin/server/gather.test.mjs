import { test } from "node:test";
import assert from "node:assert/strict";
import { unreadableReason } from "./gather.mjs";

test("unreadableReason names GitHub's rate limit, and otherwise gives the error's first line", () => {
  const limited = new Error("gh api failed: gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)");
  assert.match(unreadableReason(limited), /^GitHub is limiting how fast this machine may search/);
  // gh's own message arrives on stderr when the call was made with execFileSync.
  assert.match(unreadableReason({ stderr: "gh: API rate limit exceeded for user ID 1.\nmore", message: "Command failed" }), /^GitHub is limiting/);
  assert.equal(unreadableReason(new Error("YouTrack /issues: 502 Bad Gateway\nstack")), "YouTrack /issues: 502 Bad Gateway");
});
