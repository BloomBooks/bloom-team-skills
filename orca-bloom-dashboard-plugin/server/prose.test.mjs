import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStanding } from "./prose.mjs";

test("parseStanding: takes the sentence from the answer's JSON, even inside a code fence", () => {
  assert.equal(parseStanding('```json\n{"standing": " Waiting on John Hatton to test it. "}\n```'), "Waiting on John Hatton to test it.");
});

test("parseStanding: an answer with no sentence is a failure", () => {
  assert.throws(() => parseStanding("I can't tell."), /no JSON object/);
  assert.throws(() => parseStanding('{"standing": ""}'), /no standing/);
  assert.throws(() => parseStanding('{"next": "x"}'), /no standing/);
});
