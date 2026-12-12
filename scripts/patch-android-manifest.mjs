import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const manifestPath = fileURLToPath(
  new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url)
);

let manifest = await readFile(manifestPath, "utf8");
const manifestOpen = manifest.match(/<manifest\b[^>]*>/);

if (!manifestOpen) {
  throw new Error("No se encontró la etiqueta <manifest> en AndroidManifest.xml");
}

const declarations = [
  '    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  // Declared in the manifest; Android/WebView asks for microphone access only when MediaRecorder is started.
  '    <uses-permission android:name="android.permission.RECORD_AUDIO" />',
  '    <uses-feature android:name="android.hardware.location.gps" android:required="false" />'
];

for (const declaration of declarations) {
  const permissionName = declaration.match(/android:name="([^"]+)"/)?.[1];
  const alreadyDeclared = permissionName
    ? manifest.includes(`android:name="${permissionName}"`)
    : manifest.includes('android.hardware.location.gps');

  if (!alreadyDeclared) {
    manifest = manifest.replace(
      manifestOpen[0],
      `${manifestOpen[0]}\n${declaration}`
    );
  }
}


const mainActivityOpen = manifest.match(/<activity\b(?=[^>]*android:name="[^"]*MainActivity")[^>]*>/);
if (!mainActivityOpen) {
  throw new Error("No se encontró MainActivity para registrar el retorno OAuth de Dropbox.");
}
if (!manifest.includes('android:scheme="com.danteremises.test"')) {
  const activityStart = manifest.indexOf(mainActivityOpen[0]);
  const activityClose = manifest.indexOf("</activity>", activityStart);
  if (activityClose < 0) throw new Error("No se encontró el cierre de MainActivity.");
  const deepLink = [
    "        <intent-filter>",
    '            <action android:name="android.intent.action.VIEW" />',
    '            <category android:name="android.intent.category.DEFAULT" />',
    '            <category android:name="android.intent.category.BROWSABLE" />',
    '            <data android:scheme="com.danteremises.test" android:host="oauth2redirect" />',
    "        </intent-filter>",
    ""
  ].join("\n");
  manifest = manifest.slice(0, activityClose) + deepLink + manifest.slice(activityClose);
}

await writeFile(manifestPath, manifest, "utf8");
console.log("AndroidManifest.xml: permisos de ubicación y micrófono declarados; el micrófono se solicita al iniciar una grabación.");
