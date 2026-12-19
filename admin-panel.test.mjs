import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("administrative sections are separate lazy-loaded templates and modules", async () => {
  const source = await readFile(new URL("./admin-panel.mjs", import.meta.url), "utf8");
  for (const section of ["overview", "fleet", "trips", "passengers", "health", "staff"]) {
    assert.ok(source.includes(section + ":"));
    assert.ok(source.includes("./views/admin/" + section + ".html"));
    assert.ok(source.includes("./admin/sections/" + section + ".mjs"));
  }
  assert.ok(source.includes("Promise.all(["));
  assert.match(source, /previousModule\?\.unmount/);
  assert.match(source, /generation/);
});

test("trip history is read-only and uses filters over the real trip model", async () => {
  const html = await readFile(new URL("./views/admin/trips.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/trips.mjs", import.meta.url), "utf8");
  const model = await readFile(new URL("./admin/trips-state.mjs", import.meta.url), "utf8");
  assert.match(html, /id="adminTripHistorySearch"/);
  assert.match(html, /id="adminTripHistoryStatus"/);
  assert.match(html, /id="adminTripHistoryScope"/);
  assert.match(module, /tripDataScope/);
  assert.match(module, /loadAdminOverviewData/);
  assert.match(model, /createdAt/);
  assert.match(model, /updatedAt/);
  assert.match(html, /no modifica ni elimina viajes/);
  assert.doesNotMatch(html, /delete.*trip|eliminar.*viaje/i);
});

test("admin shell uses the agreed expanded categorized menu and bottom profile", async () => {
  const html = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  assert.match(html, /id="adminMenuToggle"/);
  assert.match(html, /data-admin-menu-backdrop/);
  assert.match(html, /id="adminMenuPanel"/);
  for (const category of ["Operación", "Personas", "Sistema"]) assert.ok(html.includes(category));
  assert.match(html, /Mi perfil/);
  assert.match(html, /data-admin-section="staff"/);
  assert.match(html, /id="adminWorkspaceSelector"/);
  for (const id of ["adminWorkspaceDriverButton", "adminWorkspaceOperatorButton", "adminWorkspacePassengerButton", "adminWorkspaceAllButton"]) {
    assert.ok(html.includes('id="' + id + '"'), "Workspace control missing: " + id);
  }
  assert.doesNotMatch(html, /admin-module-nav|overflow-x:auto/);
  assert.match(html, /data-admin-content/);
  assert.doesNotMatch(html, /id="centralCars"|id="passengerList"|id="adminOperationalHealthContent"/);
});

test("admin header does not inherit the global circular halo or minimum height", async () => {
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  assert.match(shell, /\.admin-workspace > header\.admin-topbar\{[\s\S]*?min-height:0/);
  assert.match(shell, /\.admin-workspace > header\.admin-topbar::before,[\s\S]*?content:none/);
  assert.match(shell, /\.admin-workspace > header\.admin-topbar::after[\s\S]*?display:none/);
});

test("admin hides the global header halo without removing the summary heading frame", async () => {
  const index = await readFile(new URL("./index.html", import.meta.url), "utf8");
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  assert.match(index, /body\.admin-workspace-active\s*>\s*header::before\{content:none!important;display:none!important\}/);
  assert.match(index, /body:has\(\.admin-workspace\)\s*>\s*header::before/);
  assert.match(index, /body:has\(\.admin-workspace\) #driverHomeStatusDot\{content:none!important;display:none!important\}/);
  assert.match(shell, /\.admin-workspace > header\.admin-topbar\{[\s\S]*?background:linear-gradient\([\s\S]*?border-radius:16px/);
});

test("admin visual diagnostic inspects DOM geometry, pseudo-elements and hit-test stacking without reading user data", async () => {
  const source = await readFile(new URL("./admin-panel.mjs", import.meta.url), "utf8");
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  for (const id of ["adminVisualDiagnosticButton", "adminVisualDiagnosticPanel", "adminVisualDiagnosticRun", "adminVisualDiagnosticCopy", "adminVisualDiagnosticReport"]) assert.ok(shell.includes('id="' + id + '"'));
  for (const token of ["getBoundingClientRect", "getComputedStyle", "::before", "::after", "elementsFromPoint", "devicePixelRatio", "roleViewMount", "adminViewMount"]) assert.ok(source.includes(token), "Missing visual diagnostic signal: " + token);
  const diagnostic = source.slice(source.indexOf("function buildVisualDiagnostic"), source.indexOf("function closeVisualDiagnostic"));
  assert.ok(diagnostic.length > 0);
  assert.doesNotMatch(diagnostic, /localStorage|sessionStorage|firebase|currentUser|innerText|textContent/);
  assert.match(source, /diagnosticButton\?\.removeEventListener/);
});

test("admin section mounts release listeners immediately and clean up stale async mounts", async () => {
  const panel = await readFile(new URL("./admin-panel.mjs", import.meta.url), "utf8");
  assert.match(panel, /const mountedSection = module\.mount\?\.\(sectionContext\)/);
  assert.match(panel, /typeof mountedSection\.then === "function"/);
  assert.match(panel, /if \(isStale\(\)\)[\s\S]*?await cleanup\?\.\(\)/);
  for (const path of ["overview", "trips", "passengers", "staff"]) {
    const source = await readFile(new URL("./admin/sections/" + path + ".mjs", import.meta.url), "utf8");
    assert.doesNotMatch(source, /export async function mount/);
    assert.match(source, /void refresh\(\)/);
    assert.match(source, /return.{0,10}=>/);
  }
});

test("admin navigation closes accessibly and guards stale section transitions", async () => {
  const source = await readFile(new URL("./admin-panel.mjs", import.meta.url), "utf8");
  assert.match(source, /function closeMenu/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /request !== generation/);
  assert.match(source, /previousModule/);
});

test("summary is data-driven and does not contain invented fleet or trip totals", async () => {
  const html = await readFile(new URL("./views/admin/overview.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/overview.mjs", import.meta.url), "utf8");
  assert.match(html, /id="adminOverviewFree"/);
  assert.match(html, /id="adminOverviewTodayTrips"/);
  assert.match(html, /id="adminOverviewActivityMeta"/);
  assert.match(module, /tripDataScope/);
  assert.match(module, /todayTripEventsComplete/);
  assert.match(module, /loadAdminOverviewData/);
  assert.doesNotMatch(html, /4 vehículos registrados|[0-9]+ viajes hoy/);
  assert.match(html, /data-admin-go="staff"/);
  assert.doesNotMatch(html, /Verificaciones.*Integración pendiente/);
});

test("admin overview state dependency is included in the Capacitor web bundle", async () => {
  const copyScript = await readFile(new URL("./scripts/copy-web.mjs", import.meta.url), "utf8");
  assert.match(copyScript, /"admin\/overview-state\.mjs"/);
});

test("admin workspace hides the global greeting without removing it from other roles", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  assert.match(html, /postLoginGreeting'\)\?\.classList\.toggle\('hidden',role==='admin'\)/);
  assert.match(html, /if\(role==='admin'\)\{greeting\.classList\.add\('hidden'\);return\}/);
  assert.match(html, /role==='passenger'\?\x60Hola/);
});

test("passenger directory filters only passenger profiles and leaves identity review pending honestly", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/passengers.mjs", import.meta.url), "utf8");
  const template = await readFile(new URL("./views/admin/passengers.html", import.meta.url), "utf8");
  assert.match(html, /profile\.role==='passenger'/);
  assert.match(module, /adminPassengerSearch/);
  assert.match(template, /no tiene un estado de revisión/);
});

test("staff directory is a separate read-only module and its assets are copied to Capacitor", async () => {
  const copyScript = await readFile(new URL("./scripts/copy-web.mjs", import.meta.url), "utf8");
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/staff.mjs", import.meta.url), "utf8");
  assert.match(shell, /data-admin-section="staff"/);
  assert.match(module, /loadAdminStaffData/);
  for (const asset of ["admin/staff-state.mjs", "admin/sections/staff.mjs", "views/admin/staff.html"]) {
    assert.ok(copyScript.includes('"' + asset + '"'), "Missing admin asset: " + asset);
  }
});

test("admin sections use the available width and keep health content responsive", async () => {
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  const health = await readFile(new URL("./views/admin/health.html", import.meta.url), "utf8");
  assert.match(shell, /\.admin-workspace \.card\.panel\{width:100%;max-width:none;margin:0\}/);
  assert.match(shell, /\.admin-history-controls\{display:grid/);
  assert.match(shell, /@media\(max-width:380px\)/);
  assert.match(health, /class="admin-section-heading"/);
  assert.match(health, /id="adminHealthRefreshButton"/);
  assert.match(health, /no son un historial permanente/i);
});

test("health refresh button is owned by the lazy health module, not bound twice globally", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/health.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(html, /bindRoleDom\('adminHealthRefreshButton'/);
  assert.match(module, /addEventListener\("click",\s*refresh\)/);
  assert.match(module, /removeEventListener\("click",\s*refresh\)/);
});


test("role activation receives setWorkspaceRole so admin workspace visibility state is actually applied", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  const adminRole = await readFile(new URL("./roles/admin.mjs", import.meta.url), "utf8");
  assert.match(html, /role:currentRole,\s*setWorkspaceRole,\s*unloadRoleView:/);
  assert.match(html, /document\.body\.classList\.toggle\('admin-workspace-active',role==='admin'\)/);
  assert.match(html, /body\.admin-workspace-active #roleViewMount #inicio/);
  assert.match(adminRole, /context\.setWorkspaceRole\?\.\("admin"\)/);
  assert.match(adminRole, /context\.setWorkspaceRole\?\.\("driver"\)/);
});


test("operational health exposes expandable diagnostic panels with per-panel copy and lifecycle cleanup", async () => {
  const html = await readFile(new URL("./views/admin/health.html", import.meta.url), "utf8");
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  const module = await readFile(new URL("./admin/sections/health.mjs", import.meta.url), "utf8");
  const index = await readFile(new URL("./index.html", import.meta.url), "utf8");
  assert.match(html, /id="adminOperationalHealthContent"/);
  assert.match(shell, /\.admin-health-card/);
  assert.match(index, /data-health-panel/);
  assert.match(index, /data-health-report/);
  for (const panel of ["connectivity", "firebase", "fleet-gps", "notifications", "errors", "performance"]) {
    assert.ok(index.includes("panel('" + panel + "'"), "Missing health panel: " + panel);
  }
  assert.match(module, /data-health-copy/);
  assert.match(module, /clipboard\.writeText/);
  assert.match(module, /execCommand\?\.\("copy"\)/);
  assert.match(module, /removeEventListener\("click", onContentClick\)/);
});


test("identity verification is a separate admin section and its Android assets are bundled", async () => {
  const panel = await readFile(new URL("./admin-panel.mjs", import.meta.url), "utf8");
  const shell = await readFile(new URL("./views/admin/shell.html", import.meta.url), "utf8");
  const copyScript = await readFile(new URL("./scripts/copy-web.mjs", import.meta.url), "utf8");
  const section = await readFile(new URL("./admin/sections/verifications.mjs", import.meta.url), "utf8");
  const template = await readFile(new URL("./views/admin/verifications.html", import.meta.url), "utf8");
  assert.match(panel, /verifications: "\.\/views\/admin\/verifications\.html"/);
  assert.match(panel, /verifications: \(\) => import\("\.\/admin\/sections\/verifications\.mjs"\)/);
  assert.match(shell, /data-admin-section="verifications"/);
  assert.match(section, /mountIdentityVerificationPanel/);
  assert.match(template, /data-admin-verification-root/);
  for (const asset of ["identity-verification-client.mjs", "identity-verification-panel.mjs", "admin/sections/verifications.mjs", "views/admin/verifications.html"]) {
    assert.ok(copyScript.includes('"' + asset + '"'), "Missing identity verification asset: " + asset);
  }
});
