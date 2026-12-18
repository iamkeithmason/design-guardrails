/**
 * Drives the browser: every theme, width and route, a measuring pass with
 * motion allowed and the page scrolled so revealed content is at rest, then a
 * pass with reduced motion emulated that looks for anything still moving.
 */

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { focusPrepare, focusSample, layoutCheck, measurePage, sampleMotion } from './measure.mjs';

/** WCAG 1.4.12's minimum text spacing, forced on everything. */
export const TEXT_SPACING = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';
/** 1.4.4: text at 200%. Type in rem scales with the root. */
export const RESIZE_TEXT = 'html { font-size: 200% !important; }';

/** Lays the page out under extra CSS, then takes the CSS away again. */
async function layoutUnder(page, css, opts) {
  const tag = await page.addStyleTag({ content: css });
  try { return await page.evaluate(layoutCheck, opts); } finally { await tag.evaluate((n) => n.remove()); }
}

/**
 * The keyboard walk: Tab through the page, then Shift+Tab back from the end,
 * so a sticky header that covers focus on the way up is found too.
 */
async function focusWalk(page, opts) {
  const samples = new Map();
  for (const fromEnd of [false, true]) {
    await page.evaluate(focusPrepare, { ...opts, fromEnd });
    const seen = new Set();
    for (let i = 0; i < opts.max; i++) {
      await page.keyboard.press(fromEnd ? 'Shift+Tab' : 'Tab');
      // A focus style that transitions (Tailwind's transition-colors fades the
      // outline in) must be read where it ends, not at its first frame.
      await page.evaluate(() => {
        const el = document.activeElement;
        const running = el && el.getAnimations ? el.getAnimations().map((a) => a.finished.catch(() => {})) : [];
        return Promise.race([Promise.all(running), new Promise((r) => setTimeout(r, 1000))]);
      });
      const s = await page.evaluate(focusSample);
      if (s.done || seen.has(s.id)) break;
      seen.add(s.id);
      if (s.skip) continue;
      const prev = samples.get(s.id);
      if (!prev) samples.set(s.id, fromEnd ? { ...s, changed: null, outline: null, outlineRaw: null } : s);
      else if (s.obscured && !prev.obscured) prev.obscured = s.obscured;
    }
  }
  return [...samples.values()];
}
import { startCommand, startStatic } from './serve.mjs';

export async function loadPlaywright(cwd = process.cwd()) {
  try { return await import('playwright'); } catch {}
  try { return createRequire(join(cwd, 'package.json'))('playwright'); } catch {}
  throw new Error('Playwright is not installed. Add it as a dev dependency: npm i -D playwright');
}

async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(innerHeight * 0.8));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo({ top: y, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 60));
    }
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 60));
    scrollTo({ top: 0, behavior: 'instant' });
  });
}

async function open(page, url, theme) {
  const res = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  if (!res || res.status() >= 400) throw new Error(`the server answered ${res ? res.status() : 'nothing'}`);
  if (theme.attr) await page.evaluate(([sel, name, value]) => document.querySelector(sel).setAttribute(name, value), theme.attr);
  await page.evaluate(() => (document.fonts ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 5000))]) : null));
  await scrollThrough(page);
}

/** The layout and keyboard checks, after the page has been measured. */
async function accessibility(page, { a11y, opts, route, width, widest, key }, m) {
  const out = { reflow: [], clip: [], textSpacing: [], resizeText: [], focus: [] };
  const clipKey = (c) => `${key}: ${c.where} ${c.truncated ? 'truncates its text with no full text available' : 'clips its text'}`;
  const base = await page.evaluate(layoutCheck, opts);
  if (a11y.reflow && base.overflow > 0) out.reflow = (base.offenders.length ? base.offenders : ['the page']).map((o) => `${key}: ${o}`);
  if (a11y.clip) out.clip = base.clips.map(clipKey);
  const already = new Set(base.clips.map((c) => c.where));
  const rerun = !a11y.reruns || a11y.reruns.includes(route);
  // Under the re-runs, text that is cut off hard fails its criterion; text
  // that is truncated with an ellipsis joins the advisory clip findings.
  const split = (clips, why) => {
    const fresh = clips.filter((c) => !already.has(c.where));
    if (a11y.clip) out.clip.push(...fresh.filter((c) => c.truncated).map((c) => `${clipKey(c)} ${why}`));
    return fresh.filter((c) => !c.truncated).map(clipKey);
  };
  if (rerun && a11y.textSpacing) {
    const t = await layoutUnder(page, TEXT_SPACING, opts);
    out.textSpacing = split(t.clips, 'with WCAG text spacing');
  }
  if (rerun && a11y.resizeText && width === widest) {
    const t = await layoutUnder(page, RESIZE_TEXT, opts);
    out.resizeText = split(t.clips, 'with text at 200%').concat(t.overflow > 0 && !base.overflow ? t.offenders.map((o) => `${key}: ${o}`) : []);
  }
  if (a11y.focus) {
    out.focus = await focusWalk(page, { ...opts, max: a11y.focus.max || 60 });
    // The focus indicator's colour is a colour like any other: it must be a token.
    for (const f of out.focus) if (f.outlineRaw) { const e = m.colour[f.outlineRaw] || (m.colour[f.outlineRaw] = [0, `${f.where}:focus outline`]); e[0]++; }
  }
  return out;
}

export async function run(config, { cwd = process.cwd(), onProgress = () => {}, chromePath } = {}) {
  const { chromium } = await loadPlaywright(cwd);
  const server = config.serve.static ? await startStatic(resolve(cwd, config.serve.static)) : await startCommand(config.serve.command, config.serve.url, { cwd });
  let browser;
  try {
    browser = await chromium.launch(chromePath ? { executablePath: chromePath } : {});
    let storageState;
    if (config.auth && config.auth.setup) {
      const missing = (config.auth.env || []).filter((k) => !process.env[k]);
      if (missing.length) throw new Error(`auth needs ${missing.join(', ')} in the environment`);
      storageState = join(cwd, config.auth.state || '.guardrails-auth.json');
      const r = spawnSync(process.execPath, [join(cwd, config.auth.setup), server.url, storageState], { cwd, stdio: 'inherit', env: process.env });
      if (r.status !== 0 || !existsSync(storageState)) throw new Error(`${config.auth.setup} did not sign in`);
    }
    const routes = config.serve.routes.map((route) => ({ route, auth: false })).concat(((config.auth && config.auth.routes) || []).map((route) => ({ route, auth: true })));
    const renders = [];
    const a11y = config.accessibility || null;
    const opts = { tokens: config.tokens, typeStyles: config.type.styles, icons: config.icons, accessibility: a11y, thirdParty: config.thirdParty };
    const widest = Math.max(...config.widths);
    for (const theme of config.themes) {
      for (const width of config.widths) {
        for (const reduced of [false, true]) {
          const context = await browser.newContext({
            viewport: { width, height: 900 },
            reducedMotion: reduced ? 'reduce' : 'no-preference',
            colorScheme: theme.colorScheme || 'light',
            ...(storageState ? { storageState } : {}),
          });
          const page = await context.newPage();
          for (const { route, auth } of routes) {
            if (auth && !storageState) continue;
            const label = { route: config.themes.length > 1 ? `${route} [${theme.name}]` : route, width };
            try {
              await open(page, server.url + route, theme);
              if (!reduced) {
                await page.waitForTimeout(config.motion.settleMs || 1200);
                const m = await page.evaluate(measurePage, opts);
                if (a11y) Object.assign(m, await accessibility(page, { a11y, opts, route, width, widest, key: `${label.route} @${width}` }, m));
                renders.push({ ...label, ...m });
                onProgress({ ...label, pass: 'measure' });
              } else {
                await page.waitForTimeout(500);
                const a = await page.evaluate(sampleMotion);
                await page.waitForTimeout(300);
                const b = await page.evaluate(sampleMotion);
                const moved = [];
                for (const [i, box] of Object.entries(a.boxes)) {
                  const after = b.boxes[i];
                  if (after && after[0] === box[0] && after.slice(1).join() !== box.slice(1).join()) moved.push(`${box[0]} moved`);
                }
                const reducedKeys = [...new Set([...moved, ...b.running.map((s) => `${s} running`)])];
                const target = renders.find((r) => r.route === label.route && r.width === width && !r.error);
                if (target) target.reduced = reducedKeys;
                onProgress({ ...label, pass: 'reduced motion' });
              }
            } catch (err) {
              if (!reduced) renders.push({ ...label, error: String(err.message || err).split('\n')[0] });
              onProgress({ ...label, error: String(err.message || err).split('\n')[0] });
            }
          }
          await context.close();
        }
      }
    }
    return renders;
  } finally {
    if (browser) await browser.close();
    await server.stop();
  }
}
