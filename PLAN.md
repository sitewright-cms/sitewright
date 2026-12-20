# SiteWright plan

The project's working checklist. Tick a step (`- [x]`) as soon as it is done, and add steps as they come up.
The rules are in [AGENTS.md](AGENTS.md#plan).

## Plan upkeep

- [x] Write PLAN.md from the open work in `docs/` and the release routine
- [x] AGENTS.md: every coding agent keeps PLAN.md current
- [x] CLAUDE.md imports `@AGENTS.md` instead of being a symlink to it

## Next release (when one is asked for)

- [ ] Handle open Dependabot PRs; diff the CSS and JS that published sites ship
- [ ] Run `node scripts/export-example.mjs --check` and integrate a waiting seed zip
- [ ] Run both E2E suites on an isolated slot (`scripts/e2e-deploy.sh`)
- [ ] Cut the release per RELEASING.md and tag the merge commit

## Lightbox: SmartPhoto 2 (re-evaluate in January 2027, see `docs/lightbox-smartphoto-2.md`)

- [ ] Check for upstream releases after 2.1.18 and whether the inertia timer still starts in the constructor
- [ ] Decide: migrate now or defer again, and record the decision in the doc
- [ ] Import `smartphoto` through its `exports` map; drop the polyfill aliases in `gen-vendor.mjs`
- [ ] Keep the 100 Hz inertia timer idle while the viewer is closed (patch the vendored copy or upstream)
- [ ] Use the `open` / `close` events instead of private state (`sp.data.hide`)
- [ ] Make the zoom cursor event-driven instead of the 500 ms poll
- [ ] Keep `showAnimation: false`; decide whether reduced motion also turns off the View Transition open
- [ ] Decide on rich captions: accept plain text (and document it) or render them ourselves
- [ ] Keep `watchForNewItems`; consider `addItem()` over rebuilding the instance
- [ ] Rework the overrides in `components.ts` for the `<dialog>` markup and the new stylesheet
- [ ] Update `lightbox.behavior.test.ts`; test every lightbox form on iOS Safari, Android Chrome and desktop
- [ ] Let Dependabot offer smartphoto majors again (`.github/dependabot.yml`)

## 1.0: put `docs/compatibility.md` in force

- [ ] Decide whether the authoring model freezes at 1.0
- [ ] Write an API reference for the Stable HTTP surfaces (request and response bodies)
- [ ] Add golden fixtures captured from a current release (the corpus holds only v0.13.0)
- [ ] Add a `### Deprecated` section to the CHANGELOG template
- [ ] Replace the pre-1.0 sentence in the CHANGELOG header with a link to `docs/compatibility.md`
- [ ] Decide whether the deprecated MCP names (`publish_project`, six from 0.93.0) go before 1.0
- [ ] Take the DRAFT status off `docs/compatibility.md`
