import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  startDropboxAuthorization,
  completeDropboxAuthorization,
  uploadReportToDropbox,
  dropboxUploadInternals
} from "./dropbox-report-upload.mjs";

function makeWindow(url = "https://agustinchoabcd-dev.github.io/dante-remises/") {
  const values = new Map();
  return {
    crypto: webcrypto,
    btoa: globalThis.btoa,
    Capacitor: { getPlatform: () => "web" },
    location: { href: url, origin: new URL(url).origin, pathname: new URL(url).pathname, assign(value) { this.assigned = value; } },
    history: { replaceState(_state, _title, value) { this.replaced = value; } },
    sessionStorage: {
      setItem(key, value) { values.set(key, value); },
      getItem(key) { return values.get(key) || null; },
      removeItem(key) { values.delete(key); }
    },
    fetch: null
  };
}

function secureStore(initial = null) {
  let value = initial;
  return {
    async get() { return { value }; },
    async set(_key, next) { value = next; },
    async remove() { value = null; },
    value: () => value
  };
}

test("Dropbox authorization requests offline PKCE and only the write scope", async () => {
  const win = makeWindow();
  const started = await startDropboxAuthorization({ report: '{"ok":true}', windowRef: win });
  const url = new URL(started.authorizeUrl);
  assert.equal(started.redirectUri, "https://agustinchoabcd-dev.github.io/dante-remises/");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("token_access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "files.content.write");
  assert.equal(url.searchParams.get("redirect_uri"), started.redirectUri);
  assert.match(url.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  assert.equal(win.location.assigned, started.authorizeUrl);
});

test("Dropbox Android redirect is the exact registered HTTPS callback", () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  assert.equal(dropboxUploadInternals.redirectUriFor(win), "https://dante-test.dante-remises-staging.pages.dev/dropbox-oauth-callback.html");
});

test("first Dropbox authorization stores refresh token securely and uploads the report", async () => {
  const win = makeWindow();
  await startDropboxAuthorization({ report: '{"sections":{"firebase":{"status":"good"}}}', windowRef: win });
  const pending = JSON.parse(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  win.location.href = "https://agustinchoabcd-dev.github.io/dante-remises/?code=oauth-code&state=" + encodeURIComponent(pending.state);
  const calls = [];
  const storage = secureStore();
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/oauth2/token")) return { ok: true, status: 200, json: async () => ({ access_token: "temporary-test-token", refresh_token: "long-lived-refresh-token" }) };
    return { ok: true, status: 200, json: async () => ({ path_display: "/Dante Remises/Documentacion/report.json", size: 52 }) };
  };
  const result = await completeDropboxAuthorization({ windowRef: win, fetchImpl, secureStorage: storage });
  assert.equal(result.success, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].options.body, /code_verifier=/);
  assert.equal(storage.value(), "long-lived-refresh-token");
  assert.equal(calls[1].options.headers["Dropbox-API-Path-Root"], JSON.stringify({ ".tag": "namespace_id", namespace_id: "13524927745" }));
  assert.equal(calls[1].options.body, '{"sections":{"firebase":{"status":"good"}}}');
  assert.equal(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY), null);
});

test("Dropbox callback rejects mismatched OAuth state without uploading", async () => {
  const win = makeWindow();
  await startDropboxAuthorization({ report: '{"safe":true}', windowRef: win });
  win.location.href = "https://agustinchoabcd-dev.github.io/dante-remises/?code=oauth-code&state=wrong";
  let called = false;
  await assert.rejects(() => completeDropboxAuthorization({ windowRef: win, fetchImpl: async () => { called = true; } }), /no coincide/);
  assert.equal(called, false);
});

test("Android first authorization opens system browser once", async () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  let opened = "";
  const started = await startDropboxAuthorization({ report: '{"android":true}', windowRef: win, openExternalBrowser: async url => { opened = url; } });
  assert.equal(opened, started.authorizeUrl);
  assert.equal(win.location.assigned, undefined);
  assert.equal(started.redirectUri, "https://dante-test.dante-remises-staging.pages.dev/dropbox-oauth-callback.html");
  assert.equal(new URL(opened).searchParams.get("token_access_type"), "offline");
});

test("Android deep-link callback stores refresh token and completes upload", async () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  await startDropboxAuthorization({ report: '{"android":true}', windowRef: win, openExternalBrowser: async () => {} });
  const pending = JSON.parse(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  const callbackUrl = "com.danteremises.test://oauth2redirect?code=android-code&state=" + encodeURIComponent(pending.state);
  const storage = secureStore();
  const fetchImpl = async url => url.includes("/oauth2/token")
    ? { ok: true, status: 200, json: async () => ({ access_token: "short-lived", refresh_token: "persistent" }) }
    : { ok: true, status: 200, json: async () => ({ path_display: "/Dante Remises/Documentacion/report.json", size: 15 }) };
  const result = await completeDropboxAuthorization({ windowRef: win, callbackUrl, fetchImpl, secureStorage: storage });
  assert.equal(result.success, true);
  assert.equal(storage.value(), "persistent");
  assert.equal(win.location.href, "https://localhost/");
});

test("subsequent Dropbox uploads refresh silently and do not open a browser", async () => {
  const win = makeWindow();
  const storage = secureStore("stored-refresh-token");
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/oauth2/token")) {
      assert.match(options.body, /grant_type=refresh_token/);
      assert.match(options.body, /refresh_token=stored-refresh-token/);
      return { ok: true, status: 200, json: async () => ({ access_token: "new-short-lived-token" }) };
    }
    return { ok: true, status: 200, json: async () => ({ path_display: "/Dante Remises/Documentacion/automatic.json", size: 20 }) };
  };
  let browserOpened = false;
  const result = await uploadReportToDropbox({
    report: '{"automatic":true}',
    windowRef: win,
    fetchImpl,
    secureStorage: storage,
    openExternalBrowser: async () => { browserOpened = true; }
  });
  assert.equal(result.success, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers.Authorization, "Bearer new-short-lived-token");
  assert.equal(browserOpened, false);
});

test("revoked Dropbox refresh token is removed and triggers one-time reauthorization", async () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  const storage = secureStore("revoked-token");
  let browserOpened = false;
  const result = await uploadReportToDropbox({
    report: '{"retry":true}',
    windowRef: win,
    secureStorage: storage,
    openExternalBrowser: async () => { browserOpened = true; },
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) })
  });
  assert.equal(result.reauthorizationRequired, true);
  assert.equal(storage.value(), null);
  assert.equal(browserOpened, true);
});
