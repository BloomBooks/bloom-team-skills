import { test } from "node:test";
import assert from "node:assert/strict";
import { takeCard } from "./work-on-youtrack.mjs";

const ORDINALS = { "Ready For Work": 2, "In Progress": 3, "Ready For Code Review": 4 };
const IN_PROGRESS_ORDINAL = ORDINALS["In Progress"];

// A YouTrack that holds one card and, like BL's "auto-update-assignee" workflow, assigns a card that
// moves from Ready For Work to In Progress to the user who moved it: the Bot.
function fakeYouTrack(card) {
  const calls = [];
  const api = async (path, body) => {
    calls.push(body ? (body.query ?? "State") : "read");
    if (!body) return { customFields: [
      { name: "State", value: { name: card.state, ordinal: ORDINALS[card.state] } },
      { name: "Assignee", value: card.assignee && { login: card.assignee } },
    ] };
    if (body.query) { card.assignee = body.query.replace(/^Assignee /, ""); return {}; }
    const from = card.state;
    card.state = body.customFields[0].value.name;
    if (from === "Ready For Work" && card.state === "In Progress") card.assignee = "Bot";
    return {};
  };
  return { api, calls };
}
const info = card => ({ stateOrdinal: ORDINALS[card.state], assignee: card.assignee && { login: card.assignee } });

test("a card that moves from Ready For Work to In Progress ends up assigned to the developer, not to the Bot", async () => {
  for (const assignee of [null, "dev"]) {
    const card = { state: "Ready For Work", assignee };
    const { api } = fakeYouTrack(card);
    const out = await takeCard("BL-1", info(card), "dev", IN_PROGRESS_ORDINAL, api);
    assert.deepEqual(card, { state: "In Progress", assignee: "dev" }, `starting with assignee ${assignee}`);
    assert.deepEqual(out, { assigned: !assignee, movedTo: "In Progress" });
  }
});

test("a card already past Ready For Work keeps its State and is assigned only when it has no assignee", async () => {
  const unassigned = { state: "Ready For Code Review", assignee: null };
  assert.deepEqual(await takeCard("BL-1", info(unassigned), "dev", IN_PROGRESS_ORDINAL, fakeYouTrack(unassigned).api), { assigned: true, movedTo: null });
  assert.deepEqual(unassigned, { state: "Ready For Code Review", assignee: "dev" });

  const mine = { state: "In Progress", assignee: "dev" };
  const { api, calls } = fakeYouTrack(mine);
  assert.deepEqual(await takeCard("BL-1", info(mine), "dev", IN_PROGRESS_ORDINAL, api), { assigned: false, movedTo: null });
  assert.deepEqual(calls, ["read", "read"], "nothing is written to a card that is already the developer's and In Progress");
});
