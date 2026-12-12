# The Biscuit site

The landing page of Biscuit: https://ember-workbench.dev/biscuit/. It is static and hand-written.
There is no build step. It follows the Ember Workbench brand rules
(https://ember-workbench.dev/BRAND.md).

| File                                      | What it is                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| `index.html`, `site.css`                  | The page. Pico and Prism come from a CDN.                                              |
| `logo.svg`, `favicon.svg`                 | The gem: two boards and the wafer that joins them.                                     |
| `social-card.png`, `apple-touch-icon.png` | Rendered by `_src/render.cjs`. Do not edit them.                                       |
| `_src/social-card.html`                   | The source of the share image.                                                         |
| `images/screen-*.webp`                    | Screenshots of the guide in the Brindlemoor livery. Made by `_src/livery/capture.cjs`. |
| `workbench-footer.css`                    | Written by the footer kit. Do not edit it.                                             |
| `llms.txt`, `robots.txt`                  | For agents and crawlers.                                                               |

The colour of Biscuit is purple: `#c084fc` (light, for the gradient and the eyebrow) and `#7e22ce`
(dark, for buttons and links on a light ground).

## Preview

```bash
python3 -m http.server 8766 --directory docs/site   # http://localhost:8766/
```

`guide/` is the guide app. It does not exist yet, so that link gives a 404 in a local preview.

## Change the page

- After a change of the headline or the gem, run `node docs/site/_src/render.cjs`. It needs
  Playwright with Chromium.
- The footer is between two markers in `index.html`. Do not edit it. Change
  `workbench-footer.json` at the repo root, then run `node scripts/workbench-footer/footer.mjs`.
  `node --test scripts/*.test.mjs` fails when the footer is not current.
- After a change of the components or the demo in the guide, run
  `LIVERY=A node docs/site/_src/livery/capture.cjs /tmp/livery`, then copy
  `/tmp/livery/A/screen-*.webp` to `images/`. It needs Playwright with Chromium and the `cwebp`
  command. `_src/screens.cjs` takes the same screens without a livery.
- Run `pnpm exec prettier --check docs/site`.
- Check the page as BRAND.md section 9 says: 1280 and 390 wide, light and dark.

## The live demo (WI-30)

`index.html` has a hidden section, `<section id="demo" hidden>`, with an empty `#demo-root`. To
add the demo: remove `hidden`, put the demo in `#demo-root`, add a "Live demo" link (`#demo`) to
the bar, and add `["Live demo", "#demo"]` to `workbench-footer.json`. Keep the demo out of the hero.

## Not done: add Biscuit to the Workbench

Biscuit is not in the family list yet. So `workbench-footer.json` has `"slug": null`, and the
footer says "More from Ember Workbench" and uses the local `logo.svg`. These changes go in the
`ember-workbench` folder of `joegaudet/joegaudet.github.io`:

1. `images/logos/biscuit.svg`: a copy of `docs/site/logo.svg`.
2. `footer/family.json`: add the tool, and raise `version`. Biscuit runs beside the app, so its
   kind is `app`:

   ```json
   {
     "slug": "biscuit",
     "name": "Biscuit",
     "kind": "app",
     "url": "https://ember-workbench.dev/biscuit/"
   }
   ```

3. `workbench-sites.js`: add `{ repo: 'biscuit' }` to `SITES`, then run
   `node ember-workbench/_src/sites.mjs`.
4. `_tests/tools.mjs` and a card on the Workbench page, in the Apps section.
5. `BRAND.md`, section 3: add `Biscuit` and `#c084fc` to the table of colours.

Then, in this repo:

1. Run `node scripts/workbench-footer/footer.mjs --from <the footer folder or its raw URL>`.
2. In `workbench-footer.json`, set `"slug": "biscuit"` and remove `"logo"`. Run
   `node scripts/workbench-footer/footer.mjs`. The footer then says "Part of Ember Workbench".
3. Each other Workbench repo updates its copy of the kit in the same way.
