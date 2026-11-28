import test from "node:test";
import assert from "node:assert/strict";
import { createOperatorPresenceController } from "./operator-presence-runtime.mjs";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fakeTimers() {
  const created = [];
  return {
    created,
    setInterval(callback, delay) {
      const timer = { callback, delay, active: true };
      created.push(timer);
      return timer;
    },
    clearInterval(timer) {
      timer.active = false;
    }
  };
}

test("stop invalidates a pending lazy start before it can create an interval", async () => {
  const loading = deferred();
  const timers = fakeTimers();
  const calls = [];
  const controller = createOperatorPresenceController({
    isActive: () => true,
    getUid: () => "operator-1",
    ensureReady: () => loading.promise,
    getClient: () => ({
      setOperatorPresence: async () => calls.push("set"),
      clearOperatorPresence: async () => calls.push("clear")
    }),
    setIntervalFn: timers.setInterval,
    clearIntervalFn: timers.clearInterval
  });

  const starting = controller.start();
  const stopping = controller.stop();
  loading.resolve();

  assert.equal(await starting, false);
  assert.equal(await stopping, true);
  assert.equal(controller.hasTimer, false);
  assert.equal(timers.created.length, 0);
  assert.deepEqual(calls, ["clear"]);
});

test("stop waits for an in-flight presence write before clearing remote presence", async () => {
  const write = deferred();
  const writeStarted = deferred();
  const timers = fakeTimers();
  const calls = [];
  const controller = createOperatorPresenceController({
    isActive: () => true,
    getUid: () => "operator-1",
    ensureReady: async () => {},
    getClient: () => ({
      setOperatorPresence: async () => {
        calls.push("set:start");
        writeStarted.resolve();
        await write.promise;
        calls.push("set:done");
      },
      clearOperatorPresence: async () => calls.push("clear")
    }),
    setIntervalFn: timers.setInterval,
    clearIntervalFn: timers.clearInterval
  });

  assert.equal(await controller.start(), true);
  await writeStarted.promise;
  const stopping = controller.stop();
  await Promise.resolve();
  assert.deepEqual(calls, ["set:start"]);

  write.resolve();
  assert.equal(await stopping, true);
  assert.deepEqual(calls, ["set:start", "set:done", "clear"]);
  assert.equal(controller.hasTimer, false);
});

test("a timer callback that fires after stop is ignored by its stale generation", async () => {
  const timers = fakeTimers();
  const calls = [];
  const controller = createOperatorPresenceController({
    isActive: () => true,
    getUid: () => "operator-1",
    ensureReady: async () => {},
    getClient: () => ({
      setOperatorPresence: async () => calls.push("set"),
      clearOperatorPresence: async () => calls.push("clear")
    }),
    setIntervalFn: timers.setInterval,
    clearIntervalFn: timers.clearInterval
  });

  await controller.start();
  const staleTimer = timers.created[0];
  await controller.stop();
  staleTimer.callback();
  await Promise.resolve();

  assert.equal(staleTimer.active, false);
  assert.deepEqual(calls, ["clear"]);
});
