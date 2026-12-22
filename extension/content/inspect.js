// Isolated-world content script: hover highlight, click-to-capture, sends element data to the side panel.
// Selector/capture logic is ported from the IBM Ideathon prototype (script.js).
(() => {
  if (window.__pinpoint) return;
  window.__pinpoint = true;

  const KEY = 'pp_inspect';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let on = false, hostEl, box, badge;

  /* ─── selector (unique CSS path) ─── */
  const labelOf = el =>
    el.localName + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 3).map(c => '.' + c).join('');

  function segOf(el, forceNth) {
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1)
      return { s: el.localName + '#' + CSS.escape(el.id), stop: true };
    let s = el.localName + [...el.classList].slice(0, 2).map(c => '.' + CSS.escape(c)).join('');
    const p = el.parentElement;
    if (p) {
      const sibs = [...p.children].filter(x => x.localName === el.localName);
      if (sibs.length > 1) {
        let need = forceNth;
        if (!need) { try { need = p.querySelectorAll(':scope > ' + s).length > 1; } catch { need = true; } }
        if (need) s += `:nth-of-type(${sibs.indexOf(el) + 1})`;
      }
    }
    return { s, stop: false };
  }
  function buildPath(el, forceNth) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      const { s, stop } = segOf(n, forceNth);
      parts.unshift(s);
      if (stop) break;
    }
    return parts;
  }
  function selectorOf(el) {
    const unique = p => { try { return document.querySelectorAll(p.join(' > ')).length === 1; } catch { return false; } };
    let parts = buildPath(el, false);
    if (!unique(parts)) parts = buildPath(el, true);
    if (parts.length > 1 && parts[0] === 'body' && unique(parts.slice(1))) parts = parts.slice(1);
    return parts.join(' > ');
  }

  /* ─── element data ─── */
  const SKIP = new Set(['normal', 'none', 'auto', '0px', 'transparent', '0px 0px', 'rgba(0, 0, 0, 0)']);
  function computedTokens(el) {
    const cs = getComputedStyle(el), o = {};
    const add = (k, v) => { if (v && !SKIP.has(v)) o[k] = v; };
    ['display', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align',
     'color', 'background-color', 'margin', 'padding', 'border-radius', 'box-shadow'].forEach(p => add(p, cs.getPropertyValue(p)));
    if (cs.position !== 'static') add('position', cs.position);
    if (cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0)
      add('border', `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`);
    return o;
  }
  // Never send what the user typed: strip form values before the HTML leaves the page.
  function snippet(el) {
    const c = el.cloneNode(true);
    [c, ...c.querySelectorAll('input,textarea,script')].forEach(n => {
      if (n.localName === 'script') n.remove();
      else if (n.localName === 'input' || n.localName === 'textarea') { n.removeAttribute('value'); if (n.localName === 'textarea') n.textContent = ''; }
    });
    let h = c.outerHTML.replace(/\s*\n\s*/g, '\n').trim();
    if (h.length > 900) { h = h.slice(0, 900); h = h.slice(0, h.lastIndexOf('>') + 1) + '\n<!-- …truncated -->'; }
    return h;
  }
  function readHint(el) {
    el.setAttribute('data-pp-target', '');
    document.dispatchEvent(new CustomEvent('pinpoint:hint'));
    let hint = {};
    try { hint = JSON.parse(el.getAttribute('data-pp-hint') || '{}'); } catch {}
    el.removeAttribute('data-pp-target');
    el.removeAttribute('data-pp-hint');
    return hint;
  }
  function capture(el, ev) {
    const r = el.getBoundingClientRect();
    const w = window.innerWidth;
    return {
      selector: selectorOf(el),
      label: labelOf(el),
      size: { w: Math.round(r.width), h: Math.round(r.height) },
      vp: { w, name: w <= 640 ? 'Mobile' : w <= 1024 ? 'Tablet' : 'Desktop' },
      html: snippet(el),
      computed: computedTokens(el),
      text: el.children.length === 0 ? el.textContent.trim().slice(0, 120) : null,
      hint: readHint(el),
      page: location.origin + location.pathname,
      // The screenshot crop is only reliable in the top frame (iframe offsets are unknown cross-origin).
      rect: window === top ? { x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio } : null
    };
  }

  /* ─── live preview: temporary changes on the captured element only ─── */
  let target = null; // { el, style: original style attribute, text: original text, before: {prop: value} }
  let last = null;   // change currently shown, so a cancelled pick can bring it back

  // Text is only previewed when it is one plain text node: replacing anything else can break React.
  const textNode = el => (el.childNodes.length === 1 && el.firstChild.nodeType === 3 ? el.firstChild : null);
  // The values come from an AI that read page content, so nothing that could load a URL gets through.
  const safe = (p, v) => !/url\(|image-set\(|src\(|\\/i.test(v) && CSS.supports(p, v);

  function restore() {
    if (!target) return;
    const { el, style, text } = target, n = textNode(el);
    if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
    if (n && text !== null && n.nodeValue !== text) n.nodeValue = text;
  }
  // `change` is always the complete set, so every call starts again from the original element.
  function preview(change) {
    if (!target?.el.isConnected) return { gone: true };
    restore();
    last = change;
    const { el, before } = target, cs = getComputedStyle(el);
    const styles = change.styles.filter(s => safe(s.property, s.value));
    for (const s of styles) before[s.property] ??= cs.getPropertyValue(s.property);
    for (const s of styles) el.style.setProperty(s.property, s.value, 'important');
    const n = textNode(el), textShown = change.text === null || !!n;
    if (n && change.text !== null) n.nodeValue = change.text;
    return { styles, textShown, before: { ...before } };
  }
  function setTarget(el) {
    target = { el, style: el.getAttribute('style'), text: textNode(el)?.nodeValue ?? null, before: {} };
    last = null;
  }
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m.type === 'pp:preview') reply(preview(m.change));
    else if (m.type === 'pp:clear') { restore(); last = null; reply({}); }
  });

  /* ─── overlay ─── */
  function mount() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const sr = hostEl.attachShadow({ mode: 'closed' });
    sr.innerHTML = `<style>
      .b{position:fixed;border:2px solid #7c5cff;background:rgba(124,92,255,.14);border-radius:3px;transition:all .06s}
      .t{position:fixed;font:600 11px/1 system-ui,sans-serif;color:#fff;background:#7c5cff;padding:4px 6px;border-radius:4px;white-space:nowrap}
      [hidden]{display:none}</style><div class="b" hidden></div><div class="t" hidden></div>`;
    box = sr.querySelector('.b'); badge = sr.querySelector('.t');
    document.documentElement.appendChild(hostEl);
  }
  function show(el) {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    badge.textContent = `${labelOf(el)} · ${Math.round(r.width)}×${Math.round(r.height)}`;
    badge.style.left = clamp(r.left, 4, innerWidth - 220) + 'px';
    badge.style.top = (r.top > 26 ? r.top - 24 : r.bottom + 4) + 'px';
    box.hidden = badge.hidden = false;
  }
  const hide = () => { if (box) box.hidden = badge.hidden = true; };

  /* ─── events ─── */
  const onMove = e => { const el = e.target; if (el && el.nodeType === 1) show(el); };
  function onClick(e) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const data = capture(e.target, e);
    setTarget(e.target);
    hide();
    chrome.storage.local.set({ [KEY]: false });
    // Two frames so the highlight is gone before the side panel takes its screenshot.
    requestAnimationFrame(() => requestAnimationFrame(() =>
      chrome.runtime.sendMessage({ type: 'pp:captured', data })));
  }
  const onKey = e => { if (e.key === 'Escape') chrome.storage.local.set({ [KEY]: false }); };
  // Swallow the rest of the click sequence so links/buttons don't fire while inspecting.
  const swallow = e => { e.preventDefault(); e.stopPropagation(); };

  function setOn(v) {
    if (v === on) return;
    on = v;
    const m = on ? 'addEventListener' : 'removeEventListener';
    document[m]('mousemove', onMove, true);
    document[m]('click', onClick, true);
    document[m]('keydown', onKey, true);
    ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit'].forEach(t => document[m](t, swallow, true));
    if (on) { restore(); mount(); document.documentElement.style.cursor = 'crosshair'; }
    else { hide(); document.documentElement.style.cursor = ''; if (last) preview(last); }
  }

  chrome.storage.local.get(KEY, r => setOn(!!r[KEY]));
  chrome.storage.onChanged.addListener(c => { if (c[KEY]) setOn(!!c[KEY].newValue); });
})();
