// Mutation tests for the 0.2 checks (Depth, the WCAG 2.2 AA family, presets,
// coverage). Pure: each rule must flag a seeded failure and pass the repair.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classify, contrastRatio, composite, effectivePair, gather, judge, nextBaseline, nonTextOk, targetFailures, coverage,
} from '../lib/classify.mjs';
import { normalise } from '../lib/config.mjs';
import { judgeIcon, colourToken } from '../lib/classify.mjs';
import { checkSource } from '../lib/source.mjs';

const base = { serve: { static: '.', routes: ['/'] } };
const config = normalise({ ...base, mode: 'strict' });
const render = (extra = {}) => ({
  route: '/', width: 390,
  tokens: {
    colour: { '--ink': 'rgb(26, 26, 26)' },
    space: {}, radius: {}, duration: {}, easing: {},
    shadow: { '--shadow-1': 'rgba(26, 26, 26, 0.2) 0px 2px 6px 0px' },
    zIndex: { '--z-raised': '10' },
    border: { '--border-width-1': '1px' },
    opacity: { '--opacity-muted': '0.6' },
    gradient: { '--gradient-hero': 'linear-gradient(rgb(250, 250, 250), rgb(139, 94, 60))' },
  },
  typeStyles: {},
  ...extra,
});

test('contrast: WCAG ratios, alpha composited over what is behind', () => {
  assert.equal(+contrastRatio([0, 0, 0, 1], [255, 255, 255, 1]).toFixed(2), 21);
  assert.equal(+contrastRatio([128, 128, 128, 1], [26, 26, 26, 1]).toFixed(2), 4.41);
  assert.deepEqual(composite([0, 0, 0, 0.5], [255, 255, 255, 1]).map(Math.round), [128, 128, 128, 1]);
  // Text at half alpha over a translucent card over the page.
  const p = effectivePair({ fg: [0, 0, 0, 0.5], bgs: [[255, 255, 255, 0.5]], canvas: [255, 255, 255, 1] });
  assert.deepEqual(p.fg.map(Math.round), [128, 128, 128, 1]);
});

test('contrast: 4.5:1 for normal text, 3:1 for large text, images need review', () => {
  const r = render({ contrast: {
    'a': [1, 'p.note text', { fg: [128, 128, 128, 1], bgs: [[26, 26, 26, 1]], size: 16, weight: 400 }],
    'b': [1, 'h1 text', { fg: [128, 128, 128, 1], bgs: [[26, 26, 26, 1]], size: 24, weight: 400 }],
    'c': [1, 'h2 text', { fg: [128, 128, 128, 1], bgs: [[26, 26, 26, 1]], size: 19, weight: 700 }],
    'd': [1, 'p.hero text', { fg: [255, 255, 255, 1], bgs: [], image: true, size: 16, weight: 400 }],
  } });
  const g = gather([r], config);
  assert.deepEqual(Object.keys(g.off.contrast), ['#808080 on #1a1a1a, normal text']);
  assert.ok(g.warnings.some((w) => /p\.hero text.*screenshot review/.test(w.message)));
});

test('non-text contrast: a control passes on its border or on its own fill', () => {
  const page = [250, 250, 250, 1];
  assert.equal(nonTextOk({ border: [196, 196, 196, 1], fill: [250, 250, 250, 1], bgs: [page] }), false);
  assert.equal(nonTextOk({ border: [118, 118, 118, 1], fill: [250, 250, 250, 1], bgs: [page] }), true);
  assert.equal(nonTextOk({ border: null, fill: [30, 30, 30, 1], bgs: [page] }), true);
  // A borderless, fill-less inline field (found on Hord's page title) is skipped, not a crash.
  const g = gather([render({ nonText: { k: [1, 'input.title boundary', { border: null, fill: null, bgs: [page] }] } })], config);
  assert.deepEqual(g.off.nonText, {});
});

test('target size: 24px, or the 24px circle touches nothing; inline links exempt', () => {
  const t = (where, x, y, w, h, inline = false) => ({ where, x, y, w, h, inline });
  // Two 20px buttons 2px apart: both circles overlap the other target.
  assert.deepEqual(targetFailures([t('a', 0, 0, 20, 20), t('b', 22, 0, 20, 20)]).map((f) => f.where), ['a', 'b']);
  // The same buttons 10px apart: undersized, but spaced, so they pass.
  assert.deepEqual(targetFailures([t('a', 0, 0, 20, 20), t('b', 30, 0, 20, 20)]), []);
  // A 20px button beside a big one: its circle reaches into the big target.
  assert.deepEqual(targetFailures([t('a', 0, 0, 20, 20), t('big', 21, 0, 44, 44)]).map((f) => f.where), ['a']);
  assert.deepEqual(targetFailures([t('a', 0, 0, 10, 16, true), t('b', 12, 0, 10, 16, true)]), []);
  assert.deepEqual(targetFailures([t('ok', 0, 0, 24, 24), t('ok2', 25, 0, 24, 24)]), []);
});

test('depth: shadow, z-index, border, opacity and gradient must be tokens', () => {
  const r = render();
  assert.equal(judge('shadow', 'rgba(26, 26, 26, 0.2) 0px 2px 6px 0px', r, config).ok, true);
  assert.equal(judge('shadow', 'rgba(26, 26, 26, 0.2) 0px 3px 7px 0px', r, config).ok, false);
  assert.equal(judge('zIndex', '10', r, config).ok, true);
  assert.equal(judge('zIndex', '0', r, config).ok, true);
  assert.equal(judge('zIndex', '7', r, config).ok, false);
  assert.equal(judge('border', '1px solid', r, config).ok, true);
  assert.equal(judge('border', '3px solid', r, config).ok, false);
  assert.equal(judge('border', '1px dotted', r, config).ok, false);
  assert.equal(judge('opacity', '0.6', r, config).ok, true);
  assert.equal(judge('opacity', '0.55', r, config).ok, false);
  assert.equal(judge('gradient', 'linear-gradient(rgb(250, 250, 250), rgb(139, 94, 60))', r, config).ok, true);
  assert.equal(judge('gradient', 'linear-gradient(90deg, rgb(250, 250, 250), rgb(139, 94, 60))', r, config).ok, false);
});

test('a depth family with no tokens is not checked, and says so', () => {
  const r = render({ tokens: { ...render().tokens, shadow: {} }, shadow: { 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px': [3, 'div.card'] } });
  const g = gather([r], config);
  assert.deepEqual(g.off.shadow, {});
  assert.ok(g.warnings.some((w) => w.family === 'shadow' && /not checked/.test(w.message)));
});

test('presets: advisory families warn; advisory mode never fails', () => {
  const r = render({ clip: ['/ @390: div.chip clips its text'], target: [{ where: 'button.tiny', x: 0, y: 0, w: 20, h: 20 }, { where: 'button.tiny2', x: 22, y: 0, w: 20, h: 20 }] });
  const g = gather([r], config);
  const f = classify(g, config);
  assert.equal(f.find((x) => x.family === 'clip').level, 'warn');
  assert.equal(f.find((x) => x.family === 'target').level, 'error');
  const adv = normalise({ ...base, mode: 'advisory' });
  assert.equal(classify(gather([r], adv), adv).filter((x) => x.level === 'error').length, 0);
  assert.equal(normalise({ ...base, mode: 'ratchet' }).mode, 'baseline');
});

test('focus: no visible change fails; obscured warns; outline colour must contrast 3:1', () => {
  const r = render({ focus: [
    { where: 'a.plain', changed: false },
    { where: 'a.ok', changed: true, outline: [139, 94, 60, 1], bgs: [[250, 250, 250, 1]] },
    { where: 'a.faint', changed: true, outline: [230, 230, 230, 1], bgs: [[250, 250, 250, 1]] },
    { where: 'a.under', changed: true, obscured: 'header.top' },
  ] });
  const f = classify(gather([r], config), config);
  assert.ok(f.some((x) => x.family === 'focus' && x.level === 'error' && /a\.plain/.test(x.key)));
  assert.ok(f.some((x) => x.family === 'focusObscured' && x.level === 'warn' && /a\.under.*header\.top/.test(x.key)));
  assert.ok(f.some((x) => x.family === 'nonText' && /a\.faint focus outline/.test(x.key)));
  assert.ok(!f.some((x) => /a\.ok/.test(x.key)));
});

test('exceptions: an expired one stops excusing; an owner is optional', () => {
  const c = normalise({ ...base, mode: 'strict', exceptions: [
    { family: 'zIndex', value: '7', reason: 'vendor widget', owner: 'Keith', expires: '2000-01-01' },
    { family: 'opacity', value: '0.55', reason: 'legacy hero', expires: '2999-01-01' },
  ] });
  const f = classify(gather([render({ zIndex: { 7: [1, 'div'] }, opacity: { 0.55: [1, 'div'] } })], c), c);
  assert.ok(f.some((x) => x.family === 'zIndex' && x.level === 'error'));
  assert.ok(f.some((x) => x.level === 'warn' && /expired on 2000-01-01/.test(x.message)));
  assert.ok(!f.some((x) => x.family === 'opacity' && x.level === 'error'));
});

test('baseline: a family it has never seen is recorded once, not refused', () => {
  const g = gather([render({ zIndex: { 7: [1, 'div'] } })], config);
  const old = { written: '2026-11-23', colour: [], type: [], space: [], radius: [], duration: [], easing: [], icons: [], reduced: [], source: [] };
  const n = nextBaseline(g, old);
  assert.deepEqual(n.refused, []);
  assert.deepEqual(n.next.zIndex, ['7']);
  assert.deepEqual(n.added, ['zIndex']);
});

test('baseline: in CI a stale entry fails, so the shrink gets committed', () => {
  const c = { ...config, mode: 'baseline' };
  const f = classify(gather([render()], c), c, { written: 'x', radius: ['6px'] }, [], { ci: true });
  assert.ok(f.some((x) => x.stale && x.level === 'error'));
});

test('coverage: the share of rendered uses that are tokens, per family', () => {
  const r = render({ zIndex: { 10: [3, 'div'], 7: [1, 'div'] } });
  assert.equal(coverage(gather([r], config)).zIndex, 0.75);
});

test('source: media and container queries use only listed breakpoints', () => {
  const css = '@media (min-width: 48rem) { .a { color: red } } @media (min-width: 700px) { .b { color: red } } @container (width > 30rem) { .c { color: red } }';
  const f = checkSource(css, 'a.css', { breakpoints: ['48rem', '30rem'] });
  assert.deepEqual(f.map((x) => x.key), ['a.css: @media (min-width: 700px)']);
});

// Found on Hord, 18 Dec 2026.
test('type.vary: a strong or italic run inside a named style passes', () => {
  const r = render({ typeStyles: { body: { key: 'Hanken / 400 / normal / 15px / 22px / 0 / none', size: 15, lineHeight: 22 } } });
  const strong = 'Hanken / 700 / normal / 15px / 22px / 0 / none';
  const em = 'Hanken / 400 / italic / 15px / 22px / 0 / none';
  assert.equal(judge('type', strong, r, config).ok, false);
  const c = normalise({ ...base, mode: 'strict', type: { vary: ['weight', 'italic'] } });
  assert.equal(judge('type', strong, r, c).ok, true);
  assert.equal(judge('type', em, r, c).ok, true);
  assert.equal(judge('type', 'Hanken / 400 / normal / 16px / 22px / 0 / none', r, c).ok, false);
});

test('icons: an icon alone in its control is judged by its size only', () => {
  const c = normalise({ ...base, mode: 'strict', type: { styles: { body: '.b' } }, icons: { match: 'svg', pairWith: ['body'] } });
  const r = render({ typeStyles: { body: { key: 'x', size: 15, lineHeight: 22 } } });
  assert.equal(judgeIcon({ w: 15, h: 15, box: 36, alone: true }, r, c).ok, true);
  assert.equal(judgeIcon({ w: 15, h: 15, box: 36 }, r, c).ok, false);
  assert.equal(judgeIcon({ w: 17, h: 17, box: 36, alone: true }, r, c).ok, false);
});

test('focus: a text field relying on its caret warns instead of failing', () => {
  const g = gather([render({ focus: [{ where: 'textarea.title-in', changed: false, editable: true }] })], config);
  assert.deepEqual(g.off.focus, {});
  assert.ok(g.warnings.some((w) => /text caret/.test(w.message)));
});

// Found on Hopper, 18 Dec 2026.
test('shadow: a stack of token layers is on-token', () => {
  const r = render({ tokens: { ...render().tokens, shadow: { '--ring': 'rgb(228, 223, 213) 0px 0px 0px 1px', '--shadow': 'rgba(0, 0, 0, 0.05) 0px 1px 2px 0px, rgba(0, 0, 0, 0.05) 0px 4px 14px 0px' } } });
  assert.equal(judge('shadow', 'rgb(228, 223, 213) 0px 0px 0px 1px, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px, rgba(0, 0, 0, 0.05) 0px 4px 14px 0px', r, config).ok, true);
  assert.equal(judge('shadow', 'rgb(228, 223, 213) 0px 0px 0px 1px, rgba(0, 0, 0, 0.2) 0px 9px 9px 0px', r, config).ok, false);
});

test('colour: a translucent token matches at its own alpha', () => {
  const t = { '--scrim-ink': 'rgba(20, 19, 17, 0.7)', '--ink': 'rgb(26, 26, 26)' };
  assert.equal(colourToken('rgba(20, 19, 17, 0.7)', t), '--scrim-ink');
  assert.equal(colourToken('rgba(20, 19, 17, 0.5)', t), null);
  assert.equal(colourToken('rgba(26, 26, 26, 0.5)', t), '--ink @ 0.5');
});
