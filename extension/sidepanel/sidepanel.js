const $ = s => document.querySelector(s);
const KEY = 'pp_inspect';
let cap = null;        // last captured element
let shotB64 = '';      // cropped screenshot of it (base64 PNG), if we could take one
let dest = null;       // tab and frame the element lives in
let turns = [];        // chat so far: { request, reply, change, hidden }
let before = {};       // original value of every previewed CSS property
let abort = null;      // set while the AI is answering
let picking = false;   // the preview is hidden while picking, so nothing may touch it

const say = t => { $('#status').textContent = t; };

/* ─── picking ─── */
$('#pick').addEventListener('click', async () => {
  await chrome.storage.local.set({ [KEY]: true });
});
chrome.storage.onChanged.addListener(c => {
  if (!c[KEY]) return;
  picking = !!c[KEY].newValue;
  $('#pick').textContent = picking ? 'Click one…' : 'Pick element';
  buttons();
});

/* ─── AI connection ─── */
async function refreshConn() {
  const has = !!(await AI.getKey());
  $('#connState').textContent = has ? '· connected' : '· not connected';
  $('#connect').open = !has;
  $('#gen').disabled = !has || !!abort;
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

/* ─── top bar ─── */
function buttons() {
  const busy = !!abort || picking;
  $('#check').disabled = !cap || busy;
  $('#undo').disabled = !turns.length || busy;
  $('#copy').disabled = $('#result').hidden;
}

/* ─── layout check ─── */
$('#check').addEventListener('click', async () => {
  const mine = cap, { found, gone } = await toPage({ type: 'pp:check' });
  if (cap !== mine) return;
  if (gone) return say(GONE);
  const box = $('#found'), line = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const ul = items => { const u = document.createElement('ul'); u.append(...items.map(f => line('li', f.text))); return u; };
  const more = (summary, items) => { const d = document.createElement('details'); d.append(line('summary', summary), ul(items)); return d; };
  const fresh = found.filter(f => !f.old), old = found.filter(f => f.old);
  const top = turns.length ? fresh : old; // before any change, what is already there is the answer
  box.replaceChildren(line('b', top.length ? `⚠️ ${top.length} to look at` : '✅ Layout is fine'));
  if (top.length) box.append(ul(top.slice(0, 5)));
  if (top.length > 5) box.append(more(`${top.length - 5} more`, top.slice(5)));
  if (turns.length && old.length) box.append(more(`${old.length} from before your change`, old));
  box.hidden = false;
  scrollTo(0, 0);
});

/* ─── chat ─── */
function bubble(cls, text) {
  const p = document.createElement('p');
  p.className = cls;
  p.textContent = text;
  $('#log').append(p);
}
function render(pending) {
  $('#found').hidden = true; // it described the previous state
  $('#empty').hidden = true;
  $('#main').hidden = false;
  $('#label').textContent = cap.label;
  $('#meta').textContent = `${cap.size.w}×${cap.size.h}px · ${cap.vp.name} (${cap.vp.w}px)`;
  const h = cap.hint || {};
  $('#hint').textContent = h.source ? `Source: ${h.source}` : h.components?.length ? `Component: ${h.components[0]}` : '';
  $('#log').replaceChildren();
  for (const t of turns) {
    bubble('me', t.request);
    bubble('ai', t.reply);
    if (t.hidden) {
      const d = document.createElement('details'), sum = document.createElement('summary');
      d.className = 'note muted';
      sum.textContent = 'Not in preview';
      d.append(sum, t.hidden);
      $('#log').append(d);
    }
  }
  if (pending) bubble('me', pending);
  $('#result').hidden = PP.isEmpty(PP.current(turns));
  $('#out').textContent = $('#result').hidden ? '' : PP.buildPrompt(cap, turns, before);
  buttons();
}

// Talks to the exact tab and frame the element was picked in. No answer means that page is gone.
const toPage = async msg => {
  try { return await chrome.tabs.sendMessage(dest.tabId, msg, { frameId: dest.frameId }); }
  catch { return { gone: true }; }
};
const GONE = 'Element is gone. Pick it again.';

async function send() {
  const request = $('#request').value.trim();
  if (!cap || !request || abort) return;
  const mine = abort = new AbortController();
  refreshConn();
  render(request);
  say('Thinking…');
  try {
    const { reply, ...change } = await AI.generate({
      system: PP.SYSTEM, content: PP.aiContent(cap, turns, request, shotB64), signal: mine.signal
    });
    const shown = await toPage({ type: 'pp:preview', change });
    if (abort !== mine) return; // another element was picked meanwhile
    const hidden = [];
    if (!shown.gone) {
      // Keep only what the page accepted (no invalid CSS, no links), so nothing else reaches the coding agent.
      const count = c => c.styles.length + c.words.length + [...c.rules, ...c.keyframes.flatMap(k => k.frames)].reduce((n, x) => n + x.styles.length, 0);
      const asked = count(change);
      for (const k of ['styles', 'words', 'rules', 'keyframes']) change[k] = shown[k];
      before = shown.before;
      const dropped = asked - count(change);
      if (dropped) hidden.push(`${dropped} left out (doesn't work here)`);
      if (shown.skippedTexts) hidden.push('the new text');
    }
    if (change.notes) hidden.push(change.notes);
    turns.push({ request, reply, change, hidden: hidden.join('; ') });
    $('#request').value = '';
    say(shown.gone ? GONE : '');
  } catch (e) {
    if (abort !== mine) return;
    say(e.message); // the request stays in the box, ready to retry
  }
  abort = null;
  refreshConn();
  render();
}
$('#gen').addEventListener('click', send);
$('#request').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!$('#gen').disabled) send(); }
});

$('#undo').addEventListener('click', async () => {
  turns.pop();
  render();
  const { gone } = await toPage(turns.length ? { type: 'pp:preview', change: PP.current(turns) } : { type: 'pp:clear' });
  say(gone ? GONE : '');
});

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
    // Only the part on screen: elements can be far taller than the window.
    const s = r.dpr, x = Math.max(0, r.x * s), y = Math.max(0, r.y * s);
    const w = Math.max(1, Math.round(Math.min(bmp.width, (r.x + r.w) * s) - x));
    const h = Math.max(1, Math.round(Math.min(bmp.height, (r.y + r.h) * s) - y));
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, w, h);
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

chrome.runtime.onMessage.addListener((m, sender) => {
  if (m.type !== 'pp:captured') return;
  const from = { tabId: sender.tab.id, frameId: sender.frameId };
  // The page itself forgets its old element on a new pick; an element in another tab or frame has to be told.
  if (dest && (dest.tabId !== from.tabId || dest.frameId !== from.frameId)) toPage({ type: 'pp:clear' });
  abort?.abort();
  abort = null;
  cap = m.data;
  dest = from;
  turns = [];
  before = {};
  say('');
  refreshConn();
  render();
  shot(cap.rect);
  $('#request').focus();
});

$('#copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#out').textContent);
  $('#copy').textContent = 'Copied ✓';
  setTimeout(() => { $('#copy').textContent = 'Copy prompt'; }, 1500);
});
