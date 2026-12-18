// End to end: the CLI on a page with one of each defect must exit 1 and name
// each; the repaired page must exit 0. Proves the measurement can see them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const cli = (cfg) => spawnSync(process.execPath, ['bin/design-guardrails.mjs', '--config', cfg], { encoding: 'utf8' });

test('the repaired fixture passes', () => {
  const r = cli('test/fixtures/good.json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('the broken fixture fails on every planted defect', () => {
  const r = cli('test/fixtures/bad.json');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  for (const want of [/colour +error +rgb\(200, 0, 0\)/, /space +error +13px/, /icons +error +svg\.icon 18px×18px in 24px/, /reduced +error +div\.spin/, /duration +error +1s/]) assert.match(r.stdout, want);
});

test('a missing config is exit 2, never a pass', () => {
  assert.equal(cli('test/fixtures/none.json').status, 2);
});

// 0.2: one seeded failure per Depth and WCAG 2.2 AA check, in two themes.
test('the depth and AA fixture fails on every seed, and only on the seeds', () => {
  const r = cli('test/fixtures/aa-bad.json');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  for (const want of [
    /shadow +error +rgba\(26, 26, 26, 0\.2\) 0px 3px 7px 0px/,
    /zIndex +error +z-index 7/,
    /border +error +border 3px solid/,
    /opacity +error +opacity 0\.55/,
    /gradient +error +linear-gradient\(90deg/,
    /contrast +error +#808080 on #1a1a1a, normal text is 4\.41:1/,
    /nonText +error +input\.field boundary #c4c4c4 on #fafafa/,
    /reflow +error +\/ \[light\] @320: div\.wide reaches 346px/,
    /textSpacing error +\/ \[light\] @1440: span\.chip clips its text/,
    /resizeText error +\/ \[light\] @1440: div\.fixed-h clips its text/,
    /target +error +\/ \[light\] @390: button\.tiny 20×20px/,
    /focus +error +\/ \[light\] @1440: a\.plain shows no focus indicator/,
    /focusObscured warn +\(advisory\) \/ \[light\] @1440: a\.first is covered by header\.top/,
  ]) assert.match(r.stdout, want);
  // The light theme's muted text passes; only the dark theme's fails.
  assert.doesNotMatch(r.stdout, /#595959 on/);
  // Nothing at 1440 or 390 scrolls sideways.
  assert.doesNotMatch(r.stdout, /reflow .*@(1440|390)/);
  // The vendor widget inside the third-party container is not judged.
  assert.doesNotMatch(r.stdout, /rgb\(1, 2, 3\)|z-index 3\b/);
  assert.match(r.stdout, /1 third-party container\(s\) skipped/);
});

test('the repaired depth and AA fixture passes, at full coverage', () => {
  const r = cli('test/fixtures/aa-good.json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /shadow 100%, zIndex 100%, border 100%, opacity 100%, gradient 100%/);
  assert.match(r.stdout, /needs screenshot review/);
});

test('advisory mode reports the seeds but never fails the build', () => {
  const r = spawnSync(process.execPath, ['-e', `
    const { readFileSync, writeFileSync } = require('node:fs');
    const c = JSON.parse(readFileSync('test/fixtures/aa-bad.json', 'utf8'));
    writeFileSync('test/fixtures/aa-advisory.tmp.json', JSON.stringify({ ...c, mode: 'advisory', widths: [390], themes: [c.themes[1]] }));
  `]);
  assert.equal(r.status, 0);
  const a = cli('test/fixtures/aa-advisory.tmp.json');
  spawnSync('rm', ['-f', 'test/fixtures/aa-advisory.tmp.json']);
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.match(a.stdout, /0 error\(s\)/);
  assert.match(a.stdout, /contrast +warn +\(advisory\) #808080/);
});
