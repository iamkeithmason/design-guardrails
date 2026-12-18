/**
 * What runs inside the page. `measurePage` is passed to Playwright's
 * page.evaluate, so it must be self-contained: no imports, no closures over
 * module scope. It returns plain data; lib/classify.mjs decides what is wrong.
 *
 * Tokens are read from the page's own stylesheets and resolved with probe
 * elements at the current viewport width, so a fluid token such as
 * clamp(1rem, 2vw, 2rem) is compared at the pixel value it renders here.
 */

export function measurePage(opts) {
  const { tokens, typeStyles, icons } = opts;
  const a11y = opts.accessibility || null;
  const CONTROLS = 'input:not([type=hidden]):not([type=range]):not([type=color]):not([type=file]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=checkbox], [role=radio], [role=switch]';
  const TARGETS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [tabindex]:not([tabindex="-1"])';
  const out = {
    tokens: {}, typeStyles: {}, colour: {}, type: {}, space: {}, radius: {}, duration: {}, easing: {}, icons: {},
    shadow: {}, zIndex: {}, border: {}, opacity: {}, gradient: {}, contrast: {}, nonText: {}, target: [], thirdParty: 0, errors: [],
  };
  const tpSel = (opts.thirdParty || []).join(', ');
  out.thirdParty = tpSel ? document.querySelectorAll(tpSel).length : 0;

  // Any CSS colour (oklch, color-mix, none components...) as the browser
  // paints it: [r, g, b, a] in sRGB, read back from a one-pixel canvas.
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgbaCache = new Map();
  const rgba = (c) => {
    if (rgbaCache.has(c)) return rgbaCache.get(c);
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = 'rgba(0, 0, 0, 0)';
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const v = [d[0], d[1], d[2], +(d[3] / 255).toFixed(3)];
    rgbaCache.set(c, v);
    return v;
  };
  // Backgrounds behind an element, nearest first, down to the first opaque
  // one; `image` when a background image or gradient is in the way.
  const behind = (start) => {
    const bgs = [];
    for (let a = start; a && a.nodeType === 1; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.backgroundImage && s.backgroundImage !== 'none') return { bgs, image: true };
      const b = rgba(s.backgroundColor);
      if (b[3] > 0) { bgs.push(b); if (b[3] >= 1) break; }
    }
    return { bgs, image: false };
  };
  const rootScheme = getComputedStyle(document.documentElement).colorScheme || '';
  out.canvas = /dark/.test(rootScheme) && matchMedia('(prefers-color-scheme: dark)').matches ? [18, 18, 18, 1] : [255, 255, 255, 1];
  const exempt = (el) => el.closest('[aria-hidden="true"], [inert], [aria-disabled="true"]') || el.matches(':disabled') || !!el.closest('fieldset:disabled');
  const add = (map, key, ex) => { const e = map[key] || (map[key] = [0, ex]); e[0]++; };
  const label = (el) => {
    if (!el || !el.tagName) return '?';
    const c = (el.getAttribute('class') || '').trim();
    return el.tagName.toLowerCase() + (c ? '.' + c.split(/\s+/)[0] : '');
  };
  const px = (v) => (+parseFloat(v).toFixed(2)) + 'px';

  // 1. Every custom property defined anywhere in the page's own stylesheets.
  const names = new Set();
  const walk = (rules) => {
    for (const r of rules) {
      if (r.style) for (let i = 0; i < r.style.length; i++) if (r.style[i].startsWith('--')) names.add(r.style[i]);
      if (r.cssRules) walk(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try { walk(sheet.cssRules); } catch { out.errors.push('could not read a cross-origin stylesheet: ' + sheet.href); }
  }

  // 2. Resolve each token family with a probe. A name belongs to a family when
  // it starts with one of the family's prefixes.
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  // transition-property: none, or a probe that has just resolved a duration
  // token would animate every later value and read it at the transition's start.
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;transition-property:none;';
  document.body.appendChild(probe);
  const resolve = (prop, value) => { probe.style.setProperty(prop, ''); probe.style.setProperty(prop, value); return getComputedStyle(probe).getPropertyValue(prop).trim(); };
  const families = {
    colour: ['color', (v) => v],
    space: ['width', (v) => v],
    radius: ['border-top-left-radius', (v) => v],
    duration: ['transition-duration', (v) => v],
    easing: ['transition-timing-function', (v) => v],
    shadow: ['box-shadow', (v) => v],
    zIndex: ['z-index', (v) => v],
    border: ['border-top-width', (v) => v],
    opacity: ['opacity', (v) => v],
    gradient: ['background-image', (v) => v],
  };
  probe.style.borderTopStyle = 'solid';
  const emSpace = {};
  for (const [family, [prop]] of Object.entries(families)) {
    const spec = tokens[family];
    out.tokens[family] = {};
    if (!spec) continue;
    for (const name of names) {
      if (!spec.prefix.some((p) => name.startsWith(p))) continue;
      const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      if (!raw) continue;
      if (family === 'colour') {
        // Only names whose value is a colour: resolve against two different
        // fallbacks; a non-colour value leaves the fallback in place.
        probe.style.color = 'rgb(1, 2, 3)';
        const a = resolve('color', `var(${name})`);
        probe.style.color = 'rgb(4, 5, 6)';
        const b = resolve('color', `var(${name})`);
        if (a === b) out.tokens.colour[name] = a;
        continue;
      }
      const value = resolve(prop, `var(${name})`);
      if (value && value !== 'auto' && value !== 'none') out.tokens[family][name] = value;
      // An em token (--sp-1em: 1em) is a multiple of each element's own font
      // size, not the probe's: keep its factor and resolve it where it is used.
      if (family === 'space' && /^[\d.]+em$/.test(raw)) emSpace[name] = parseFloat(raw);
    }
  }

  // 2b. Tokens redefined inside a component (.card { --mid: ... }) are tokens
  // too, in that scope. Resolve them inside an element the rule matches, so
  // media queries and themes apply as they do on the page.
  const VOID = /^(input|img|br|hr|svg|textarea|select|video|audio|iframe|canvas|area|col|embed|source|track|wbr|meta|link|option|script|style)$/i;
  const scopes = [];
  const walkScoped = (rules) => {
    for (const r of rules) {
      const sel = r.selectorText && r.selectorText.trim();
      if (sel && r.style && sel !== ':root' && sel !== 'html') {
        const ns = [];
        for (let i = 0; i < r.style.length; i++) if (r.style[i].startsWith('--')) ns.push(r.style[i]);
        if (ns.length) scopes.push([sel, ns]);
      }
      if (r.cssRules) walkScoped(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) { try { walkScoped(sheet.cssRules); } catch {} }
  for (const [sel, ns] of scopes) {
    let els = [];
    try { els = [...document.querySelectorAll(sel)].filter((e) => !VOID.test(e.tagName) && e !== probe).slice(0, 3); } catch { continue; }
    for (const host of els) {
      const p2 = document.createElement('div');
      p2.style.cssText = probe.style.cssText;
      host.appendChild(p2);
      const res2 = (prop, value) => { p2.style.setProperty(prop, ''); p2.style.setProperty(prop, value); return getComputedStyle(p2).getPropertyValue(prop).trim(); };
      for (const [family, [prop]] of Object.entries(families)) {
        const spec = tokens[family];
        if (!spec) continue;
        for (const name of ns) {
          if (!spec.prefix.some((p) => name.startsWith(p))) continue;
          const id = `${name} in ${sel}`;
          if (family === 'colour') {
            p2.style.color = 'rgb(1, 2, 3)';
            const a = res2('color', `var(${name})`);
            p2.style.color = 'rgb(4, 5, 6)';
            const b = res2('color', `var(${name})`);
            if (a === b && !Object.values(out.tokens.colour).includes(a)) out.tokens.colour[id] = a;
            continue;
          }
          const value = res2(prop, `var(${name})`);
          if (value && value !== 'auto' && value !== 'none' && !Object.values(out.tokens[family]).includes(value)) out.tokens[family][id] = value;
        }
      }
      p2.remove();
    }
  }
  // A shadow token's layers: a shadow made of them (var(--ring), var(--shadow))
  // is on-token, and the colours inside them are the token's, not loose ones.
  const layersOf = (v) => v.split(/,(?![^(]*\))/).map((x) => x.trim()).filter(Boolean);
  const tokenLayers = new Set(Object.values(out.tokens.shadow || {}).flatMap(layersOf));

  // 3. Named type styles: either a class to probe, or explicit values.
  for (const [name, style] of Object.entries(typeStyles || {})) {
    const el = document.createElement('span');
    el.textContent = 'Hg';
    if (typeof style === 'string') el.className = style.replace(/^\./, '').split('.').join(' ');
    else {
      const v = (x) => (typeof x === 'string' && x.startsWith('--') ? `var(${x})` : String(x));
      // A font shorthand token (--t-body: 400 15px/22px var(--body)) sets the
      // whole style; the fields after it can still override a part.
      if (style.font) el.style.font = v(style.font);
      if (style.family) el.style.fontFamily = v(style.family);
      if (style.weight) el.style.fontWeight = v(style.weight);
      if (style.size) el.style.fontSize = v(style.size);
      if (style.lineHeight) el.style.lineHeight = v(style.lineHeight);
      if (style.tracking) el.style.letterSpacing = v(style.tracking);
      if (style.case === 'upper') el.style.textTransform = 'uppercase';
      if (style.style) el.style.fontStyle = style.style;
    }
    el.style.display = 'block';
    probe.appendChild(el);
    const cs = getComputedStyle(el);
    out.typeStyles[name] = { key: typeKey(cs), size: parseFloat(cs.fontSize), lineHeight: cs.lineHeight === 'normal' ? parseFloat(cs.fontSize) * 1.2 : parseFloat(cs.lineHeight) };
    el.remove();
  }

  function typeKey(cs) {
    return [
      cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      cs.fontWeight,
      cs.fontStyle === 'italic' ? 'italic' : 'normal',
      px(cs.fontSize),
      cs.lineHeight === 'normal' ? 'normal' : px(cs.lineHeight),
      cs.letterSpacing === 'normal' ? '0' : px(cs.letterSpacing),
      cs.textTransform === 'uppercase' ? 'upper' : 'none',
    ].join(' / ');
  }

  // 4. Every visible element and its ::before and ::after.
  const iconSet = new Set(icons && icons.match ? document.querySelectorAll(icons.match) : []);
  const ignoreIcon = (el) => (icons && icons.ignore || []).some((s) => el.closest(s));
  const paints = (cs, where) => {
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') add(out.colour, cs.backgroundColor, where + ' background');
    for (const s of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none') { add(out.colour, cs['border' + s + 'Color'], where + ' border'); break; }
    }
    for (const prop of ['boxShadow', 'textShadow']) {
      if (cs[prop] === 'none') continue;
      for (const layer of layersOf(cs[prop])) {
        if (tokenLayers.has(layer)) continue;
        for (const m of layer.matchAll(/(rgba?\([^)]*\)|color\(srgb [^)]*\))/g)) add(out.colour, m[1], where + ' shadow');
      }
    }
  };
  // An auto margin comes back from getComputedStyle as the pixels it used;
  // the Typed OM still says auto.
  const typed = (el, p) => { try { return el && el.computedStyleMap ? String(el.computedStyleMap().get(p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()))) : null; } catch { return null; } };
  const boxes = (cs, where, el) => {
    for (const p of ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'rowGap', 'columnGap']) {
      const v = cs[p];
      if (!v || v === 'normal' || v === 'auto' || parseFloat(v) === 0) continue;
      if (p.startsWith('margin') && typed(el, p) === 'auto') continue;
      const n = Math.abs(parseFloat(v));
      const fs = parseFloat(cs.fontSize);
      for (const [name, f] of Object.entries(emSpace)) {
        if (Math.abs(f * fs - n) < 0.05) out.tokens.space[`${name} at ${+fs.toFixed(2)}px`] = px(f * fs);
      }
      add(out.space, px(n), `${where} ${p}`);
    }
    for (const c of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']) {
      const v = cs['border' + c + 'Radius'];
      if (v && parseFloat(v) !== 0) add(out.radius, v.includes('%') ? v : px(v.split(' ')[0]), `${where} radius`);
    }
  };
  const FORM = /^(input|select|textarea|button)$/;
  const depth = (cs, where, el) => {
    if (cs.boxShadow && cs.boxShadow !== 'none') add(out.shadow, cs.boxShadow, where);
    if (el && cs.zIndex && cs.zIndex !== 'auto') add(out.zIndex, cs.zIndex, where);
    const sides = new Set();
    for (const s of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = parseFloat(cs['border' + s + 'Width']);
      const st = cs['border' + s + 'Style'];
      if (!(w > 0) || st === 'none' || st === 'hidden') continue;
      // An unstyled form control keeps the browser's inset or outset border.
      if (el && FORM.test(el.tagName.toLowerCase()) && (st === 'inset' || st === 'outset')) continue;
      sides.add(`${px(w)} ${st}`);
    }
    for (const k of sides) add(out.border, k, where);
    if (cs.opacity !== '1') add(out.opacity, cs.opacity, where);
    if (cs.backgroundImage && cs.backgroundImage.includes('gradient(')) {
      add(out.gradient, cs.backgroundImage, where);
      for (const m of cs.backgroundImage.matchAll(/(rgba?\([^)]*\)|color\(srgb [^)]*\))/g)) add(out.colour, m[1], where + ' gradient');
    }
  };
  const motion = (cs, where) => {
    const durations = cs.transitionDuration.split(',').concat(cs.animationName !== 'none' ? cs.animationDuration.split(',') : []);
    for (const d of durations.map((s) => s.trim())) if (d && parseFloat(d) !== 0) add(out.duration, d, where);
    const hasTransition = cs.transitionDuration.split(',').some((d) => parseFloat(d) !== 0);
    // Split timing functions on commas outside brackets.
    const split = (s) => s.match(/[^,(]+(\([^)]*\))?/g).map((x) => x.trim()).filter(Boolean);
    if (hasTransition) for (const e of split(cs.transitionTimingFunction)) add(out.easing, e, where);
    if (cs.animationName !== 'none') for (const e of split(cs.animationTimingFunction)) add(out.easing, e, where);
  };

  for (const el of document.querySelectorAll('body *')) {
    if (el === probe || probe.contains(el)) continue;
    if (tpSel && el.closest(tpSel)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const where = label(el);

    if (iconSet.has(el) && !ignoreIcon(el)) {
      const box = (icons.box && el.closest(icons.box)) || el.parentElement;
      const br = box.getBoundingClientRect();
      let ink = null;
      if (el instanceof SVGSVGElement && el.viewBox && el.viewBox.baseVal && el.viewBox.baseVal.width) {
        try {
          const vb = el.viewBox.baseVal;
          const bb = el.getBBox();
          ink = +Math.max(bb.width / vb.width, bb.height / vb.height).toFixed(2);
        } catch { ink = null; }
      }
      // An icon alone in its control (no text beside it) has no line box to
      // match: only its size is judged; the control is a tap target.
      const alone = !(box.textContent || '').replace(el.textContent || '', '').trim();
      const key = `${where} ${px(r.width)}×${px(r.height)} in ${px(br.height)}${alone ? ' alone' : ''}`;
      const e = out.icons[key] || (out.icons[key] = { n: 0, ex: where, w: r.width, h: r.height, box: br.height, ink, alone });
      e.n++;
      if (ink != null && (e.ink == null || ink < e.ink)) e.ink = ink;
    }

    if (el instanceof SVGElement) {
      if (el.tagName.toLowerCase() === 'svg') {
        // 1.4.11: an icon that carries meaning needs 3:1 against its background.
        const meaningful = !exempt(el) && (el.getAttribute('role') === 'img' || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.querySelector('title'));
        if (a11y && a11y.nonText && meaningful) {
          const shape = el.querySelector('path, circle, rect, line, polyline, polygon, ellipse');
          if (shape) {
            const ss = getComputedStyle(shape);
            const paint = ss.fill && ss.fill !== 'none' && !ss.fill.startsWith('url(') ? ss.fill : ss.stroke;
            if (paint && paint !== 'none') {
              const { bgs, image } = behind(el.parentElement);
              if (!image) {
                const d = { border: rgba(paint), fill: null, bgs };
                const k = JSON.stringify(d);
                const e = out.nonText[k] || (out.nonText[k] = [0, where + ' icon', d]);
                e[0]++;
              }
            }
          }
        }
        continue;
      }
      for (const p of ['fill', 'stroke']) {
        const v = cs[p];
        if (v && v !== 'none' && !v.startsWith('url(')) add(out.colour, v, label(el.ownerSVGElement && el.ownerSVGElement.parentElement) + ' svg ' + p);
      }
      continue;
    }
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (own) {
      add(out.colour, cs.color, where + ' text');
      add(out.type, typeKey(cs), where);
      if (a11y && a11y.contrast && !exempt(el)) {
        const { bgs, image } = behind(el);
        const d = { fg: rgba(cs.color), bgs, image, size: parseFloat(cs.fontSize), weight: +cs.fontWeight };
        const k = JSON.stringify(d);
        const e = out.contrast[k] || (out.contrast[k] = [0, where + ' text', d]);
        e[0]++;
      }
    }
    if (a11y && a11y.nonText && !exempt(el) && el.matches(CONTROLS) && (!/^(checkbox|radio)$/.test(el.type) || cs.appearance === 'none')) {
      let border = null;
      for (const s of ['Top', 'Right', 'Bottom', 'Left']) {
        if (parseFloat(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none') { border = rgba(cs['border' + s + 'Color']); break; }
      }
      const fill = rgba(cs.backgroundColor);
      const { bgs, image } = behind(el.parentElement);
      if (!image) {
        const d = { border, fill: fill[3] > 0 ? fill : null, bgs };
        const k = JSON.stringify(d);
        const e = out.nonText[k] || (out.nonText[k] = [0, where + ' boundary', d]);
        e[0]++;
      }
    }
    paints(cs, where);
    boxes(cs, where, el);
    depth(cs, where, el);
    motion(cs, where);
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content === 'none' || ps.content === 'normal' || ps.display === 'none') continue;
      if (ps.content !== '""' && ps.content !== "''") add(out.colour, ps.color, where + pseudo + ' text');
      paints(ps, where + pseudo);
      boxes(ps, where + pseudo);
      depth(ps, where + pseudo, null);
      motion(ps, where + pseudo);
    }
  }

  // 2.5.8: every target's box, in page coordinates, for the spacing test.
  if (a11y && a11y.targetSize) {
    for (const el of document.querySelectorAll(TARGETS)) {
      if (tpSel && el.closest(tpSel)) continue;
      if (exempt(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      // A native checkbox or radio is sized by the browser (the user agent exception).
      if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type) && cs.appearance !== 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      let inline = false;
      if (cs.display === 'inline') {
        let block = el.parentElement;
        while (block && getComputedStyle(block).display === 'inline') block = block.parentElement;
        inline = !!block && block.textContent.trim().length > el.textContent.trim().length + 1;
      }
      out.target.push({ where: label(el), x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, inline });
    }
  }
  probe.remove();
  return out;
}



/**
 * The reduced motion pass, run twice 300ms apart with the preference set to
 * reduce: what is animating, and where each element's box and opacity sit. A
 * change between the two samples is motion that ignored the preference,
 * including motion a script drives frame by frame.
 */
export function sampleMotion() {
  const label = (el) => {
    const c = (el.getAttribute('class') || '').trim();
    return el.tagName.toLowerCase() + (c ? '.' + c.split(/\s+/)[0] : '');
  };
  const boxes = {};
  let i = 0;
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) { i++; continue; }
    const cs = getComputedStyle(el);
    boxes[i++] = [label(el), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), cs.opacity, cs.transform];
  }
  const running = document.getAnimations()
    .filter((a) => a.playState === 'running')
    .map((a) => {
      const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
      const target = a.effect && a.effect.target;
      return `${target ? label(target) : '?'} ${a.animationName || a.transitionProperty || 'script'} ${t.duration}ms${t.iterations === Infinity ? ' infinite' : ''}`;
    });
  return { boxes, running };
}

/**
 * Layout at rest: does the page scroll sideways (1.4.10), and which boxes cut
 * their own text off with overflow hidden or clip. Run once as rendered, then
 * again with the WCAG text-spacing stylesheet (1.4.12) and with text at 200%
 * (1.4.4). Self-contained for page.evaluate.
 */
export function layoutCheck(opts) {
  const tpSel = (opts.thirdParty || []).join(', ');
  const label = (el) => {
    const c = (el.getAttribute('class') || '').trim();
    return el.tagName.toLowerCase() + (c ? '.' + c.split(/\s+/)[0] : '');
  };
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const out = { overflow: Math.max(0, Math.round(doc.scrollWidth - vw)), offenders: [], clips: [] };
  const CLIPS = /^(hidden|clip)$/;
  const scrolls = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (a.matches('table, [role=grid], [data-guardrails-scroll]')) return true;
      const s = getComputedStyle(a);
      if (/^(auto|scroll|hidden|clip)$/.test(s.overflowX)) return true;
      if (s.position === 'fixed') return true;
    }
    return false;
  };
  const wide = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (tpSel && el.closest(tpSel)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    if (el.closest('[inert], [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;

    if (out.overflow > 0 && r.right > vw + 1 && !el.matches('table, [role=grid]') && !scrolls(el)) wide.add(el);

    const clipX = CLIPS.test(cs.overflowX);
    const clipY = CLIPS.test(cs.overflowY);
    if (!clipX && !clipY) continue;
    if (r.width <= 2 || r.height <= 2) continue; // visually hidden text
    const bl = parseFloat(cs.borderLeftWidth), br = parseFloat(cs.borderRightWidth);
    const bt = parseFloat(cs.borderTopWidth), bb = parseFloat(cs.borderBottomWidth);
    const box = { left: r.left + bl, right: r.right - br, top: r.top + bt, bottom: r.bottom - bb };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let clipped = false;
    for (let n = walker.nextNode(), i = 0; n && i < 200 && !clipped; n = walker.nextNode(), i++) {
      if (!n.textContent.trim()) continue;
      const host = n.parentElement;
      if (!host || getComputedStyle(host).visibility === 'hidden') continue;
      // Text inside a nested scroll container scrolls; it is not lost.
      let nested = false;
      for (let a = host; a && a !== el; a = a.parentElement) if (/^(auto|scroll)$/.test(getComputedStyle(a).overflowX) || /^(auto|scroll)$/.test(getComputedStyle(a).overflowY)) { nested = true; break; }
      if (nested) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const t of range.getClientRects()) {
        if (t.width < 1 || t.height < 1) continue;
        if ((clipX && (t.right > box.right + 1 || t.left < box.left - 1)) || (clipY && (t.bottom > box.bottom + 1 || t.top < box.top - 1))) { clipped = true; break; }
      }
    }
    if (!clipped) continue;
    const truncated = cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none');
    const full = el.hasAttribute('title') || el.hasAttribute('aria-label') || !!el.closest('[title]');
    if (truncated && full) continue;
    out.clips.push({ where: label(el), truncated });
  }
  // Report the outermost box that reaches past the edge, not each child.
  out.offenders = [...wide].filter((el) => !wide.has(el.parentElement)).slice(0, 10).map((el) => `${label(el)} reaches ${Math.round(el.getBoundingClientRect().right)}px`);
  return out;
}

/** Before the keyboard walk: what each focusable looks like unfocused. */
export function focusPrepare(opts) {
  const tpSel = (opts.thirdParty || []).join(', ');
  // Only what can be seen: an outline's offset or colour means nothing while
  // its style is none, and a border's colour nothing at zero width.
  const snap = (el, pseudo) => {
    const s = getComputedStyle(el, pseudo || null);
    if (pseudo && (s.content === 'none' || s.content === 'normal')) return '';
    const outline = s.outlineStyle === 'none' || !(parseFloat(s.outlineWidth) > 0) ? 'none' : [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join(' ');
    const border = ['Top', 'Right', 'Bottom', 'Left'].map((d) => (parseFloat(s['border' + d + 'Width']) > 0 && s['border' + d + 'Style'] !== 'none' ? [s['border' + d + 'Width'], s['border' + d + 'Style'], s['border' + d + 'Color']].join(' ') : '-')).join(',');
    return [outline, border, s.boxShadow, s.backgroundColor, s.backgroundImage, s.color, s.textDecorationLine, s.textDecorationThickness, s.opacity, s.transform].join('|');
  };
  const look = (el) => [snap(el), snap(el, '::before'), snap(el, '::after'), el.parentElement ? snap(el.parentElement) : ''].join('#');
  window.__grFocus = { look, snap, tpSel, before: new Map() };
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable=true]')) {
    window.__grFocus.before.set(el, look(el));
  }
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  // A start marker, so the first Tab lands on the first focusable in the page
  // (or, with `fromEnd`, Shift+Tab on the last).
  const m = document.createElement('span');
  m.tabIndex = -1;
  m.id = '__gr-start';
  if (opts.fromEnd) document.body.append(m); else document.body.prepend(m);
  m.focus({ preventScroll: true });
  scrollTo({ top: opts.fromEnd ? document.documentElement.scrollHeight : 0, behavior: 'instant' });
}

/** After each Tab: did the focused element change how it looks, and is it covered? */
export function focusSample() {
  const start = document.getElementById('__gr-start');
  if (start) start.remove();
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement || el.tagName === 'IFRAME') return { done: true };
  const g = window.__grFocus;
  if (g.tpSel && el.closest(g.tpSel)) return { skip: true, id: el.tagName };
  const label = (e) => {
    const c = (e.getAttribute('class') || '').trim();
    return e.tagName.toLowerCase() + (c ? '.' + c.split(/\s+/)[0] : '');
  };
  if (!el.__grId) el.__grId = Math.random().toString(36).slice(2);
  const before = g.before.get(el);
  const changed = before == null ? null : before !== g.look(el);
  const cs = getComputedStyle(el);
  const editable = el.isContentEditable || el.matches('textarea, input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file])');
  const out = { id: el.__grId, where: label(el), changed, editable };

  // The browser's own ring (outline-style: auto) is left alone: its colour is
  // the browser's, and it is drawn in two tones for contrast.
  if (cs.outlineStyle !== 'none' && cs.outlineStyle !== 'auto' && parseFloat(cs.outlineWidth) > 0) {
    out.outlineRaw = cs.outlineColor;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = 'rgba(0, 0, 0, 0)'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], +(d[3] / 255).toFixed(3)]; };
    // An outline sits outside the box, so it is compared with what is behind
    // the box; with a negative offset it is drawn inside, over the box itself.
    const bgs = [];
    let image = false;
    for (let a = parseFloat(cs.outlineOffset) < 0 ? el : el.parentElement; a && a.nodeType === 1; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.backgroundImage !== 'none') { image = true; break; }
      const b = rgba(s.backgroundColor);
      if (b[3] > 0) { bgs.push(b); if (b[3] >= 1) break; }
    }
    // A transparent outline (Tailwind's outline-hidden keeps one for forced
    // colours) draws nothing: the indicator is elsewhere, so leave it out.
    const line = rgba(cs.outlineColor);
    if (line[3] === 0) out.outlineRaw = null;
    else if (!image) { out.outline = line; out.bgs = bgs; }
  }

  // 2.4.11: sample a grid across the focused box; covered when no point lands on it.
  const r = el.getBoundingClientRect();
  const x0 = Math.max(r.left, 0), x1 = Math.min(r.right, innerWidth), y0 = Math.max(r.top, 0), y1 = Math.min(r.bottom, innerHeight);
  if (x1 - x0 >= 1 && y1 - y0 >= 1) {
    let cover = null;
    let seen = false;
    for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
      const top = document.elementFromPoint(x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy);
      if (!top) continue;
      if (top === el || el.contains(top) || top.contains(el)) seen = true;
      else if (!cover) cover = top;
    }
    if (!seen && cover) out.obscured = label(cover.closest('header, nav, footer, aside, dialog, [role=dialog], [role=banner]') || cover);
  }
  return out;
}
