/**
 * Pure: measurements + config + baseline -> findings. No browser, no files, so
 * its tests run in milliseconds (test/classify.test.mjs).
 *
 * Each render (one route at one width) is judged against the tokens as that
 * render resolved them, because a fluid token has a different pixel value at
 * every width. Off-token values are then gathered across renders.
 */

/** Families that compare a rendered value with tokens. */
export const TOKEN_FAMILIES = ['colour', 'type', 'space', 'radius', 'duration', 'easing', 'shadow', 'zIndex', 'border', 'opacity', 'gradient'];
/** The Depth family: checked only once the project defines tokens for it. */
export const DEPTH = ['shadow', 'zIndex', 'border', 'opacity', 'gradient'];
/** The visual WCAG 2.2 AA criteria a rendered page can measure. */
export const ACCESSIBILITY = ['contrast', 'nonText', 'reflow', 'clip', 'resizeText', 'textSpacing', 'target', 'focus', 'focusObscured'];
export const FAMILIES = [...TOKEN_FAMILIES, 'icons', 'reduced', ...ACCESSIBILITY, 'source'];
/** Checks that ship advisory for their first release (design-guardrails skill 1.5). */
export const ADVISORY_DEFAULT = ['clip', 'focusObscured'];

const TOL = 0.5; // px, for lengths that went through rounding

export function parseColour(value) {
  let m = value.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  m = value.match(/^color\(srgb ([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
    return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1];
  }
  return null;
}

/** The colour token a value is, or is at reduced alpha; null when neither. */
export function colourToken(value, tokens) {
  const c = parseColour(value);
  if (!c) return null;
  for (const [name, tv] of Object.entries(tokens)) {
    const t = parseColour(tv);
    if (!t) continue;
    const same = [0, 1, 2].every((i) => Math.abs(t[i] - c[i]) <= 1);
    // A translucent token (a scrim) matches only at its own alpha.
    if (t[3] < 1) { if (same && Math.abs(t[3] - c[3]) < 0.01) return name; continue; }
    if (same) return c[3] < 1 ? `${name} @ ${+c[3].toFixed(2)}` : name;
  }
  return null;
}

// ---- Contrast (WCAG 2.x relative luminance). Colours are [r, g, b, a], 0-255.

const channel = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** Paints `top` over an opaque `under`. */
export function composite(top, under) {
  const a = top[3] == null ? 1 : top[3];
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
}

export function contrastRatio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** What is behind: `bgs` nearest first, painted over the canvas. */
export function behind(bgs = [], canvas = [255, 255, 255, 1]) {
  return bgs.slice().reverse().reduce((under, c) => composite(c, under), canvas.slice(0, 3).concat(1));
}

/** The colours a reader sees: text composited over everything behind it. */
export function effectivePair({ fg, bgs, canvas }) {
  const bg = behind(bgs, canvas);
  return { fg: composite(fg, bg), bg };
}

export const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
export const isLarge = (size, weight) => size >= 24 || (size >= 18.66 && +weight >= 700);

/** 1.4.11: a control is identifiable by its border or by its own fill. */
export function nonTextOk({ border, fill, bgs, canvas }, min = 3) {
  const out = behind(bgs, canvas);
  if (border && contrastRatio(composite(border, out), out) >= min) return true;
  if (fill && contrastRatio(composite(fill, out), out) >= min) return true;
  return false;
}

/**
 * 2.5.8 Target Size (Minimum): a target under `min` by `min` fails unless it
 * sits inline in a sentence, or a circle of diameter `min` centred on its box
 * touches no other target and no other undersized target's circle.
 */
export function targetFailures(targets, min = 24) {
  const r = min / 2;
  const centre = (t) => [t.x + t.w / 2, t.y + t.h / 2];
  const small = (t) => t.w < min || t.h < min;
  const toRect = ([cx, cy], t) => Math.hypot(Math.max(t.x - cx, 0, cx - (t.x + t.w)), Math.max(t.y - cy, 0, cy - (t.y + t.h)));
  const out = [];
  targets.forEach((t, i) => {
    if (!small(t) || t.inline) return;
    const c = centre(t);
    const hit = targets.find((u, j) => j !== i && (toRect(c, u) < r || (small(u) && !u.inline && Math.hypot(c[0] - centre(u)[0], c[1] - centre(u)[1]) < min)));
    if (hit) out.push({ ...t, near: hit.where });
  });
  return out;
}

export const ms = (v) => (/ms$/.test(v) ? parseFloat(v) : parseFloat(v) * 1000);

/** The nearest numeric token, for a suggestion beside an off-scale value. */
export function nearest(value, tokens, toNumber = parseFloat) {
  const v = toNumber(value);
  let best = null;
  for (const [name, tv] of Object.entries(tokens)) {
    const t = toNumber(tv);
    if (!Number.isFinite(t)) continue;
    if (!best || Math.abs(t - v) < Math.abs(best.t - v)) best = { name, t, tv };
  }
  return best ? `${best.name} (${best.tv})` : null;
}

/** Is this one value on its family's tokens, for this render? */
export function judge(family, key, render, config) {
  const t = render.tokens[family] || {};
  const allow = new Set((config.tokens[family] && config.tokens[family].allow) || []);
  if (allow.has(key)) return { ok: true };
  switch (family) {
    case 'colour': {
      if (key === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(key)) return { ok: true };
      return { ok: !!colourToken(key, t) };
    }
    case 'space':
    case 'radius': {
      if (key.endsWith('%')) return { ok: allow.has(key) };
      const v = parseFloat(key);
      if (family === 'radius' && v >= 999) return { ok: true };
      const ok = Object.values(t).some((tv) => !tv.includes('%') && Math.abs(parseFloat(tv) - v) <= TOL);
      return ok ? { ok } : { ok, suggest: nearest(key, t) };
    }
    case 'duration': {
      const ok = Object.values(t).some((tv) => Math.abs(ms(tv) - ms(key)) < 1);
      return ok ? { ok } : { ok, suggest: nearest(key, t, ms) };
    }
    case 'easing':
      return { ok: Object.values(t).includes(key) };
    case 'type': {
      // type.vary: parts of a style that may change within it, such as a
      // strong or italic run inside body text. The key's parts, in order:
      // family / weight / italic / size / line height / tracking / case.
      const vary = (config.type && config.type.vary) || [];
      const PARTS = ['family', 'weight', 'italic', null, null, 'tracking', 'case'];
      const mask = (k) => k.split(' / ').map((part, i) => (PARTS[i] && vary.includes(PARTS[i]) ? '*' : part)).join(' / ');
      return { ok: Object.values(render.typeStyles || {}).some((s) => mask(s.key) === mask(key)) };
    }
    case 'shadow': {
      // A whole token, or a stack of token layers (var(--ring), var(--shadow)).
      const layers = (v) => v.split(/,(?![^(]*\))/).map((x) => x.trim());
      const known = new Set(Object.values(t).flatMap(layers));
      return { ok: Object.values(t).includes(key) || layers(key).every((l) => known.has(l)) };
    }
    case 'gradient':
      return { ok: Object.values(t).includes(key) };
    case 'zIndex': {
      if (key === '0' || key === 'auto') return { ok: true };
      return { ok: Object.values(t).some((tv) => +tv === +key) };
    }
    case 'opacity': {
      if (+key === 0 || +key === 1) return { ok: true };
      const ok = Object.values(t).some((tv) => Math.abs(+tv - +key) < 0.005);
      return ok ? { ok } : { ok, suggest: nearest(key, t) };
    }
    case 'border': {
      const [width, style] = key.split(' ');
      const styles = (config.tokens.border && config.tokens.border.styles) || ['solid'];
      const widthOk = Object.values(t).some((tv) => Math.abs(parseFloat(tv) - parseFloat(width)) <= TOL);
      return { ok: widthOk && styles.includes(style), suggest: widthOk ? `a listed style (${styles.join(', ')})` : nearest(width, t) };
    }
    default:
      return { ok: false };
  }
}

/** Icons: the size must equal a paired style's font size, the box its line height. */
export function judgeIcon(icon, render, config) {
  const ic = config.icons || {};
  const pairs = (ic.pairWith || []).map((n) => render.typeStyles && render.typeStyles[n]).filter(Boolean);
  const near = (a, b) => Math.abs(a - b) <= TOL;
  const ok = pairs.some((p) => near(icon.w, p.size) && near(icon.h, p.size) && (icon.alone || near(icon.box, p.lineHeight) || (ic.tapTarget && icon.box >= ic.tapTarget)));
  const want = pairs.map((p) => `${+p.size.toFixed(2)}px in ${+p.lineHeight.toFixed(2)}px`).join(' or ');
  return { ok, want, thinInk: icon.ink != null && ic.minInkShare != null && icon.ink < ic.minInkShare };
}

/**
 * Judges every render and gathers off-token values per family:
 * { family: { key: { n, pages: [], ex: [], suggest } } }.
 * `inventory` holds every value seen, on or off, for --report.
 */
export function gather(renders, config) {
  const off = Object.fromEntries(FAMILIES.map((f) => [f, {}]));
  const inventory = Object.fromEntries(FAMILIES.map((f) => [f, {}]));
  const warnings = [];
  const note = (map, family, key, page, ex, extra = {}) => {
    const s = (map[family][key] ||= { n: 0, pages: [], ex: [], ...extra });
    s.n += 1;
    if (!s.pages.includes(page)) s.pages.push(page);
    if (ex && s.ex.length < 2 && !s.ex.includes(ex)) s.ex.push(ex);
    return s;
  };
  const unchecked = {};
  const minTarget = (config.accessibility && config.accessibility.targetSize) || 24;
  for (const r of renders) {
    if (r.error) continue;
    const page = `${r.route} @${r.width}`;
    for (const family of TOKEN_FAMILIES) {
      const noTokens = DEPTH.includes(family) && !Object.keys(r.tokens[family] || {}).length && !((config.tokens[family] || {}).allow || []).length;
      for (const [key, [n, ex]] of Object.entries(r[family] || {})) {
        const inv = note(inventory, family, key, page, ex);
        inv.n += n - 1;
        if (noTokens) { (unchecked[family] ||= new Set()).add(key); continue; }
        const j = judge(family, key, r, config);
        if (j.ok) continue;
        const s = note(off, family, key, page, ex, { suggest: j.suggest });
        s.n += n - 1;
      }
    }
    for (const [key, icon] of Object.entries(r.icons || {})) {
      const inv = note(inventory, 'icons', key, page, icon.ex);
      inv.n += icon.n - 1;
      const j = judgeIcon(icon, r, config);
      if (!j.ok) {
        const s = note(off, 'icons', key, page, icon.ex, { suggest: j.want ? `pair with a style: ${j.want}` : null });
        s.n += icon.n - 1;
      }
      if (j.thinInk) warnings.push({ level: 'warn', family: 'icons', key, message: `${key}: drawn ink fills ${Math.round(icon.ink * 100)}% of its box (needs ${Math.round(config.icons.minInkShare * 100)}%) on ${page}. Normalise its viewBox.` });
    }
    for (const key of r.reduced || []) note(off, 'reduced', key, page, null);

    // 1.4.3: text against everything behind it.
    for (const [, [n, ex, d]] of Object.entries(r.contrast || {})) {
      if (d.image) {
        warnings.push({ level: 'warn', family: 'contrast', key: `${ex} image`, message: `${ex}: text over an image or gradient on ${page}; its contrast cannot be measured, so it needs screenshot review` });
        continue;
      }
      const { fg, bg } = effectivePair({ ...d, canvas: r.canvas });
      const large = isLarge(d.size, d.weight);
      const key = `${hex(fg)} on ${hex(bg)}, ${large ? 'large' : 'normal'} text`;
      const ratio = contrastRatio(fg, bg);
      const inv = note(inventory, 'contrast', key, page, ex);
      inv.n += n - 1;
      if (ratio >= (large ? 3 : 4.5)) continue;
      const s = note(off, 'contrast', key, page, ex, { ratio });
      s.n += n - 1;
    }
    // 1.4.11: control boundaries and meaningful icons.
    for (const [, [n, ex, d]] of Object.entries(r.nonText || {})) {
      // No border and no fill: an inline control (a borderless title field)
      // draws no boundary to measure, so 1.4.11 has nothing to judge.
      if (!d.border && !d.fill) continue;
      if (nonTextOk({ ...d, canvas: r.canvas })) continue;
      const out = behind(d.bgs, r.canvas);
      const key = `${ex} ${hex(composite(d.border || d.fill, out))} on ${hex(out)}`;
      const s = note(off, 'nonText', key, page, ex);
      s.n += n - 1;
    }
    for (const fam of ['reflow', 'clip', 'resizeText', 'textSpacing']) for (const key of r[fam] || []) note(off, fam, key, page, null);
    for (const t of targetFailures(r.target || [], minTarget)) {
      note(off, 'target', `${page}: ${t.where} ${Math.round(t.w)}×${Math.round(t.h)}px`, page, null, { near: t.near });
    }
    for (const f of r.focus || []) {
      if (f.changed === false && f.editable) warnings.push({ level: 'warn', family: 'focus', key: `${page}: ${f.where} caret`, message: `${page}: ${f.where} is a text field whose only focus indicator is the text caret; check by eye that it is clear enough (WCAG 2.4.7)` });
      else if (f.changed === false) note(off, 'focus', `${page}: ${f.where} shows no focus indicator`, page, null);
      if (f.obscured) note(off, 'focusObscured', `${page}: ${f.where} is covered by ${f.obscured} when focused`, page, null);
      if (f.outline && f.bgs) {
        const out = behind(f.bgs, r.canvas);
        const line = composite(f.outline, out);
        if (contrastRatio(line, out) < 3) note(off, 'nonText', `${f.where} focus outline ${hex(line)} on ${hex(out)}`, page, f.where);
      }
    }
  }
  for (const [family, keys] of Object.entries(unchecked)) {
    const prefix = ((config.tokens[family] || {}).prefix || []).join(' or ');
    warnings.push({ level: 'warn', family, key: `unchecked:${family}`, message: `${keys.size} distinct ${family} value(s) render, but no ${prefix} tokens are defined, so ${family} was not checked. Define tokens to turn the check on.` });
  }
  return { off, inventory, warnings: dedupe(warnings), unchecked: Object.keys(unchecked) };
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((f) => (seen.has(f.key) ? false : seen.add(f.key)));
}

/**
 * Off-token values against the mode, baseline and exceptions -> findings.
 * Strict: every off value is an error. Baseline: only values the baseline does
 * not hold are errors; entries nothing renders any more are warnings.
 */
export function classify({ off, warnings = [] }, config, baseline = {}, sourceFindings = [], { ci = false, today = new Date().toISOString().slice(0, 10) } = {}) {
  const findings = [...warnings];
  const all = config.exceptions || [];
  const exceptions = all.filter((e) => !e.expires || e.expires >= today);
  for (const e of all) if (!exceptions.includes(e)) findings.push({ level: 'warn', family: e.family, key: e.value, message: `the exception for ${e.value} expired on ${e.expires}${e.owner ? ` (owner: ${e.owner})` : ''}: it no longer excuses the value. Fix it, or renew it with a reason` });
  const excepted = (family, key) => exceptions.some((e) => e.family === family && e.value === key);
  const advisory = new Set(config.advisory || ADVISORY_DEFAULT);
  const level = (family) => (config.mode === 'advisory' || advisory.has(family) ? 'warn' : 'error');
  const allOff = { ...off, source: Object.fromEntries(sourceFindings.map((f) => [f.key, { n: 1, pages: [f.file], ex: [f.ex] }])) };
  const strict = config.mode === 'strict';
  for (const family of FAMILIES) {
    const held = new Set(strict ? [] : baseline[family] || []);
    for (const [key, s] of Object.entries(allOff[family] || {})) {
      if (excepted(family, key) || held.has(key)) continue;
      const lv = level(family);
      findings.push({ level: lv, family, key, message: (lv === 'warn' ? '(advisory) ' : '') + describe(family, key, s) });
    }
    if (!strict) {
      for (const key of held) {
        if (!(allOff[family] || {})[key]) findings.push({ level: ci ? 'error' : 'warn', family, key, stale: true, message: `${key} is in the baseline but nothing renders it any more: run --baseline and commit the smaller file${ci ? ' (CI fails until the shrink is committed)' : ''}` });
      }
    }
  }
  for (const e of exceptions) {
    if (!(allOff[e.family] || {})[e.value]) findings.push({ level: 'warn', family: e.family, key: e.value, message: `${e.value} is a listed exception but nothing renders it any more: delete it from the config` });
  }
  return findings;
}

function describe(family, key, s) {
  const where = `${s.n} use(s), e.g. ${s.ex.join(', ')} on ${s.pages.slice(0, 2).join(', ')}${s.pages.length > 2 ? ` and ${s.pages.length - 2} more` : ''}`;
  const hint = s.suggest ? `; nearest token ${s.suggest}` : '';
  switch (family) {
    case 'colour': return `${key} is not a colour token or a token at reduced alpha (${where})`;
    case 'type': return `${key} is not a named type style (${where})`;
    case 'space': return `${key} is off the spacing scale (${where}${hint})`;
    case 'radius': return `${key} is not a radius token (${where}${hint})`;
    case 'duration': return `${key} is not a duration token (${where}${hint})`;
    case 'easing': return `${key} is not an easing token (${where})`;
    case 'icons': return `${key} does not match a type pair (${where}${s.suggest ? `; ${s.suggest}` : ''})`;
    case 'reduced': return `${key} with prefers-reduced-motion: reduce (on ${s.pages.slice(0, 2).join(', ')}). Guard it with @media (prefers-reduced-motion: no-preference) or the motion library's setting`;
    case 'shadow': return `${key} is not a shadow token (${where})`;
    case 'zIndex': return `z-index ${key} is not a layer token (${where})`;
    case 'border': return `border ${key} is not a border width token and listed style (${where}${s.suggest ? `; use ${s.suggest}` : ''})`;
    case 'opacity': return `opacity ${key} is not an opacity token (${where}${hint})`;
    case 'gradient': return `${key} is not a gradient token (${where})`;
    case 'contrast': return `${key} is ${s.ratio.toFixed(2)}:1, below the ${/large/.test(key) ? '3' : '4.5'}:1 of WCAG 1.4.3 (${where})`;
    case 'nonText': return `${key} is below 3:1, so the boundary is hard to see (WCAG 1.4.11; on ${s.pages.slice(0, 2).join(', ')})`;
    case 'reflow': return `${key}: the page scrolls sideways${/@3[0-2]\d\b/.test(key) ? ' (WCAG 1.4.10 at 320px)' : ''}`;
    case 'clip': return `${key}: text is cut off by overflow`;
    case 'resizeText': return `${key} with text at 200% (WCAG 1.4.4)`;
    case 'textSpacing': return `${key} with WCAG text spacing applied (1.4.12)`;
    case 'target': return `${key} is under 24 by 24 and too close to ${s.near} (WCAG 2.5.8)`;
    case 'focus': return `${key} (WCAG 2.4.7)`;
    case 'focusObscured': return `${key} (WCAG 2.4.11)`;
    case 'source': return /@(media|container)/.test(key) ? `${key}: a width that is not a listed breakpoint` : `${key}: raw motion value in source; use a motion token (${s.ex[0]})`;
    default: return key;
  }
}

/**
 * The new baseline. The first write records everything off-token. After that
 * it may only shrink: it drops entries nothing renders, and refuses (returns
 * `refused`) if anything off-token is not already held.
 */
export function nextBaseline({ off }, baseline, sourceFindings = [], today = new Date().toISOString().slice(0, 10)) {
  const allOff = { ...off, source: Object.fromEntries(sourceFindings.map((f) => [f.key, {}])) };
  const first = !baseline || !baseline.written;
  const next = { written: first ? today : baseline.written, shrunk: today };
  const refused = [];
  const added = [];
  let removed = 0;
  for (const family of FAMILIES) {
    const now = Object.keys(allOff[family] || {}).sort();
    if (first) { next[family] = now; continue; }
    // A family this baseline has never seen (a check added in a later
    // release) is recorded once, like a first write for that family.
    if (!Array.isArray(baseline[family])) { next[family] = now; if (now.length) added.push(family); continue; }
    const held = baseline[family] || [];
    for (const k of now) if (!held.includes(k)) refused.push(`${family}: ${k}`);
    next[family] = held.filter((k) => now.includes(k));
    removed += held.length - next[family].length;
  }
  if (first) delete next.shrunk;
  return { next, refused, removed, first, added };
}

/** Per token family, the share of rendered uses that are tokens (0 to 1). */
export function coverage({ off, inventory, unchecked = [] }) {
  const out = {};
  for (const family of TOKEN_FAMILIES) {
    if (unchecked.includes(family)) continue;
    const total = Object.values(inventory[family] || {}).reduce((n, s) => n + s.n, 0);
    if (!total) continue;
    const bad = Object.values(off[family] || {}).reduce((n, s) => n + s.n, 0);
    out[family] = +(1 - bad / total).toFixed(4);
  }
  return out;
}
