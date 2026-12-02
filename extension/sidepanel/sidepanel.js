const $ = s => document.querySelector(s);
const KEY = 'pp_inspect';
let cap = null;        // last captured element
let shotB64 = '';      // cropped screenshot of it (base64 PNG), if we could take one
let aiDone = false;    // true while #out holds an AI result (a new capture or edit goes back to the local draft)
let abort = null;

const say = t => { $('#status').textContent = t; };

/* ─── picking ─── */
$('#pick').addEventListener('click', async () => {
  await chrome.storage.local.set({ [KEY]: true });
  $('#pick').textContent = 'Click an element…';
});
chrome.storage.onChanged.addListener(c => {
  if (c[KEY] && !c[KEY].newValue) $('#pick').textContent = 'Pick element';
});

/* ─── AI connection ─── */
async function refreshConn() {
  const has = !!(await AI.getKey());
  $('#connState').textContent = has ? '· connected' : '· not connected';
  $('#connect').open = !has;
  $('#gen').disabled = !has;
  $('#gen').title = has ? '' : 'Add your API key first';
}
$('#saveKey').addEventListener('click', async () => {
  const v = $('#apiKey').value.trim();
  if (!v) return;
  await AI.setKey(v);
  $('#apiKey').value = '';
  refreshConn();
});
$('#clearKey').addEventListener('click', async () => { await AI.clearKey(); refreshConn(); });
refreshConn();

/* ─── prompt ─── */
function render() {
  $('#empty').hidden = true;
  $('#main').hidden = false;
  $('#label').textContent = cap.label;
  $('#meta').textContent = `${cap.size.w}×${cap.size.h}px · ${cap.vp.name} (${cap.vp.w}px)`;
  const h = cap.hint || {};
  $('#hint').textContent = h.source ? `Source: ${h.source}` : h.components?.length ? `Component: ${h.components[0]}` : '';
  localDraft();
}

function setOut(text) {
  $('#out').value = text;
  $('#stats').textContent = `· ~${Math.ceil(text.length / 4).toLocaleString()} tokens`;
}
function localDraft() {
  if (!cap) return;
  aiDone = false;
  setOut(PP.buildPrompt(cap, $('#request').value, $('#target').value));
}

async function generate() {
  if (!cap) return;
  abort?.abort();
  abort = new AbortController();
  $('#gen').disabled = true;
  $('#gen').textContent = 'Writing…';
  say('');
  let text = '';
  try {
    setOut('');
    await AI.generate({
      system: PP.SYSTEM,
      content: PP.aiContent(cap, $('#request').value, $('#target').value, shotB64),
      signal: abort.signal,
      onText: t => { text += t; setOut(text); }
    });
    aiDone = true;
  } catch (e) {
    if (e.name === 'AbortError') return;
    say(e.message);
    localDraft(); // keep something useful on screen
  } finally {
    $('#gen').textContent = 'Generate with AI';
    refreshConn();
  }
}
$('#gen').addEventListener('click', generate);

// Crop the visible-tab screenshot to the element (top frame only).
async function shot(r) {
  const box = $('#shot');
  box.hidden = true;
  box.replaceChildren();
  shotB64 = '';
  if (!r) return;
  try {
    const url = await chrome.tabs.captureVisibleTab({ format: 'png' });
    const bmp = await createImageBitmap(await (await fetch(url)).blob());
    const s = r.dpr, w = Math.max(1, Math.round(r.w * s)), h = Math.max(1, Math.round(r.h * s));
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d').drawImage(bmp, r.x * s, r.y * s, w, h, 0, 0, w, h);
    const blob = await cv.convertToBlob();
    const img = new Image();
    img.alt = 'Selected element';
    img.src = URL.createObjectURL(blob);
    box.append(img);
    box.hidden = false;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    shotB64 = btoa(bytes.reduce((a, b) => a + String.fromCharCode(b), ''));
  } catch { /* no permission or restricted page: the card just has no picture */ }
}

chrome.runtime.onMessage.addListener(m => {
  if (m.type !== 'pp:captured') return;
  abort?.abort();
  cap = m.data;
  say('');
  render();
  shot(cap.rect);
});

$('#request').addEventListener('input', localDraft);
$('#target').addEventListener('change', localDraft);
$('#out').addEventListener('input', () => { $('#stats').textContent = `· ~${Math.ceil($('#out').value.length / 4).toLocaleString()} tokens`; });
$('#copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#out').value);
  $('#copy').textContent = 'Copied ✓';
  setTimeout(() => { $('#copy').textContent = 'Copy prompt'; }, 1500);
});
