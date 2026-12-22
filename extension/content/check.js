// Layout check: measures the page with and without the previewed change and says what differs.
// Plain geometry, no AI. inspect.js decides when to measure; this file only measures and compares.
window.PPCheck = (() => {
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const pageRect = r => ({ l: r.left + scrollX, t: r.top + scrollY, r: r.right + scrollX, b: r.bottom + scrollY, w: r.width, h: r.height });
  const rectOf = el => pageRect(el.getBoundingClientRect());
  const px = n => `${Math.round(Math.abs(n))}px`;
  const changed = d => Math.abs(d) >= 1;

  function nameOf(el) {
    const t = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ');
    return t ? `"${t.length > 28 ? t.slice(0, 27) + '…' : t}"` : `the ${el.localName}${el.classList[0] ? '.' + el.classList[0] : ''}`;
  }

  // Text grouped by the block it belongs to. Preview spans (pp-…) come and go, so they never count as a block.
  function textBlocks(near) {
    const blocks = new Map(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
    while (walk.nextNode()) {
      const n = walk.currentNode;
      let b = n.parentElement;
      if (!n.nodeValue.trim() || !visible(b)) continue;
      range.selectNodeContents(n);
      const rects = [...range.getClientRects()].map(pageRect).filter(r => r.w > 1 && r.h > 1 && r.b > near.t && r.t < near.b);
      if (!rects.length) continue;
      while (b !== document.body && (/^pp-/.test(b.className) || getComputedStyle(b).display.startsWith('inline'))) {
        // An inline-block (a button, a badge) is its own block; plain inline text belongs to its paragraph.
        if (getComputedStyle(b).display !== 'inline' && !/^pp-/.test(b.className)) break;
        b = b.parentElement;
      }
      blocks.set(b, [...(blocks.get(b) || []), ...rects]);
    }
    return blocks;
  }

  // Space to the neighbour, sideways when they sit in one row, otherwise up/down.
  function gap(a, b) {
    const row = Math.min(a.b, b.b) - Math.max(a.t, b.t) > Math.min(a.h, b.h) / 2;
    return row ? { row, size: Math.max(b.l - a.r, a.l - b.r) } : { row, size: Math.max(b.t - a.b, a.t - b.b) };
  }

  function measure(el, edited = []) {
    const me = rectOf(el), m = { me, boxes: new Map(), gaps: {}, flags: new Map() };
    // shortcut: at most 5000 elements, raise it if huge pages miss something.
    for (const x of [...document.body.querySelectorAll('*')].slice(0, 5000)) {
      if (el.contains(x) || x.contains(el) || x.ownerSVGElement || !visible(x)) continue;
      const r = rectOf(x);
      if (r.w && r.h) m.boxes.set(x, r);
    }
    m.texts = textBlocks({ t: me.t - innerHeight, b: me.b + innerHeight });

    for (const [side, dir] of [['before', 'previousElementSibling'], ['after', 'nextElementSibling']]) {
      let s = el[dir];
      while (s && (!m.boxes.has(s) || /absolute|fixed/.test(getComputedStyle(s).position))) s = s[dir];
      if (s) m.gaps[side] = { el: s, ...gap(me, m.boxes.get(s)) };
    }

    const flag = (key, text) => m.flags.set(key, text);
    const cs = getComputedStyle(el), pad = s => parseFloat(cs['padding' + s]);
    if (changed(pad('Left') - pad('Right'))) flag('padX', `Uneven space inside it: ${px(pad('Left'))} on the left, ${px(pad('Right'))} on the right`);
    if (changed(pad('Top') - pad('Bottom'))) flag('padY', `Uneven space inside it: ${px(pad('Top'))} on top, ${px(pad('Bottom'))} at the bottom`);
    const { before, after } = m.gaps;
    if (before && after && before.row === after.row && changed(before.size - after.size))
      flag('gaps', `Uneven space around it: ${px(before.size)} to ${nameOf(before.el)}, ${px(after.size)} to ${nameOf(after.el)}`);

    for (const root of [el, ...edited]) {
      const box = root === el ? me : rectOf(root), whose = root === el ? 'the element' : nameOf(root);
      const inside = [...m.texts].filter(([b]) => root.contains(b)).flatMap(([, r]) => r);
      if (inside.some(r => r.l < box.l - 1 || r.r > box.r + 1 || r.t < box.t - r.h / 4 || r.b > box.b + r.h / 4)) flag(`out ${edited.indexOf(root)}`, `Text sticks out of ${whose}`);
      for (const x of [root, ...root.querySelectorAll('*')]) {
        const s = getComputedStyle(x), hides = v => v === 'hidden' || v === 'clip';
        if (!x.clientWidth || !visible(x) || !x.textContent.trim()) continue;
        if ((hides(s.overflowX) && x.scrollWidth > x.clientWidth + 1) || (hides(s.overflowY) && x.scrollHeight > x.clientHeight + 2)) { flag(`cut ${edited.indexOf(root)}`, `Some text inside ${whose} is cut off`); break; }
      }
    }
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p), r = rectOf(p), hides = v => v === 'hidden' || v === 'clip';
      if ((hides(s.overflowX) && (me.l < r.l - 1 || me.r > r.r + 1)) || (hides(s.overflowY) && (me.t < r.t - 1 || me.b > r.b + 1))) { flag('clip', 'Part of it is cut off by the box around it'); break; }
    }
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) flag('sideways', 'The page scrolls sideways');
    return m;
  }

  // Pairs of text blocks lying on top of each other.
  function collisions(m, el) {
    const list = [...m.texts], out = new Map(), ids = collisions.ids ||= new WeakMap();
    const id = x => ids.get(x) ?? (ids.set(x, (collisions.n = (collisions.n || 0) + 1)), collisions.n);
    const box = rs => ({ l: Math.min(...rs.map(r => r.l)), r: Math.max(...rs.map(r => r.r)), t: Math.min(...rs.map(r => r.t)), b: Math.max(...rs.map(r => r.b)) });
    const boxes = list.map(([, rs]) => box(rs));
    // Letters rarely fill their line box, so a small vertical overlap is normal.
    const hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > Math.min(a.h, b.h) / 4;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.l >= b.r || b.l >= a.r || a.t >= b.b || b.t >= a.b) continue;
      if (list[i][1].some(x => list[j][1].some(y => hit(x, y))))
        out.set(`${id(list[i][0])}-${id(list[j][0])}`, { text: `Text collides: ${nameOf(list[i][0])} and ${nameOf(list[j][0])}`, mine: el.contains(list[i][0]) || el.contains(list[j][0]) });
    }
    return out;
  }

  // Returns [{ text, old }]. old: it was already like that before the change.
  function compare(was, now, el, edited = []) {
    const found = [], moves = new Map(), shift = new Map();
    const hits = collisions(now, el), oldHits = collisions(was, el);
    for (const [k, h] of hits) if (!oldHits.has(k)) found.push({ text: h.text, old: false }); else if (h.mine) found.push({ text: h.text, old: true });
    for (const [k, text] of now.flags) found.push({ text, old: was.flags.has(k) });

    const say = (what, x) => moves.set(what, [...(moves.get(what) || []), x]);
    for (const [x, a] of was.boxes) {
      if (edited.some(e => e.contains(x))) continue;
      const b = now.boxes.get(x);
      if (!b) { say('Disappeared', x); continue; }
      const dx = b.l - a.l, dy = b.t - a.t, dw = b.w - a.w, dh = b.h - a.h;
      if (![dx, dy, dw, dh].some(changed)) continue;
      shift.set(x, { dx, dy });
      const up = shift.get(x.parentElement);
      // Only the outermost thing that moved: its contents simply came along.
      if (up && (!changed(up.dx - dx) && !changed(up.dy - dy) || changed(dw) || changed(dh))) continue;
      const parts = [];
      if (changed(dx)) parts.push(`${px(dx)} ${dx > 0 ? 'right' : 'left'}`);
      if (changed(dy)) parts.push(`${px(dy)} ${dy > 0 ? 'down' : 'up'}`);
      if (parts.length) say(`Moved ${parts.join(' and ')}`, x);
      if (changed(dw)) say(`Got ${px(dw)} ${dw > 0 ? 'wider' : 'narrower'}`, x);
      if (changed(dh)) say(`Got ${px(dh)} ${dh > 0 ? 'taller' : 'shorter'}`, x);
    }
    for (const [what, xs] of moves) found.push({ text: `${what}: ${xs.slice(0, 3).map(nameOf).join(', ')}${xs.length > 3 ? ` and ${xs.length - 3} more` : ''}`, old: false });

    for (const side of ['before', 'after']) {
      const a = was.gaps[side], b = now.gaps[side];
      if (a && b && a.el === b.el && changed(a.size - b.size)) found.push({ text: `Space to ${nameOf(b.el)} changed: ${px(a.size)} → ${px(b.size)}`, old: false });
    }
    return found.sort((a, b) => a.old - b.old);
  }

  return { measure, compare };
})();
