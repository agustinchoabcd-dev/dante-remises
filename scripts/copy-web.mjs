import { copyFile, mkdir } from "node:fs/promises";

const sourceDirectory = new URL("../", import.meta.url);
const destinationDirectory = new URL("../www/", import.meta.url);
const webAssets = [
  "index.html",
  "role-transition.mjs",
  "session-logout.mjs",
  "role-runtime.mjs",
  "role-view-access.mjs",
  "role-template-loader.mjs",
  "roles/auth.mjs",
  "role-dom-bindings.mjs",
  "driver-home-state.mjs",
  "driver-inbox-state.mjs",
  "driver-navigation-state.mjs",
  "views/auth.html",
  "views/passenger.html",
  "views/driver.html",
  "views/central.html",
  "admin-panel.mjs",
  "identity-verification-client.mjs",
  "identity-verification-panel.mjs",
  "passenger-identity-verification.mjs",
  "views/identity-verification.html",
  "admin/overview-state.mjs",
  "admin/trips-state.mjs",
  "admin/staff-state.mjs",
  "admin/sections/overview.mjs",
  "admin/sections/fleet.mjs",
  "admin/sections/trips.mjs",
  "admin/sections/passengers.mjs",
  "admin/sections/verifications.mjs",
  "admin/sections/health.mjs",
  "admin/health-dashboard.mjs",
  "admin/dropbox-report-upload.mjs",
  "dropbox-oauth-callback.html",
  "admin/sections/staff.mjs",
  "views/admin/shell.html",
  "views/admin/overview.html",
  "views/admin/fleet.html",
  "views/admin/trips.html",
  "views/admin/passengers.html",
  "views/admin/verifications.html",
  "views/admin/health.html",
  "views/admin/staff.html",
  "map-runtime-loader.mjs",
  "chat-runtime-loader.mjs",
  "operator-presence-runtime.mjs",
  "roles/passenger.mjs",
  "roles/driver.mjs",
  "roles/operator.mjs",
  "roles/admin.mjs",
  "js/dante-map.js",
  "js/mapbox-config.js",
  "js/dante-geocoding.js",
  "js/geocoding-config.js",
  "assets/chat-wallpaper.jpg",
  "service-worker.js",
  "media-cache.mjs",
  "role-resolver.mjs",
  "chat-client.mjs",
  "chat-history-cache.mjs",
  "perf-monitor.mjs",
  "diagnostics-monitor.mjs",
  "availability-refresh.mjs",
  "app-telemetry.mjs",
  "trip-alerts-client.mjs"
];

await mkdir(destinationDirectory, { recursive: true });
await mkdir(new URL("assets/", destinationDirectory), { recursive: true });
await mkdir(new URL("js/", destinationDirectory), { recursive: true });
await mkdir(new URL("roles/", destinationDirectory), { recursive: true });
await mkdir(new URL("views/", destinationDirectory), { recursive: true });
await mkdir(new URL("admin/sections/", destinationDirectory), { recursive: true });
await mkdir(new URL("views/admin/", destinationDirectory), { recursive: true });

for (const asset of webAssets) {
  await copyFile(
    new URL(asset, sourceDirectory),
    new URL(asset, destinationDirectory)
  );
}

console.log(`Web application copied to www/: ${webAssets.join(", ")}`);
