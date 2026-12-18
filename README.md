# design-guardrails

Checks what a web page **renders** against its design tokens and the visual
WCAG 2.2 AA criteria, whatever framework built it. It loads each route in
headless Chrome at 1440, 390 and 320px in every theme, reads the computed style
of every visible element and its `::before` and `::after`, walks the page with
the keyboard, and fails on a value that is not a token, a named type style, or
a listed exception, and on what a reader would meet: low contrast, sideways
scrolling, clipped text, small targets, invisible focus.

| Family | Fails when |
| --- | --- |
| Colour | text, background, border, shadow or SVG paint is not a colour token or a token at reduced alpha |
| Type | a text treatment is not a named style (strict) or not in the baseline |
| Space | a margin, padding or gap is not a spacing token, resolved at that width |
| Radius | a corner radius is not a radius token |
| Duration, easing | a transition or animation uses a value that is not a motion token |
| Icons | an icon is not the font size of a paired type style, or its box is not that style's line height (or a tap target) |
| Reduced motion | anything still animates, or any box moves within 300ms, with `prefers-reduced-motion: reduce` |
| Shadow, z-index, border, opacity, gradient (Depth) | a whole `box-shadow`, a `z-index`, a border width and style, an element's `opacity` or a gradient is not a token (each is checked once the project defines tokens for it; until then the run says it was not checked) |
| Contrast (1.4.3) | text against everything behind it is below 4.5:1, or 3:1 for large text; text over an image or gradient is reported for screenshot review |
| Non-text contrast (1.4.11) | an input's boundary (border or fill), a meaningful icon, or a focus outline is below 3:1 against what is behind it |
| Reflow (1.4.10) | the page scrolls sideways; the outermost box that reaches past the edge is named |
| Clip (advisory) | a box with overflow hidden or clip cuts its own text off, or truncates it with no full text available |
| Text spacing (1.4.12), resize text (1.4.4) | a box clips text once the WCAG spacing is forced, or once text is at 200% (at the widest width) |
| Target (2.5.8) | an interactive element is under 24 by 24 and its 24px circle touches another target |
| Focus (2.4.7) | tabbing to an element changes nothing a person can see |
| Focus obscured (2.4.11, advisory) | a focused element is entirely covered, walking forwards and backwards |
| Source (optional) | a raw `ms`/`s` in a `transition` or `animation`, or a `@keyframes`, outside the tokens file; with `source.breakpoints`, a `@media` or `@container` width that is not a listed breakpoint |

## Use

```sh
npm i -D playwright github:iamkeithmason/design-guardrails#V0.2.1
# pinned to a release, so updates arrive only when you move the tag
npx design-guardrails --baseline   # existing project: record today's drift, once
npx design-guardrails              # check
npx design-guardrails --report     # the full inventory per family
```

Configure it with `design-guardrails.json` at the repository root;
`kit/design-guardrails.json` is a starting point and `kit/design-guardrails.yml`
the CI job. `kit/icon.css` is the icon pair the icon rule expects.

- **Modes.** `strict` (new projects): every finding fails. `baseline`, also
  called `ratchet` (existing projects): only findings the baseline does not
  hold fail. `advisory`: everything is reported and nothing fails.
  `advisory: [families]` sets which checks only warn; by default `clip` and
  `focusObscured`, which are new and may have false positives.
- **Coverage.** Every run prints, per token family, the share of rendered uses
  that are tokens. It should only rise.
- **Third-party content** inside `[data-guardrails-third-party]` or an
  `iframe` (set `thirdParty` to change the selectors) is skipped and counted.
- **Accessibility.** On by default; `"accessibility": false` turns it off, and
  `accessibility.reruns` limits the text-spacing and 200% text re-runs to a
  list of routes (the specimen and key templates).
- **The baseline may only shrink.** `--baseline` writes it the first time; after
  that it only deletes entries nothing renders any more, and refuses if anything
  new is off-token. Admitting a value means editing the file by hand. A family
  the baseline has never seen (after upgrading to a release with new checks) is
  recorded once. With `CI` set, an entry nothing renders any more fails the
  run, so the smaller baseline gets committed.
- **Baseline keys.** Token families and contrast are keyed by value, so a
  refactor that moves code does not churn them. Findings about a place
  (reflow, clipping, targets, focus) are keyed by route, theme, width and
  element.
- **Exceptions** need a reason; `owner` and `expires` (YYYY-MM-DD) are
  optional. One that matches nothing is reported; an expired one stops
  excusing its value.
- **Exit codes.** 0 clean, 1 drift, 2 could not run. CI fails on both 1 and 2.

## Config notes (0.2.2)

- **Type styles** can be a class (`".text-body"`), explicit values, or a font
  shorthand token: `{ "font": "--t-body" }`. `type.vary` lists the parts of a
  style that may change within it: `family`, `weight`, `italic`, `tracking`,
  `case` (a strong or italic run inside body text).
- **Scoped tokens.** A custom property redefined inside a component
  (`.card { --mid: ... }`) is resolved inside an element that rule matches and
  counts as a token there.
- **Shadows** pass as a whole token or as a stack of token layers
  (`var(--ring), var(--shadow)`); colours inside token layers are the token's.
- **Translucent colour tokens** (a scrim) match at their own alpha.
- **Icons** alone in their control are judged by size only; the control is a
  tap target, not a line box.
- **Text fields** whose only focus indicator is the caret warn rather than
  fail. Truncation with an ellipsis under the text-spacing and 200% re-runs is
  reported with the advisory clip findings; hard clipping fails.
- **A single-page app** with path routes needs a server that falls back to
  `index.html`: use `serve.command` with the project's own preview server.
- **Em spacing tokens** (`--sp-1em: 1em`) are resolved at each element's own
  font size, so `margin: var(--sp-1em)` on a 24px heading matches as the token
  (0.2.2).

## Known limits

- Only routes are rendered, not states reached by a click (an open sheet, a
  menu, edit mode). A project that needs those keeps its own driven check, or
  gives each state a route.

- Hover states are not rendered; the source rule covers their motion for plain
  CSS only. Focus states are walked with the keyboard.
- Contrast reads the backgrounds of the element's ancestors. Text positioned
  over a sibling (an image under an absolutely placed caption) is compared
  with the ancestors, not with what is painted underneath.
- Automated checks cover only the measurable part of each criterion: whether
  content is lost at reflow, how easy a focus indicator is to see, and text
  over images need a person and a screenshot. 2.5.8's "equivalent control"
  exception cannot be detected: add an exception with a reason.
- A hit area enlarged by a pseudo-element is not measured; target size uses
  the element's own box.
- The browser's own focus ring (`outline-style: auto`) passes 2.4.7 and is not
  colour-checked.
- Shadow DOM is not entered.
- An off-scale value gets the nearest token as a hint. The rendered check
  cannot tell a raw `16px` from `var(--space-4)`; both render as 16px and pass.
- The icon box defaults to the icon's parent. Set `icons.box` to a selector when
  icons sit inside larger containers.
- Images, canvas, video, native screens and print are out of scope.

## References

`references/` holds the reasoning behind the design-guardrails skill's rules,
for a person or an agent to read before a decision the rules don't settle.
`references/motion.md` covers how Emil Kowalski approaches interface motion,
with worked examples from the portfolio.

## Tests

`npm test`: the pure classifier and the source rule against planted defects,
then the CLI end to end on `test/fixtures/bad` (one of each defect, must exit 1
and name each) and `test/fixtures/good` (must exit 0).

`test/fixtures/aa-bad` seeds one failure per 0.2 check in a light and a dark
theme (the contrast seed fails in the dark theme only); `aa-good` repairs each
and must pass at 100% coverage in every family.

Proven on the portfolio on 23 November 2026: the same 65 text treatments as its
own `check:design`, the same set exactly, and no colour outside its tokens beyond one listed exception.
