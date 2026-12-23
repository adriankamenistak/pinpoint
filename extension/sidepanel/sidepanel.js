const $ = s => document.querySelector(s);
const KEY = 'pp_inspect';
let cap = null;        // last captured element
let shotB64 = '';      // cropped screenshot of it (base64 PNG), if we could take one
let dest = null;       // tab and frame the element lives in
let turns = [];        // chat so far: { request, reply, change, hidden }
let before = {};       // original value of every previewed CSS property
let abort = null;      // set while the AI is answering
let leftAlone = new Set(); // layout findings the last automatic repair decided to keep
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
  $('#send').disabled = $('#result').hidden || busy;
}

const line = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });

/* ─── layout check ─── */
$('#check').addEventListener('click', async () => {
  const mine = cap, { found, gone } = await toPage({ type: 'pp:check' });
  if (cap !== mine) return;
  if (gone) return say(GONE);
  showFound(found);
  scrollTo(0, 0);
});
function showFound(found) {
  const box = $('#found');
  const ul = items => { const u = document.createElement('ul'); u.append(...items.map(f => line('li', f.text))); return u; };
  const more = (summary, items) => { const d = document.createElement('details'); d.append(line('summary', summary), ul(items)); return d; };
  const old = found.filter(f => f.old);
  const top = turns.length ? found.filter(f => !f.old) : old; // before any change, what is already there is the answer
  box.replaceChildren(line('b', top.length ? `⚠️ ${top.length} to look at` : '✅ Layout is fine'));
  if (top.length) box.append(ul(top.slice(0, 5)));
  if (top.length > 5) box.append(more(`${top.length - 5} more`, top.slice(5)));
  if (turns.length && old.length) box.append(more(`${old.length} from before your change`, old));
  box.hidden = false;
}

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
    if (!t.auto) bubble('me', t.request);
    bubble('ai', t.auto ? `🔧 ${t.reply}` : t.reply);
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

// One AI answer: asks, previews it, and returns it as a turn. Returns null when another element was picked meanwhile.
async function answer(mine, request, found) {
  const { reply, ...change } = await AI.generate({
    system: PP.SYSTEM, content: PP.aiContent(cap, turns, request, shotB64, found), signal: mine.signal
  });
  if (abort !== mine) return null;
  const shown = await toPage({ type: 'pp:preview', change });
  if (abort !== mine) return null;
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
  return { request, reply, change, hidden: hidden.join('; '), auto: !!found, gone: !!shown.gone };
}

const fresh = found => found.filter(f => !f.old).map(f => f.text);

// Checks the layout after a change and lets the AI repair it, once. The repair is its own turn, so Undo
// takes back only the repair. It is kept only if it really leaves fewer problems.
async function autoFix(mine) {
  const check = async () => (await toPage({ type: 'pp:check' })).found;
  let found = await check();
  if (!found || abort !== mine) return;
  // What the last repair left alone is there on purpose: asking again would only cost money.
  if (fresh(found).some(t => !leftAlone.has(t))) {
    say('Fixing layout…');
    const oldBefore = before;
    const turn = await answer(mine, '', fresh(found));
    if (!turn) return;
    if (turn.gone) throw new Error(GONE);
    const after = await check();
    if (abort !== mine) return;
    if (after && fresh(after).length < fresh(found).length) {
      turns.push(turn);
      found = after;
    } else {
      before = oldBefore;
      await toPage({ type: 'pp:preview', change: PP.current(turns) });
      if (abort !== mine) return;
    }
    leftAlone = new Set(fresh(found));
  }
  return found;
}

async function send() {
  const request = $('#request').value.trim();
  if (!cap || !request || abort) return;
  const mine = abort = new AbortController();
  refreshConn();
  render(request);
  say('Thinking…');
  let found, problem = '';
  try {
    const turn = await answer(mine, request);
    if (!turn) return;
    turns.push(turn);
    $('#request').value = '';
    render();
    if (turn.gone) problem = GONE;
    else {
      try { found = await autoFix(mine); }
      catch (e) {
        if (abort !== mine) return;
        problem = `Layout not fixed. ${e.message}`; // the change itself is fine and stays
        await toPage({ type: 'pp:preview', change: PP.current(turns) });
      }
    }
  } catch (e) {
    if (abort !== mine) return;
    problem = e.message; // the request stays in the box, ready to retry
  }
  if (abort !== mine) return;
  abort = null;
  say(problem);
  refreshConn();
  render();
  if (found) showFound(found);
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
  leftAlone = new Set();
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
  setTimeout(() => { $('#copy').textContent = 'Copy'; }, 1500);
});

/* ─── send to the coding agent, through the helper it runs ─── */
const HELPER = 'http://127.0.0.1:7391';
async function helper(route, body = {}) {
  let res;
  try { res = await fetch(HELPER + route, { method: 'POST', body: JSON.stringify(body) }); }
  catch { throw new Error('Not connected. Open Claude Code or Cursor first.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Not sent. ${data.error || res.status}`);
  return data;
}

let polling = null;
async function refreshSent() {
  clearTimeout(polling);
  let changes;
  try { ({ changes } = await helper('/list')); } catch { changes = null; }
  if (changes) {
    const waiting = changes.filter(c => c.status === 'waiting'), done = changes.filter(c => c.status === 'done').slice(-3);
    const ul = document.createElement('ul');
    ul.append(...waiting.map(c => line('li', `⏳ ${c.title}`)), ...done.reverse().map(c => line('li', `✅ ${c.title}${c.summary ? ` · ${c.summary}` : ''}`)));
    $('#sent').replaceChildren(line('b', waiting.length ? 'Now type "apply pinpoint" in Claude Code' : 'Sent changes'), ul);
    $('#sent').hidden = !ul.children.length;
  }
  // Keep looking only while something can still change.
  if (!changes ? !$('#sent').hidden : changes.some(c => c.status === 'waiting')) polling = setTimeout(refreshSent, 3000);
}
refreshSent();

$('#send').addEventListener('click', async () => {
  const mine = abort = new AbortController(); // nothing else may change the preview meanwhile
  refreshConn();
  buttons();
  const title = turns.filter(t => !t.auto).map(t => t.request).join(', ');
  try {
    await helper('/add', { title, page: cap.page, prompt: $('#out').textContent });
  } catch (e) {
    if (abort !== mine) return;
    abort = null;
    refreshConn();
    buttons();
    return say(e.message); // the chat stays, so Copy still works
  }
  refreshSent();
  if (abort !== mine) return;
  // From here on the page shows the real code again, and the agent is about to change it: start over.
  await toPage({ type: 'pp:clear' });
  if (abort !== mine) return;
  abort = null;
  cap = null;
  turns = [];
  $('#main').hidden = $('#result').hidden = true;
  $('#empty').hidden = false;
  refreshConn();
  buttons();
});
