/**
 * Owns the operator-presence timer and its asynchronous start/send/stop lifecycle.
 * A generation token prevents a lazy module load from starting presence after the
 * operator workspace has already been left. Stop waits for an in-flight write
 * before clearing the remote presence, so a late write cannot undo the cleanup.
 */
export function createOperatorPresenceController({
  isActive,
  getUid,
  ensureReady,
  getClient,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
  onUnavailable = () => {},
  onError = () => {},
  intervalMs = 10_000
} = {}) {
  if (typeof isActive !== "function" ||
      typeof getUid !== "function" ||
      typeof ensureReady !== "function" ||
      typeof getClient !== "function") {
    throw new TypeError("Operator presence controller requires its workspace and client dependencies");
  }

  let generation = 0;
  let timer = null;
  let inFlight = null;
  let inFlightGeneration = null;
  let unavailable = false;

  const clearTimer = () => {
    if (timer === null) return;
    clearIntervalFn(timer);
    timer = null;
  };

  const isCurrent = (expectedGeneration, uid) =>
    expectedGeneration === generation &&
    isActive() &&
    getUid() === uid;

  async function send(expectedGeneration = generation) {
    if (expectedGeneration !== generation || !isActive() || unavailable) return false;

    if (inFlight) {
      const pending = inFlight;
      const pendingGeneration = inFlightGeneration;
      await pending;
      if (expectedGeneration === generation &&
          pendingGeneration !== expectedGeneration &&
          isActive() &&
          !unavailable) {
        return send(expectedGeneration);
      }
      return false;
    }

    const uid = getUid();
    if (!uid) return false;

    const task = (async () => {
      try {
        await ensureReady();
        if (!isCurrent(expectedGeneration, uid) || unavailable) return false;
        const api = getClient();
        if (!api) return false;
        await api.setOperatorPresence("operator");
        return true;
      } catch (error) {
        if (!isCurrent(expectedGeneration, uid)) return false;
        if (error?.status === 404 || error?.status === 501) {
          unavailable = true;
          clearTimer();
          onUnavailable(error);
        } else {
          onError(error, "send");
        }
        return false;
      }
    })();

    inFlight = task;
    inFlightGeneration = expectedGeneration;
    try {
      return await task;
    } finally {
      if (inFlight === task) {
        inFlight = null;
        inFlightGeneration = null;
      }
    }
  }

  async function start() {
    const expectedGeneration = ++generation;
    clearTimer();
    unavailable = false;
    const uid = getUid();
    if (!uid || !isActive()) return false;

    try {
      await ensureReady();
      if (!isCurrent(expectedGeneration, uid)) return false;
      void send(expectedGeneration);
      timer = setIntervalFn(() => void send(expectedGeneration), intervalMs);
      return true;
    } catch (error) {
      if (isCurrent(expectedGeneration, uid)) onError(error, "start");
      return false;
    }
  }

  async function stop() {
    const expectedGeneration = ++generation;
    clearTimer();
    const uid = getUid();
    if (!uid || !isActive()) return false;

    const pending = inFlight;
    if (pending) await pending;
    if (!isCurrent(expectedGeneration, uid)) return false;

    try {
      await ensureReady();
      if (!isCurrent(expectedGeneration, uid)) return false;
      const api = getClient();
      if (!api) return false;
      await api.clearOperatorPresence("operator");
      return true;
    } catch (error) {
      if (isCurrent(expectedGeneration, uid)) onError(error, "stop");
      return false;
    }
  }

  return Object.freeze({
    send: () => send(generation),
    start,
    stop,
    get isUnavailable() { return unavailable; },
    get hasTimer() { return timer !== null; }
  });
}
