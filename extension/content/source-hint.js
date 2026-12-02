// Runs in the page's own JS world so it can see framework internals (React/Vue).
// The isolated content script marks the target with data-pp-target and fires an event;
// we answer by writing JSON to data-pp-hint on the same element.
(() => {
  const ATTR_PREFIXES = ['data-lov', 'data-component', 'data-source', 'data-v0', 'data-bolt', 'data-testid'];

  function reactHint(el) {
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    if (!key) return null;
    const out = { components: [] };
    for (let f = el[key]; f && out.components.length < 4; f = f.return) {
      if (!out.source && f._debugSource) {
        out.source = `${f._debugSource.fileName}:${f._debugSource.lineNumber}`;
      }
      const t = f.type;
      const name = typeof t === 'function' ? (t.displayName || t.name) : null;
      if (name) out.components.push(name);
    }
    return out;
  }

  function vueHint(el) {
    const c = el.__vueParentComponent;
    if (!c) return null;
    return { components: [c.type?.name || c.type?.__name].filter(Boolean), source: c.type?.__file };
  }

  function attrHints(el) {
    const found = {};
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 6; n = n.parentElement, i++) {
      for (const a of n.attributes) {
        if (ATTR_PREFIXES.some(p => a.name.startsWith(p)) && !(a.name in found)) {
          found[a.name] = a.value.slice(0, 200);
        }
      }
    }
    return found;
  }

  document.addEventListener('pinpoint:hint', () => {
    const el = document.querySelector('[data-pp-target]');
    if (!el) return;
    const hint = { ...(reactHint(el) || vueHint(el) || {}), attrs: attrHints(el) };
    el.setAttribute('data-pp-hint', JSON.stringify(hint));
  });
})();
