import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
const copyScript = await readFile(new URL("./scripts/copy-web.mjs", import.meta.url), "utf8");
const nativePatch = await readFile(new URL("./scripts/patch-android-audio.mjs", import.meta.url), "utf8");

test("chat wallpaper survives the later immersive-chat stylesheet and is packaged locally", () => {
  const immersiveRule = html.match(/#chat \.messages\{height:[\s\S]*?scroll-behavior:smooth;overscroll-behavior:contain\}/)?.[0] || "";
  assert.ok(immersiveRule.includes('url("./assets/chat-wallpaper.jpg")'));
  assert.ok(immersiveRule.includes("background-position:center center"));
  assert.ok(immersiveRule.includes("background-size:cover"));
  assert.ok(copyScript.includes('"assets/chat-wallpaper.jpg"'));
});

test("chat image attachment invokes the native Android camera and gallery chooser", () => {
  assert.ok(html.includes('id="chatImageInput" type="file" accept="image/*" class="hidden"'));
  assert.ok(html.includes("try{selection=await chooseChatImage()}"));
  assert.ok(html.includes("using the system file picker as fallback"));
  assert.ok(html.includes("byId('chatImageInput').click();return"));
  assert.ok(html.includes("bindRoleDom('chatAttachButton','click',openChatImagePicker)"));
  assert.ok(!html.includes('capture="environment"'));
  assert.ok(!html.includes("chatPhotoSourceMenu"));
  assert.ok(nativePatch.includes('Intent.createChooser(contentIntent, "Seleccionar fotografía")'));
  assert.ok(nativePatch.includes("Intent.EXTRA_INITIAL_INTENTS"));
  assert.ok(nativePatch.includes("DantePhotoChooserPlugin.class"));
  assert.ok(nativePatch.includes("FileProvider.getUriForFile"));
});

test("voice gesture guide is inline with the microphone and supports full horizontal drag with animation", () => {
  const form = html.indexOf('<form class="chatcompose" id="chatForm">');
  const guide = html.indexOf('id="chatRecordingGestureBar"');
  const mic = html.indexOf('id="chatRecordButton"');
  assert.ok(form >= 0 && guide > form && mic > guide);
  assert.ok(html.includes("#chat .chat-recording-gesture-bar{position:absolute;left:12px;right:116px;top:50%"));
  assert.ok(html.includes("@keyframes chat-recording-bar-in"));
  assert.ok(html.includes("@keyframes chat-mic-recording-pulse"));
  assert.ok(html.includes("@keyframes chat-lock-confirm"));
  assert.ok(html.includes("const horizontalLimit=Math.min(260,window.innerWidth*.7);const dx=Math.max(-horizontalLimit,Math.min(horizontalLimit,event.clientX-chatRecordingPointerStart.x));"));
});

test("Android photo chooser always aligns FileProvider authority and path metadata with the actual app package", () => {
  assert.ok(nativePatch.includes('const expectedAuthority = packageName + ".dante.fileprovider"'));
  assert.ok(nativePatch.includes('android.support.FILE_PROVIDER_PATHS'));
  assert.ok(nativePatch.includes('@xml/dante_file_paths'));
  assert.ok(nativePatch.includes('call.reject("No se pudo abrir el selector de fotografías: "'));
});

test("chat messages render their sent time in 24-hour hour:minute format", () => {
  assert.ok(html.includes("function formatChatMessageTime(value)"));
  assert.ok(html.includes("toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',hour12:false})"));
  assert.ok(html.includes("className='msg-time'"));
});

test("passenger profile image is centered and cropped inside the circular avatar", () => {
  assert.ok(html.includes("object-fit:cover;object-position:50% 50%"));
  assert.ok(html.includes("transform:none!important"));
});

test("fullscreen chat keeps the camera button aligned to its input shell", () => {
  assert.ok(html.includes("body.chat-screen-open #chat .chat-camera-button"));
  assert.ok(html.includes("position:absolute!important"));
  assert.ok(html.includes("transform:translateY(-50%)!important"));
});

test("voice recording visibly drags the microphone to a trash target and turns red before cancellation", () => {
  assert.ok(html.includes('id="chatRecordingTrashTarget"'));
  assert.ok(html.includes("overTrash=event.clientX"));
  assert.ok(html.includes("classList.toggle('is-cancelling',overTrash)"));
  assert.ok(html.includes("--chat-mic-drag-x"));
  assert.ok(html.includes("shouldCancel){cancelChatRecording()"));
});

test("voice recording locks hands-free with a visible lock and sends on release otherwise", () => {
  assert.ok(html.includes("dy<=-76"));
  assert.ok(html.includes('id="chatRecordingLockHint"'));
  assert.ok(html.includes("function showLockedChatRecordingControls()"));
  assert.ok(html.includes("chatRecordingGestureMode='locked'"));
  assert.ok(html.includes("function stopChatAudioRecording()"));
  assert.ok(!html.includes("elapsed<280"));
  assert.ok(html.includes("chatRecordingRequestPending=true"));
  assert.ok(html.includes("chatRecordingRequestPending&&!chatMediaRecorder"));
  assert.ok(html.includes("chatSendRecordingButton"));
});


test("chat message bubbles cannot shrink or clip their text and render sender/body separately", () => {
  const critical = html.indexOf('id="dante-chat-critical-layout-fixes"');
  const previousLayout = html.indexOf('id="dante-chat-layout-fixes"');
  assert.ok(critical > previousLayout, "the corrective rules must win the CSS cascade");
  assert.ok(html.includes("#chat .messages>.msg{flex:0 0 auto;height:auto;min-height:fit-content;max-height:none;overflow:visible"));
  assert.ok(html.includes("sender.className='msg-sender'"));
  assert.ok(html.includes("body.className='msg-text'"));
  assert.ok(html.includes("display:block;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere"));
});

test("fullscreen chat hides the redundant section heading and keeps refresh beside the back control", () => {
  const headingStart = html.indexOf('<div class="chat-section-heading">');
  const headingEnd = html.indexOf("</div>", headingStart);
  const heading = headingStart >= 0 && headingEnd > headingStart ? html.slice(headingStart, headingEnd) : "";
  assert.doesNotMatch(heading, /chatRefreshButton/);
  const chatHead = html.indexOf('<div class="chathead">');
  const refresh = html.indexOf('id="chatRefreshButton"');
  const fullscreen = html.indexOf('id="chatFullscreenButton"');
  assert.ok(chatHead >= 0 && refresh > chatHead && fullscreen > refresh);
  assert.ok(html.includes("body.chat-screen-open #chat .chat-section-heading{display:none!important}"));
  assert.ok(html.includes('aria-label="Actualizar conversaciones"'));
});


test("chat composer switches between microphone and arrow send button based on trimmed text", () => {
  const formStart = html.indexOf('<form class="chatcompose" id="chatForm">');
  const formEnd = html.indexOf('</form>', formStart);
  const form = html.slice(formStart, formEnd);
  assert.ok(form.includes('id="chatRecordButton"'));
  assert.ok(form.includes('id="chatSendButton" type="submit" aria-label="Enviar mensaje"'));
  assert.match(form, /<button class="primary hidden" id="chatSendButton"/);
  assert.ok(form.includes('<path d="M4 3.5 21 12 4 20.5 7.5 12 4 3.5Z"'));
  assert.ok(html.includes("function updateChatComposerAction()"));
  assert.ok(html.includes("bindRoleDom('chatInput','input',updateChatComposerAction)"));
  assert.ok(html.includes("byId('chatRecordButton').classList.toggle('hidden',hasText)"));
  assert.ok(html.includes("byId('chatSendButton').classList.toggle('hidden',!hasText)"));
  assert.ok(html.includes("input.value='';updateChatComposerAction()"));
});

test("chat view does not restart background polling when its asynchronous load finishes after navigation", () => {
  assert.ok(html.includes("chatApiClient=null,chatViewGeneration=0,chatPollTimer=null"));
  assert.ok(html.includes("const chatViewToken=++chatViewGeneration;if(v==='chat')void loadChatView(chatViewToken)"));
  const start = html.indexOf("async function loadChatView(generation)");
  const end = html.indexOf("\nfunction ", start + 1);
  const loader = html.slice(start, end);
  assert.ok(loader.includes("generation===chatViewGeneration"));
  assert.ok(loader.includes("!byId('chat').classList.contains('hidden')"));
  assert.ok(loader.includes("currentUser?.uid===uid"));
  assert.ok(loader.includes("currentWorkspaceRole()===workspaceRole"));
  assert.match(loader, /await refreshChatConversations\(\);\s*if\(!isCurrent\(\)\)return;\s*await ensurePassengerDefaultChat\(\);\s*if\(!isCurrent\(\)\)return;\s*startChatPolling\(\)/);
});
