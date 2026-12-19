import { test } from "node:test";
import assert from "node:assert/strict";
import { boardCounts, unreadableReason, withBoards } from "./gather.mjs";

test("unreadableReason names GitHub's rate limit, and otherwise gives the error's first line", () => {
  const limited = new Error("gh api failed: gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)");
  assert.match(unreadableReason(limited), /^GitHub is limiting how fast this machine may search/);
  // gh's own message arrives on stderr when the call was made with execFileSync.
  assert.match(unreadableReason({ stderr: "gh: API rate limit exceeded for user ID 1.\nmore", message: "Command failed" }), /^GitHub is limiting/);
  assert.equal(unreadableReason(new Error("YouTrack /issues: 502 Bad Gateway\nstack")), "YouTrack /issues: 502 Bad Gateway");
});

test("withBoards: each review request takes its card's board, and none when it names no card or its card has none", () => {
  const issue = (id, board) => ({ idReadable: id, customFields: [{ name: "Kanban Board", value: board && { name: board } }] });
  assert.deepEqual(withBoards([{ id: "BL-1" }, { id: "BL-2" }, { id: "BloomDesktop#3" }], [issue("BL-1", "Bloom 6.7"), issue("BL-2", null)]).map(l => l.board),
    ["Bloom 6.7", null, null]);
});

test("boardCounts leaves out resolved cards and cards that wait on a tester or a build, and still lists their board", () => {
  const card = (board, state, resolved = null) => ({ board, state, resolved });
  assert.deepEqual(boardCounts([
    card("Bloom 6.10", "Ready For Work"),
    card("Bloom 6.6", "In Progress"),
    card("Bloom 6.6", "Ready For UI Review"),
    card("Bloom 6.6", "Ready For Testing"),
    card("Bloom 6.6", "Waiting for build"),
    card("Bloom 6.6", "Waiting for publish", "2026-12-15T00:00:00.000Z"),
    card("Bloom 6.6", "Closed", "2026-12-15T00:00:00.000Z"),
    card("Bloom 6.5", "Ready For Testing"),
    card(null, "In Progress"),
  ]), [{ name: "Bloom 6.5", cards: 0 }, { name: "Bloom 6.6", cards: 2 }, { name: "Bloom 6.10", cards: 1 }]);
});
