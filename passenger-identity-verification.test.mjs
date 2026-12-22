import test from "node:test";
import assert from "node:assert/strict";
import { shouldShowIdentityReminder } from "./passenger-identity-verification.mjs";

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    values
  };
}

test("identity reminder appears only for accounts without an approved or pending verification", () => {
  const local = storage(), session = storage();
  const stores = { local, session };
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", stores), true);
  assert.equal(shouldShowIdentityReminder("rejected", "passenger-1", stores), true);
  assert.equal(shouldShowIdentityReminder("pending", "passenger-1", stores), false);
  assert.equal(shouldShowIdentityReminder("verified", "passenger-1", stores), false);
});

test("remind me later hides the prompt for the current session only", () => {
  const local = storage(), session = storage();
  const stores = { local, session };
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", stores), true);
  session.setItem("dante-identity-reminder:passenger-1:later", "1");
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", stores), false);
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-2", stores), true);
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", { local, session: storage() }), true);
});

test("do not show again is persisted per passenger account", () => {
  const local = storage(), session = storage();
  local.setItem("dante-identity-reminder:passenger-1:never", "1");
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", { local, session }), false);
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-2", { local, session }), true);
});

test("identity reminder remains usable when browser storage is unavailable", () => {
  const throwingStorage = {
    getItem() { throw new Error("storage blocked"); },
    setItem() { throw new Error("storage blocked"); }
  };
  assert.equal(shouldShowIdentityReminder("unverified", "passenger-1", { local: throwingStorage, session: throwingStorage }), true);
});
