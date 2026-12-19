import test from "node:test";
import assert from "node:assert/strict";
import { createIdentityVerificationClient } from "./identity-verification-client.mjs";

test("identity verification client sends Firebase authentication and reads passenger status", async () => {
  const calls = [];
  const api = createIdentityVerificationClient({
    baseUrl: "https://worker.example.test/v1/chat/identity-verification",
    getToken: async () => "firebase-test-token",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ status: "pending" });
    }
  });
  assert.deepEqual(await api.getStatus(), { status: "pending" });
  assert.equal(calls[0].url, "https://worker.example.test/v1/chat/identity-verification/status");
  assert.equal(calls[0].options.headers.Authorization, "Bearer firebase-test-token");
  assert.equal(calls[0].options.cache, "no-store");
});

test("identity verification client uploads only to the same Worker origin and route", async () => {
  const calls = [];
  const api = createIdentityVerificationClient({
    baseUrl: "https://worker.example.test/v1/chat/identity-verification",
    getToken: async () => "token",
    fetchImpl: async (url, options) => { calls.push({ url, options }); return Response.json({ key: "uploaded" }, { status: 201 }); }
  });
  const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
  await api.upload("https://worker.example.test/v1/chat/identity-verification/upload?ticket=abc", blob);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://worker.example.test/v1/chat/identity-verification/upload?ticket=abc");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.headers["Content-Type"], "image/jpeg");
  await assert.rejects(() => api.upload("https://attacker.example/upload?ticket=abc", blob), /destino de carga inválido/i);
  assert.equal(calls.length, 1);
});

test("identity verification client returns private documents as blobs and surfaces server errors", async () => {
  const api = createIdentityVerificationClient({
    baseUrl: "https://worker.example.test/v1/chat/identity-verification",
    getToken: async () => "token",
    fetchImpl: async (url) => {
      if (url.includes("/document?")) return new Response(new Blob(["private"], { type: "image/jpeg" }), { status: 200 });
      return Response.json({ error: "A short reason is required" }, { status: 400 });
    }
  });
  const document = await api.getDocument("passenger-1", "dni");
  assert.equal(await document.text(), "private");
  await assert.rejects(() => api.review({ uid: "passenger-1", decision: "reject" }), error => {
    assert.equal(error.status, 400);
    assert.equal(error.message, "A short reason is required");
    return true;
  });
});
