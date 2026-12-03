import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { startDropboxAuthorization, completeDropboxAuthorization, dropboxUploadInternals } from "./dropbox-report-upload.mjs";

function makeWindow(url = "https://agustinchoabcd-dev.github.io/dante-remises/") {
  const values = new Map();
  const win = {
    crypto: webcrypto,
    btoa: globalThis.btoa,
    Capacitor: { getPlatform: () => "web" },
    location: { href: url, origin: new URL(url).origin, pathname: new URL(url).pathname, assign(value) { this.assigned = value; } },
    history: { replaceState(_state, _title, value) { win.location.href = new URL(value, win.location.origin).href; } },
    sessionStorage: { setItem(key, value) { values.set(key, value); }, getItem(key) { return values.get(key) || null; }, removeItem(key) { values.delete(key); } },
    fetch: null
  };
  return win;
}

test("Dropbox authorization uses PKCE, exact web redirect and only the write scope", async () => {
  const win = makeWindow();
  const started = await startDropboxAuthorization({ report: '{"ok":true}', windowRef: win });
  const url = new URL(started.authorizeUrl);
  assert.equal(started.redirectUri, "https://agustinchoabcd-dev.github.io/dante-remises/");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "files.content.write");
  assert.equal(url.searchParams.get("redirect_uri"), started.redirectUri);
  assert.match(url.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  assert.equal(win.location.assigned, started.authorizeUrl);
});

test("Dropbox Android redirect resolves to the registered HTTPS callback page", () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  assert.equal(dropboxUploadInternals.redirectUriFor(win), "https://dante-test.dante-remises-staging.pages.dev/dropbox-oauth-callback.html");
});

test("Dropbox callback exchanges the code with PKCE and uploads the full report to the team folder", async () => {
  const win = makeWindow();
  await startDropboxAuthorization({ report: '{"sections":{"firebase":{"status":"good"}}}', windowRef: win });
  const pending = JSON.parse(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  win.location.href = "https://agustinchoabcd-dev.github.io/dante-remises/?code=oauth-code&state=" + encodeURIComponent(pending.state);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/oauth2/token")) return { ok: true, status: 200, json: async () => ({ access_token: "temporary-test-token" }) };
    return { ok: true, status: 200, json: async () => ({ name: "report.json", path_display: "/Dante Remises/Documentacion/report.json", size: 52 }) };
  };
  const result = await completeDropboxAuthorization({ windowRef: win, fetchImpl });
  assert.equal(result.handled, true);
  assert.equal(result.success, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].options.body, /code_verifier=/);
  assert.equal(calls[1].options.headers["Dropbox-API-Path-Root"], JSON.stringify({ ".tag": "namespace_id", namespace_id: "13524927745" }));
  assert.equal(calls[1].options.body, '{"sections":{"firebase":{"status":"good"}}}');
  assert.equal(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY), null);
  assert.equal(new URL(win.location.href).search, "");
});

test("Dropbox callback rejects a mismatched OAuth state without uploading", async () => {
  const win = makeWindow();
  await startDropboxAuthorization({ report: '{"safe":true}', windowRef: win });
  win.location.href = "https://agustinchoabcd-dev.github.io/dante-remises/?code=oauth-code&state=wrong";
  let called = false;
  await assert.rejects(() => completeDropboxAuthorization({ windowRef: win, fetchImpl: async () => { called = true; } }), /no coincide/);
  assert.equal(called, false);
});

test("Android authorization opens the system browser instead of navigating the embedded WebView", async () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  let opened = "";
  const started = await startDropboxAuthorization({ report: '{"android":true}', windowRef: win, openExternalBrowser: async url => { opened = url; } });
  assert.equal(opened, started.authorizeUrl);
  assert.equal(win.location.assigned, undefined);
  assert.equal(started.redirectUri, "https://dante-test.dante-remises-staging.pages.dev/dropbox-oauth-callback.html");
});

test("Android deep-link callback exchanges the code without rewriting the WebView URL", async () => {
  const win = makeWindow("https://localhost/");
  win.Capacitor.getPlatform = () => "android";
  await startDropboxAuthorization({ report: '{"android":true}', windowRef: win, openExternalBrowser: async () => {} });
  const pending = JSON.parse(win.sessionStorage.getItem(dropboxUploadInternals.PENDING_KEY));
  const callbackUrl = "com.danteremises.test://oauth2redirect?code=android-code&state=" + encodeURIComponent(pending.state);
  const fetchImpl = async url => url.includes("/oauth2/token")
    ? { ok: true, status: 200, json: async () => ({ access_token: "short-lived" }) }
    : { ok: true, status: 200, json: async () => ({ path_display: "/Dante Remises/Documentacion/report.json", size: 15 }) };
  const result = await completeDropboxAuthorization({ windowRef: win, callbackUrl, fetchImpl });
  assert.equal(result.success, true);
  assert.equal(win.location.href, "https://localhost/");
});
