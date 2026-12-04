const DROPBOX_APP_KEY = "sc547tdr9hvy29v";
const DROPBOX_TEAM_NAMESPACE_ID = "13524927745";
const ANDROID_CALLBACK_URI = "https://dante-test.dante-remises-staging.pages.dev/dropbox-oauth-callback.html";
const PENDING_KEY = "dante.dropbox.health-upload.pending";
const REFRESH_TOKEN_KEY = "dante.dropbox.refresh-token";
let webRefreshToken = null;
const TOKEN_ENDPOINT = "https://api.dropboxapi.com/oauth2/token";
const UPLOAD_ENDPOINT = "https://content.dropboxapi.com/2/files/upload";

function base64Url(bytes, win) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  const encode = win.btoa?.bind(win) || globalThis.btoa;
  return encode(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function redirectUriFor(win) {
  const platform = win.Capacitor?.getPlatform?.() || "web";
  if (platform === "android") return ANDROID_CALLBACK_URI;
  return win.location.origin + win.location.pathname;
}

function cleanCallbackUrl(win) {
  const url = new URL(win.location.href);
  for (const key of ["code", "state", "error", "error_description"]) url.searchParams.delete(key);
  win.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

export async function startDropboxAuthorization({ report, windowRef = globalThis.window, openExternalBrowser } = {}) {
  if (typeof report !== "string" || !report.trim()) throw new Error("No hay un informe para subir.");
  if (!windowRef?.crypto?.subtle || !windowRef?.sessionStorage) throw new Error("Este entorno no permite iniciar una autorización segura de Dropbox.");
  const random = new Uint8Array(32);
  windowRef.crypto.getRandomValues(random);
  const verifier = base64Url(random, windowRef);
  const stateBytes = new Uint8Array(24);
  windowRef.crypto.getRandomValues(stateBytes);
  const state = base64Url(stateBytes, windowRef);
  const challenge = base64Url(await windowRef.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)), windowRef);
  const redirectUri = redirectUriFor(windowRef);
  const pending = { verifier, state, redirectUri, report, createdAt: Date.now() };
  try {
    windowRef.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    throw new Error("No se pudo preparar el informe en el almacenamiento temporal del dispositivo. Descargalo y volvé a intentar.");
  }
  const params = new URLSearchParams({
    client_id: DROPBOX_APP_KEY,
    response_type: "code",
    token_access_type: "offline",
    code_challenge: challenge,
    code_challenge_method: "S256",
    redirect_uri: redirectUri,
    state,
    scope: "files.content.write"
  });
  const authorizeUrl = "https://www.dropbox.com/oauth2/authorize?" + params.toString();
  try {
    if ((windowRef.Capacitor?.getPlatform?.() || "web") === "android") {
      if (typeof openExternalBrowser !== "function") throw new Error("No está disponible el navegador externo de Android.");
      await openExternalBrowser(authorizeUrl);
    } else {
      windowRef.location.assign(authorizeUrl);
    }
  } catch (error) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw error;
  }
  return { authorizeUrl, redirectUri };
}

async function getRefreshToken({ secureStorage } = {}) {
  if (secureStorage?.get) {
    const result = await secureStorage.get(REFRESH_TOKEN_KEY);
    return result?.value || null;
  }
  return webRefreshToken;
}

async function saveRefreshToken(token, { secureStorage } = {}) {
  if (secureStorage?.set) await secureStorage.set(REFRESH_TOKEN_KEY, token);
  else webRefreshToken = token;
}

async function removeRefreshToken({ secureStorage } = {}) {
  if (secureStorage?.remove) await secureStorage.remove(REFRESH_TOKEN_KEY);
  else webRefreshToken = null;
}

async function refreshDropboxAccessToken(refreshToken, fetchImpl) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: DROPBOX_APP_KEY
  });
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    const error = new Error("No se pudo renovar la sesión de Dropbox (HTTP " + response.status + "). " + String(data.error_description || data.error || "").slice(0, 160));
    error.status = response.status;
    error.oauthError = data.error;
    throw error;
  }
  return data.access_token;
}

async function uploadDropboxReport(report, accessToken, fetchImpl) {
  const filename = "dante-remises-salud-operativa-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
  const uploadResponse = await fetchImpl(UPLOAD_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": JSON.stringify({
        path: "/Dante Remises/Documentacion/" + filename,
        mode: "add",
        autorename: true,
        mute: false,
        strict_conflict: false
      }),
      "Dropbox-API-Path-Root": JSON.stringify({ ".tag": "namespace_id", namespace_id: DROPBOX_TEAM_NAMESPACE_ID })
    },
    body: report
  });
  const uploaded = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok || !uploaded.path_display) {
    throw new Error("Dropbox rechazó la subida (HTTP " + uploadResponse.status + "). " + String(uploaded.error_summary || uploaded.error?.path?.[".tag"] || "").slice(0, 180));
  }
  return { handled: true, success: true, path: uploaded.path_display, size: uploaded.size || report.length };
}

export async function uploadReportToDropbox({ report, windowRef = globalThis.window, fetchImpl = (...args) => windowRef.fetch(...args), openExternalBrowser, secureStorage } = {}) {
  if (typeof report !== "string" || !report.trim()) throw new Error("No hay un informe para subir.");
  const refreshToken = await getRefreshToken({ secureStorage });
  if (!refreshToken) {
    await startDropboxAuthorization({ report, windowRef, openExternalBrowser });
    return { handled: true, authorizationRequired: true };
  }
  try {
    const accessToken = await refreshDropboxAccessToken(refreshToken, fetchImpl);
    return await uploadDropboxReport(report, accessToken, fetchImpl);
  } catch (error) {
    if (error?.oauthError === "invalid_grant" || error?.status === 401) {
      await removeRefreshToken({ secureStorage });
      await startDropboxAuthorization({ report, windowRef, openExternalBrowser });
      return { handled: true, authorizationRequired: true, reauthorizationRequired: true };
    }
    throw error;
  }
}

export async function completeDropboxAuthorization({ windowRef = globalThis.window, fetchImpl = (...args) => windowRef.fetch(...args), callbackUrl = "", secureStorage } = {}) {
  if ((!callbackUrl && !windowRef?.location?.href) || !windowRef?.sessionStorage) return { handled: false };
  const callback = new URL(callbackUrl || windowRef.location.href);
  const code = callback.searchParams.get("code");
  const state = callback.searchParams.get("state");
  const oauthError = callback.searchParams.get("error");
  if (!code && !oauthError) return { handled: false };
  let pending;
  try { pending = JSON.parse(windowRef.sessionStorage.getItem(PENDING_KEY) || "null"); } catch {}
  if (!callbackUrl) cleanCallbackUrl(windowRef);
  if (oauthError) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw new Error(oauthError === "access_denied" ? "Se canceló la autorización de Dropbox." : "Dropbox rechazó la autorización: " + String(callback.searchParams.get("error_description") || oauthError).slice(0, 180));
  }
  if (!pending || !pending.verifier || !pending.redirectUri || !pending.report) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw new Error("No se encontró el informe pendiente de esta autorización. Volvé a tocar “Subir informe a Dropbox”.");
  }
  if (!state || state !== pending.state) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw new Error("La validación de seguridad de Dropbox no coincide. Volvé a iniciar el envío.");
  }
  if (Date.now() - Number(pending.createdAt || 0) > 15 * 60 * 1000) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw new Error("La autorización venció. Volvé a iniciar el envío.");
  }
  try {
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: DROPBOX_APP_KEY,
      code_verifier: pending.verifier,
      redirect_uri: pending.redirectUri
    });
    const tokenResponse = await fetchImpl(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString()
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenData.access_token || !tokenData.refresh_token) {
      throw new Error("Dropbox no entregó los tokens necesarios para mantener la autorización (HTTP " + tokenResponse.status + "). " + String(tokenData.error_description || tokenData.error || "").slice(0, 160));
    }
    await saveRefreshToken(tokenData.refresh_token, { secureStorage });
    const result = await uploadDropboxReport(pending.report, tokenData.access_token, fetchImpl);
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    return result;
  } catch (error) {
    windowRef.sessionStorage.removeItem(PENDING_KEY);
    throw error;
  }
}

export const dropboxUploadInternals = Object.freeze({ PENDING_KEY, REFRESH_TOKEN_KEY, redirectUriFor });
