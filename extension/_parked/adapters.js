// Runs in the TOP frame of builder sites only (Lovable, Bolt, v0). Puts text into the chat box.
// It never presses Send: the user reviews the prompt and sends it themselves.
(() => {
  if (window.__pinpointAdapter) return;
  window.__pinpointAdapter = true;

  // shortcut: selectors are unverified guesses, tried first; the heuristic below is the real fallback.
  // Upgrade to verified selectors once checked on real projects.
  const HOST_SELECTORS = {
    'lovable.dev': ['textarea#chatinput', 'textarea'],
    'bolt.new': ['textarea'],
    'v0.dev': ['textarea', '[contenteditable="true"]'],
    'v0.app': ['textarea', '[contenteditable="true"]']
  };
  const CANDIDATES = 'textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"]';

  const visible = el => {
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 12 && getComputedStyle(el).visibility !== 'hidden';
  };
  const usable = el => visible(el) && !el.disabled && !el.readOnly;

  function findInput() {
    const host = Object.keys(HOST_SELECTORS).find(h => location.hostname === h || location.hostname.endsWith('.' + h));
    for (const sel of host ? HOST_SELECTORS[host] : []) {
      const el = [...document.querySelectorAll(sel)].filter(usable).pop();
      if (el) return el;
    }
    // Chat boxes sit at the bottom of the screen: take the lowest visible input.
    return [...document.querySelectorAll(CANDIDATES)].filter(usable)
      .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || null;
  }

  // Appends (never replaces) so a draft the user already typed is kept.
  function fill(el, text) {
    el.focus();
    if (el.matches('textarea, input')) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      const old = el.value;
      // The native setter bypasses React's value tracking so the framework sees the change.
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, old + (old ? '\n\n' : '') + text);
      el.setSelectionRange(el.value.length, el.value.length);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const sel = getSelection(), range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    const prefix = el.textContent.trim() ? '\n\n' : '';
    if (!document.execCommand('insertText', false, prefix + text)) {
      el.textContent += prefix + text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m.type !== 'pp:fill') return;
    const el = findInput();
    if (!el) { reply({ ok: false, error: "Couldn't find the chat box on this page." }); return; }
    fill(el, m.text);
    reply({ ok: true });
  });
})();
