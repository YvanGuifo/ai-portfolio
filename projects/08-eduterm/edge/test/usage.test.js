import assert from "node:assert/strict";
import test from "node:test";
import { quotaDay, quotaUse } from "../public/js/usage.js";

test("le quota suit le jour UTC, pas celui de Paris", () => {
  assert.equal(quotaDay(Date.parse("2027-01-10T00:30:00+01:00")), "2027-01-09");
  assert.equal(quotaDay(Date.parse("2027-01-10T01:00:00+01:00")), "2027-01-10");
});

test("le compteur le plus plein est celui qui compte", () => {
  const { parts, worst } = quotaUse({ written: 5000, requests: 40_000, seconds: 7200 });
  assert.deepEqual(parts.map((p) => Math.round(p.share * 1000)), [50, 400, 71]);
  assert.equal(worst.key, "requests");
  assert.equal(quotaUse({}).worst.share, 0);
});
