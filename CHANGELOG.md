# Changelog

All notable changes to SiteWright are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The running version of an instance is reported at `GET /version` (baked into the release image; see
[RELEASING.md](RELEASING.md)). While pre-1.0, minor versions may include breaking changes.

## [Unreleased]

### Changed

- **Country flags show their official colours.** The flag set (flag-icons 7.8) corrects the colours of many national
  flags, among them Germany, France, Norway, Ireland, Australia and Namibia, and 7.9 redraws Canada's. A site shows
  the new flags after its next publish. Round flags (`flag:de-circle`) come from another set and stay as they are.
- **New icons**: 18 Lucide additions, among them `duck`, `egg-crack`, `clock-x`, `trowel` and `wardrobe`. `mountain` and
  `mountain-snow` are redrawn.

### Fixed

- **One agent's outdated sign-in no longer disconnects your other agents.** When a connected agent (MCP) presented a
  token that had been replaced already, SiteWright ended every agent connection the same user had to that project. Now
  only the sign-in concerned ends. Migration 0065 adds the columns for it; sign-ins from before the update end as before.
  A refused token renewal is now logged with its reason (expired, revoked or reused), without the token.
- **Date picker: clearing a date range leaves it empty.** The calendar's range mode could keep blank dates in the
  selection.

### Security

- **"Minify HTML" uses another minifier.** `html-minifier-terser` has eight open advisories, two of them high
  (GHSA-8hjf-fpv2-qp3w, GHSA-fqqw-8w82-9whr), and no fixed release. With this option on, crafted page content could
  hold up a publish for a long time or become active markup. SiteWright now uses the maintained `html-minifier` 5.6;
  it shortens boolean attributes such as `defer` and no longer adds end tags that the source left out.
- **`ws` 8.23.4** fixes two high advisories (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525), and `glob` 15, `minimatch`
  11.0.28 and `@isaacs/nonrecursive-glob-match` 1.1.13 fix six more (moderate or low). None of them handles visitor
  input in SiteWright.
- **`domutils` 4.1.2** fixes six advisories, two of them high (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr): deeply nested
  or crafted HTML could take excessive CPU time or overflow the stack.
- **`hono` 4.13.27** fixes GHSA-fchq-xxfc-3c5m (low), which only concerns its AWS Lambda adapter.

## [0.94.0] — 2026-12-19

### Fixed

- **The admin's animated background holds still on phones and tablets.** With a platform background set, the whole
  editor was slow on them: each frame draws the shader across the screen and makes the browser re-blur every frosted
  panel above it. Touch devices now show one still frame of it, as browsers that ask for reduced motion already did.
  Touch laptops report their trackpad and keep the animation. The background picker's preview still moves.
- **A chart's tooltip shows on the first hover after the chart loads.** On the statistics and search performance
  charts and the world map, the first hover after the figures arrived could show nothing.
- **The WAF measurement and the E2E test slots work on a Docker host that exposes only a narrow port range.** Test
  slots now use ports 2005–2009. `scripts/waf/run.sh` takes both of its ports from that pool (`--direct-port` picks
  the second) instead of adding 1000 to the first, which such a host cannot reach.

## [0.93.1] — 2026-12-17

### Fixed

- **The publish status follows the deploys to every target.** For a site served elsewhere (FTP, SFTP, git) it compared
  saved changes with the last build for Local Hosting. `get_publish_status` therefore told agents that the site was
  unpublished or had changes to deploy right after a successful deploy, and the Scheduled list warned about changes
  that were live already. A site whose only targets were never deployed no longer reads as published because of an old
  build. API addition: `targets` on `GET /projects/:id/publish`, each with `lastDeployedAt` and `upToDate`. `dirty` is
  true while at least one target lacks saved changes.
- **A page saved while a deploy runs is no longer forgotten.** The target counted as up to date although the save came too
  late for it, so neither the Deploy button nor the daily rebuild noticed. It now shows as a change to deploy.
- **Search performance: a closer look at a page or search works at Bing.** It always said "Bing could not be reached":
  the address went to Bing in quotation marks, as in Microsoft's samples, and Bing refuses those. When Bing refuses a
  single page, its clicks and impressions show all the same, without its searches.
- **Search performance: the searches of a page add up.** Google does not name searches that only a few people made, and
  often those brought the clicks, so a page with clicks could list only searches with 0. A last row now shows the clicks
  and impressions of the searches Google does not name.

## [0.93.0] — 2026-12-17

### Added

- **Notes for agents.** A project can carry its own conventions for AI agents (how to address visitors, how pages are
  named, what must stay as it is): Website settings → AI Agent → Notes. Every agent gets them before it
  starts: the assistant in the editor in its instructions, a connected agent from `get_scope` (with a member token,
  `get_scope` takes the `project`). An agent can save one too, when the user agrees to it. At most 6,000 characters,
  with version history, copied and exported with the project (an import never replaces notes that are there), and
  never a reason to publish. API addition: the content kind `agent_notes` (one entity, id `agent_notes`, `{ text }`),
  and an optional `agentNotes` in the export bundle.
- **Google fonts come with their italics.** Each weight you pick is downloaded upright and, where the family has one, in
  italics. Until now `<em>` text in a Google font was the upright face slanted by the browser. A visitor's browser loads
  the italic file only on a page that shows italic text. A font already in the library gets its italics when you pick
  the same weight again. `search_google_fonts` lists them as `italics`. The catalogue gained 27 families. Fonts brought in
  by a site import are still upright only: pick the family and set it as the heading or body font to get its italics.
- **Search performance: a closer look at one page or search.** In Statistics → Search performance, click a page to see its
  own clicks, impressions and position against the period before, its days, the searches that show it, and the countries
  and devices they came from. Click a search to see which pages are shown for it. Each opens the next. Bing gives these per
  week, without a comparison, countries or devices. The link to a live page is now the small arrow beside its name (on a
  phone, in the closer look).
- **Search performance lists up to 250 searches and pages**, 25 at a time with **Show more**, and says how many there are.
  Sorting a column covers all of them, not only the ones on screen.
- **Agents get both** through `get_search_performance`: `page` or `query` for the closer look, `limit` for longer lists.
  API additions: `GET /projects/:id/search-performance/details`; `limit` and `counts` on `GET …/search-performance`.

### Changed

- **A text colour you set on a brand colour is used.** `primary-content`, `secondary-content`, `accent-content` and
  `neutral-content` under Custom colors (`identity.colors`) were accepted and then overridden by the automatic choice.
  They now win, on buttons and in `text-primary-content` alike. ★ A site that sets one changes at its next publish:
  text on that colour takes the colour you chose. Dark mode still picks the text colour by itself where it
  lightens the brand colour. Nothing changes for a site that sets none.
- **Agent sessions cost far fewer tokens.** The instructions sent on connect are about half as long and the tool
  descriptions a third shorter; the rest is one `get_guide` away (new topics: `authoring`, `reports`). Tool results are
  compact, and four answer with less by default. ★ An agent or script that relied on the long answers asks for them:
  - `get_reference` lists names; pass `name` for entries or `section: "all"` for everything.
  - `get_components` lists the components; pass `type` for the contracts you need, or `"all"`.
  - `list_revisions` returns 10 per page as `{ revisions, total, next }`; pass `limit` (up to 100) and `before`. A row's
    author is `by`, and the author's user id is no longer sent.
  - `preview_page` sends one image per viewport; pass `images: 2` for two.
  - New: `get_page` takes `fields`, and `knownVersion` to skip a page that has not changed.
- **The agent guides are corrected:** archive links on translated sites, consent and cart texts, image options and
  one-page menus. They also explain icons, menus, shop, consent and import better.
- **Agents write a `<script>` only when you ask for one.** The instructions forbade it outright, although the
  platform allows it. `on*` handlers and `{{{triple-stache}}}` stay refused.
- **The editor is set in Inter on every computer.** It used whatever font the operating system offered, so labels were
  wider on one machine than on the next. The font ships with the editor; nothing is loaded from elsewhere.
- **All six project tabs fit on a phone**, from 360 pixels wide: the tabs sit closer together and their text scales with
  the screen (12 to 14 pixels). Their touch height stays at 44 pixels.
- **The editor is tidier on small phones.** The header shows the project's name instead of its first two letters, the
  "?" icons sit beside their headings instead of pushing the settings tiles out of shape, and the List/Grid switch of
  the File Manager, the buttons of the page editor and the brand colours in System Settings stay on the screen.
- **The built-in website's docs cover what is new:** scheduled publishing, data feeds and the `sw-feed` helper, AI images,
  notes for agents, search performance details, and today's MCP tools under their current names.
- **Rank tracking reads the top 30 at most.** Since 16 December 2026, Google shows page 4 and later only to people who are
  signed in, so no provider can read further. The depths are now Top 10, 20 and 30 (the new default), and projects set
  to Top 50 or 100 are moved to Top 30. With Bright Data and Apify, checks would otherwise have kept asking, and possibly
  paying, for pages that cannot be read. A keyword that ranked below 30 before now reads "Not in top 30", and the
  rankings view explains why. Earlier positions are kept. API change: `depth` 50 and 100 are refused.

### Fixed

- **YouTube videos play on hosted sites.** YouTube refuses to play when it cannot see which site embeds it ("Error 153"),
  and the platform withheld that. Sites served by the platform now send their address, never the path of the page
  (`Referrer-Policy: strict-origin-when-cross-origin`). The editor keeps the stricter setting.
- **Content with an entrance animation shows inside a dialog.** On a scrolled page it stayed invisible.
- **The consent banner shows up** on a site with a script in the head that waits for consent.
- **Merging into a draft entry over MCP no longer publishes it.**
- **The draft preview notices** an image moved to the Recycle Bin, and a shared snippet or template an admin edits.
- **Smaller fixes for site builders.** `sw-sort`, `sw-where` and `sw-group` take a nested field (`"data.date"`);
  `sizes="(max-width: 768px) 100vw, 50vw"` is accepted; a select field shows its placeholder; an SVG file with its
  animation on its own `<svg>` plays; a settings merge with an old key (`consent_title`) replaces the stored text.
- **Cloning a site is more accurate.** Captures leave out a closed side menu, `fidelity_check` compares a menu's links, and
  an imported font starts with the file for Latin text.
- **Editing a shared snippet or template marks the sites that use it.** The "changes to deploy" hint looked only at the
  project's own content, so a site kept showing as up to date while a changed library snippet waited to be published.
  Only sites that render the edited item are marked. The daily rebuild asks the same question, so it waits for a
  deploy on those sites, as it does after any other unpublished change.
- **A variable font is downloaded once.** Many Google fonts are one file for all weights, but a published page named a
  copy per weight, so a visitor loaded the same 40 to 50 KB for the text and again for the headings. Pages now name one
  file for identical copies. Existing sites get this at their next publish.
- **An entrance keeps its fade next to a hover effect.** An element with `data-sw-animation` whose own CSS said
  `transition: transform …` slid in without fading. It now fades at the entrance's pace, and the hover keeps its own.
- **Keyboard focus returns after a dialog or menu closes.** It went to the top of the page; now it goes back to the
  button, field or row it came from, also after "Discard changes?" is cancelled.
- **The menu button of the built-in navigation is three lines again**, not a dark square with lines cut out. New
  projects and the library copy get it; a site that already has the navigation keeps its own source (change
  `{{sw-icon "list"` to `{{sw-icon "list:bold"` there).
- **A long company name fits the built-in navigation.** On a phone it ran over the menu button and off both edges of
  the screen. It now wraps onto a second line, and what is longer still ends in "…". New projects and the library copy
  get it; a site that already has the navigation keeps its own source. The closed phone menu also no longer casts a shadow
  over the left edge of the page.

### Deprecated

- **Six MCP tool names.** Each tool was folded into the one that does the same job, so agents no longer pay for both
  descriptions in every session: `delete_content_bulk` → `delete_content` (`ids`), `delete_media_bulk` → `delete_media`
  (`ids`), `move_media_bulk` → `move_media` (`ids`), `import_image` → `import_media`, `create_media_upload` →
  `upload_media` and `create_media_replace` → `replace_media` (both return an upload URL unless the bytes are sent
  along). The arguments are the same. The old names are no longer listed, but a call to one still works and says which
  name to use.

## [0.92.0] — 2026-12-16

### Added

- **Scheduled publishing.** A page or a dataset entry can go live by itself at a set time, and come down by itself
  at another — and with it a banner, modal or section it holds. Times are set in Page settings → Schedule and on an
  entry with the date-time picker and one-click quick picks ("Tomorrow, 09:00", "1 week after go-live"), on the
  site's clock (the new Website settings → Site → Time zone, else the browser's), and stored in UTC. At
  each time the item is saved as published or draft (History shows it as made by "Schedule") and the project is
  deployed to all its deploy targets, as it is saved then. A target that fails is retried alone after 1, 5 and
  15 minutes; Deploy ▾ → Scheduled lists what is coming, how each scheduled deploy went, and retries a failed one. The
  page list shows when a page goes live or comes down. Agents set `publishAt` / `unpublishAt` and read the new
  `get_schedule` tool; through a token, setting a time needs the `deploy` capability. New routes (additions to the
  contract): `GET /projects/:projectId/schedule` and `POST /projects/:projectId/schedule/runs/:runId/retry`. See
  [docs/scheduled-publishing.md](docs/scheduled-publishing.md).
- **Scheduling, part two: one element, the daily rebuild, previews as of a date, failure emails.**
  - Any element — a banner, a modal, a section, a menu link — in a page, template, snippet or the site's shared parts
    shows and hides by itself with `data-sw-show-from` / `data-sw-show-until` (a time on the site's clock, a whole
    day, or a time with its zone). Outside its window it is removed from the built page, and the site is deployed at
    each time like a page's go-live. A time that cannot be read leaves the element out, and the Scheduled list names
    it. Every build now reads ONE clock, so `sw-date 'now'` and `sw-where … 'now'` agree across a build.
  - Website settings → Site → **Daily rebuild** redeploys the site every day at a set time, so date-dependent content
    stays current. It is skipped, and says why, while saved changes are not deployed yet.
  - The site preview has a **Today** control: choose a scheduled time, a quick pick or any date, and the preview is
    rebuilt as the site will be then, on the same page. Each upcoming time in Deploy ▾ → Scheduled has a **Preview**
    link to it. Members only; share links always show today. A project gets 30 new moments per 10 minutes (each
    rebuilds the whole site); past that, `preview-url?asOf=` answers 429.
  - When a scheduled deploy fails for good, everyone on the project is emailed through the platform's mail server:
    what it was for and which target failed — not the target's error, which only those who may deploy see in the
    Scheduled list (switch: Website settings → Site → Email when a scheduled deploy fails).
  - Through a token, a new element time or switching the daily rebuild on needs the `deploy` capability, like a
    go-live — on a save, a text patch, an import and a restore.
  - API additions (no new route): `GET /projects/:projectId/schedule` also returns `problems`, `dailyRebuild` and
    `failureMails`, items of kind `element` / `rebuild` and each run's `notified`; `GET /projects/:projectId/preview-url`
    takes `?asOf=`. Migration 0061 adds the `schedule_moments` table, the failure-mail columns on `schedule_runs` and
    a partial index for the daily rebuild. See [docs/scheduled-publishing.md](docs/scheduled-publishing.md).
- **AI-generated images.** An instance admin sets up Cloudflare Workers AI (a free daily allowance, then billed to the
  Cloudflare account) and/or OpenRouter (more models, billed to its credits) in System Settings → AI Assistant → AI
  images, picks the model drafts and finals use, the models a request may name instead, and how many of each a project
  may make a day. Each project has an AI images switch, off by default, in Website Settings: agency staff (an admin or
  a developer) switch it, and a project's own members see and switch it too once the project has its own AI agent
  key. Nothing that acts through a token — an MCP agent, the on-page assistant, an API key — can switch it. Even while
  it is on, an agent's instructions tell it to make an image only when the person it works for asks for one (it may
  suggest one); it generates with the new `generate_image` tool, sees a preview of what it made, and reads the state
  with `get_image_generation`. Each image is stored as an ordinary media asset in the `ai-images` folder, records the
  model and the prompt, and is marked as AI-generated inside the file (IPTC "trained algorithmic media", the
  machine-readable marking the EU AI Act asks for), a mark every size the site serves keeps. A day's allowance is
  claimed before the service is called; a request the service refuses gives its slot back, one that fails in a way
  that may still have been charged does not.
- **What an AI image costs, before it is made.** System Settings → AI images shows every model's price for a draft
  and for a final. OpenRouter prices come from the prices it publishes, read again every six hours; Cloudflare prices
  come from its rates, including how many images its free daily allowance covers. Each model also shows what its
  images have actually cost on average over the last 90 days. A few recommended models come first, each saying what
  it is for: free drafts, free finals, budget, balanced, lettering and premium. Every other model is behind "Show
  all", cheapest first. A new set-up lets requests name the recommended models worth naming (budget, balanced and
  lettering, never premium). A chosen model its service no longer lists is called out, so an administrator can
  replace it. OpenRouter finals now ask for 1.5K instead of 2K where a model offers it: about 2.4 megapixels, close
  to a Cloudflare final, for $0.07 instead of $0.10 on FLUX 3 Image. A project's AI images tile and
  `get_image_generation` show each model's price too.
- **Statistics show which way the numbers moved.** Visitors, Pageviews, Bot pageviews and Goals in the Statistics
  tab now carry an arrow and the figure for the same number of days just before (the 30 days before the last 30),
  under the same device and country filter, as Search performance does: green up, red down, grey for bots. Every
  period ends today, which is not over, so the day it is matched with counts for the share of the day that has
  passed (at 06:00 UTC, a quarter of it); comparing part of a day with a whole one would show a drop until
  midnight. No arrow is shown when the site was not yet counting for all of the period before, and a filtered goal
  total is compared only when both are whole numbers (never "fewer than 3"). `get_site_stats` returns the same
  figures as `previous`.

### Changed

- **Redirects say what their status codes mean.** The status picker reads "301 · Permanent", "302 · Temporary",
  "307 · Temporary, keeps form data" and "308 · Permanent, keeps form data" instead of the bare codes, and a note
  under the rules explains the difference. The Redirects tile shows each rule's code with its meaning, and its
  summary counts the temporary rules ("2 temporary (302/307)"); a 308 is permanent, so it no longer counts there.
  On a phone a rule's status gets its own line.
- **Agents no longer read "a list" as "a grid of cards".** The core agent instructions listed repeating content in
  layout words ("service cards", "pricing tiers"), and the lists agents built became one card repeated in a grid. They
  now say that a dataset is how content is stored, not how it looks: its rows take whatever form the page calls for.
- **Dependency refresh** (Dependabot #1358, #1360 and #1364). Each resolves to the version Dependabot proposed:
  `@fastify/static` 11.0.0, `dom-serializer` 3.2.0, `domutils` 4.1.2, `lighthouse` 13.7.0, `isomorphic-git` 1.45.3,
  `nodemailer` 10.6.4, `playwright-core` and `@playwright/test` 1.65.2 (the same Chromium 159 build), `isbot` 5.2.5,
  `crawler-user-agents` 1.89.0, `lucide-react` 1.88.0, `lucide-static` 1.89.0, `simple-icons` 16.40.0, `jose` 6.3.1,
  `vite` 8.4.2, `@vitejs/plugin-react` 6.3.1, `typescript-eslint` 8.75.0, `turbo` 2.11.14, `globals` 17.15.0,
  `@testing-library/user-event` 14.6.14, and the editor's Inter and Space Grotesk fonts 5.3.1 (same font files).
  - Published pages: the HTML writer now writes a `>` inside an attribute as `&gt;`, as in a class like
    `[&>[data-sw-part=tablist]]:flex-col` on an element the build rewrites. Browsers read both as the same class. The
    SiteWright website and the Northwind fixture were built with both versions and compared file by file: that
    escape is the only difference in the HTML, and every stylesheet and script is byte-identical.
  - lucide-static 1.89 adds 41 icons and removes none. Of the 550 icons whose markup changed, 511 draw the same
    pixels. 15 that sites draw as Lucide outlines are redrawn: the navigation arrows and mouse pointers get rounder
    corners, and bike, person-standing, accessibility, unlink, send-horizontal, bug-play and app-window-minus are
    refined. Icon search finds the same icons for 234 common words; "divide" no longer finds the two split-square
    icons, because Lucide moved that word to new icons, but "split" still does.
  - Site import: a Bootstrap or Material `person` icon still becomes the head-and-shoulders user icon. Lucide 1.89
    adds an icon of its own named `person`, a full figure, and the importer would have used it instead. The
    importer's own list of icon names now comes before a Lucide icon of the same name. Of 23,230 icon names
    checked, no other name that mapped before maps differently.
  - Statistics: OpenAI's Codex CLI now counts as a bot, and Google's feed fetcher is recognised in one more spelling.
    No browser is counted differently.
  - Lighthouse 13.7 no longer depends on Sentry's packages. `@fastify/static` 11 changes one default, `dotfiles`,
    which the editor's file server already sets explicitly.

### Fixed

- **Generating an AI image answered its request twice.** The second answer came after the first had ended, so it only
  logged a warning, but a second answer racing the response hooks has taken the server down before. Each generation
  now answers once. The `generate_image` tool also tells an agent what to do when its call times out: a final can
  take longer than an MCP client waits, and the image is usually still made and charged. The agent finds it in the
  media library instead of paying for it again.
- **A restart no longer waits for open editor tabs, and the tabs keep refreshing after it.** Each open tab holds the
  project's live change stream, which never ends by itself, and a graceful shutdown waits for every open request: one
  tab held every restart or update for the full 10 seconds until the shutdown's failsafe forced the process out. The
  stream now ends as shutdown begins, and the tab reconnects to whichever server answers next. A tab whose reconnect is
  answered by a reverse proxy's 502 while the server is down (where the browser gives up for good, and the tab stopped
  live-refreshing until it was reloaded) now opens the stream again, after a growing pause.
- **The editor's lists no longer miss a change made while their live stream was not open.** The stream sends changes
  as they happen and keeps no history, so a change made just before it opened, or while it was reconnecting after a
  restart, never reached the view: the Pages list (and the forms, data, files, history, preview and publish views)
  showed the old state until the next change or a reload. Each view now reads its data again whenever the stream
  opens. A page open for editing is left as it is, and a change to it is still caught when it is saved.
- **An assistant turn running during a restart is stopped cleanly and says so.** It was cut off when the failsafe
  ended the process, without a word and before its clean-up ran. It now stops the way a cancelled turn does (its
  access token revoked, what it used metered) and reports "The server is restarting, so this was stopped. Send it again
  in a moment." The same applies to an AI clone run.
- **A quick double Escape closes two stacked dialogs, not one.** A dialog that was closing stayed the top one until its
  exit animation had finished and it was gone, and swallowed every Escape (and ⌘S) meant for the dialog beneath it:
  pressing Escape twice over the page settings closed the settings and left the page editor open. A dialog now hands
  the keyboard to the one beneath as soon as its close is confirmed.
- **Site search no longer indexes pieces of class names, and the SEO audit reads such headings right.** A class with a
  `>` in it, such as the Tailwind child variant `[&>p]:mt-2` that agent-built pages often use, ended the tag early for
  the reader that collects a page's text for the search index. The rest of the class was indexed as words of the
  page: a search for "underline" found it, and the class turned up in result snippets. The SEO audit's heading
  outline read such a heading as `span]:text-primary">Our work`. Both now look past a `>` inside a quoted attribute.
  A site's search index is corrected at its next deploy.

## [0.91.4] — 2026-12-10

### Fixed

- **`import_image` / `import_media` copy a file the instance itself serves.** An agent building a site from another
  project's photos passes their addresses (`https://<your instance>/media/<project>/…`), and every one was refused
  with "a non-public URL was blocked": the instance's own hostname often resolves to a private address (a LAN host
  behind a reverse proxy), which the download guard rightly refuses. Such an address is now read inside the server,
  from the same public route a visitor would get it from, so it copies exactly what anyone could already download,
  and nothing a visitor could not. An image is copied at its original size (a `size` named in the address is kept),
  and the copy is named without the source's asset id. Every other address still goes through the guarded download.
  The same fix applies to "Import from URL" in the File Manager.
- **The page-speed audit no longer fails the dimmed submit button of an incomplete form.** A form with a required
  field opens incomplete, so the platform dims its submit (40% opacity) until it is filled, on purpose. Lighthouse
  measured that state on every page load and reported low contrast, and agents "fixed" it by restyling the
  platform's cue. The audit now checks a copy of the page without the dim, so the button is judged as the author
  styled it: a submit whose own colours fail is still reported. The published site is unchanged, and the agent guide
  and the `pagespeed_audit` description now say to leave the dim and the required-field dots alone.

## [0.91.3] — 2026-12-09

### Fixed

- **Pausing a data feed no longer looks as if it stops every read when it doesn't.** "Fetch on schedule" and "Fetch on
  deploy" are separate switches: a feed with its schedule off is still read before every publish and deploy while the
  other is on (by design: that is how a feed is read only when the site is published). The editor showed such a feed
  as "Paused", and the MCP tools told agents that `enabled: false` "pauses fetching", so an agent asked to stop a feed
  left its publish-time reads on. The feed's state now says "At the next publish or deploy", the switch says "Off: read
  only before a publish or deploy", and the MCP tools and docs say that stopping every read takes both switches off.

## [0.91.2] — 2026-12-08

### Fixed

- **A PageSpeed audit's Chrome no longer outlives a server that dies mid-audit.** Chrome ran detached, so a server
  killed during an audit (out of memory, `kill -9`) left it running for good, with its profile in the temp dir. A
  small guard process now kills it and removes the profile when the server dies, whatever kills the server. It
  checks that the process really is that audit's Chrome first, so a recycled process id is never hit.
- **Stopping the server during a PageSpeed audit now shuts it down gracefully.** The Chrome launcher's own signal
  handler used to end the process at once, cutting short the server's drain of in-flight requests.
- **Every PageSpeed audit left 6 zombie processes in the container, never cleaned up until it restarted.** The
  image now runs a small init (tini) as process 1, which cleans up after any process that outlives its parent
  and passes the stop signal on to the server, so shutdown stays graceful. Measured on the release image: 0 left
  after audits, deploys and both end-to-end suites.
- **The temp directories of a job interrupted by a crash are removed at the next start, every kind of them.** The
  boot sweep knew 3 of the server's 14 kinds, so a crash mid-deploy left the deploy's SSH private key, as well as
  built sites and uploads, in the temp dir indefinitely. A test now fails if a new kind isn't covered.

### Changed

- **Test runs leave nothing behind.** The api, cli and image-pipeline test runs now keep every temp file, including
  the browsers and servers their tests start, in one directory per run, which the run removes. If a run is killed,
  the next run removes it. Before, a complete run left 44 entries (42 MB) in the temp dir, and a killed run also left
  a Chrome running.

## [0.91.1] — 2026-12-08

### Changed

- **Dependency refresh** (Dependabot #1338, #1339 and #1340). Each resolves to the version Dependabot proposed:
  `daisyui` 5.8.3, `vanilla-calendar-pro` 3.4.2, `lucide-react` and `lucide-static` 1.84.0, `simple-icons` 16.39.0,
  `crawler-user-agents` 1.87.0, `isbot` 5.2.4, `sharp` 0.35.6, `isomorphic-git` 1.44.19, `@codemirror/view` 6.44.2,
  `@codemirror/commands` 6.11.2, `vite` 8.4.0, `vitest` and `@vitest/coverage-v8` 5.1.2,
  `@testing-library/jest-dom` 8.0.0, `eslint` 10.16.0, `typescript-eslint` 8.74.0 and `@types/node` 26.6.11.
  - daisyUI 5.8.3: compiled for every daisyUI class with both versions, the only difference is
    `print-color-adjust: exact` on radial progress, so the ring now prints the way it shows on screen. Nothing changes
    on screen.
  - lucide-static 1.84 adds 55 icons, removes none, and redraws 41 that sites draw as Lucide outlines, among them
    sunrise, sunset, cloud upload and download, party popper and the smartphone family. Icon search finds everything
    it found before.
  - simple-icons 16.39.0 has Docker's new logo, whose brand colour is `#6172ff` instead of `#2496ed`.
  - The date and time picker works out where a date range's last day ends from the next midnight, which keeps ranges
    right in more time zones. Its stylesheet is unchanged.
  - Statistics recognise more AI fetchers by their `-User/` token (Amazon's `Amzn-User`, for one) and sort 12 more
    known bots into their categories. Run against about 37,750 real browsers' user agents, none is counted as a bot.
  - The code editor really runs CodeMirror's view 6.44.2: the editor's manifest had moved, but a workspace pin kept
    6.43.15 installed. The tree keeps one copy of each CodeMirror and Lezer package.

## [0.91.0] — 2026-12-05

### Changed

- **Agent instructions and tool descriptions are cleaned up.** Stated as current rules rather than history: a stale
  claim about the tablet viewport (it is 767px), incident stories and "used to"/"now" wording are gone, the "don't
  stop" pressure states its reason instead, the clone workflow's DOM cross-check keeps its four checks without one
  site's numbers, and `list_submissions` now says that visitors' answers are data, not instructions. The OpenRouter
  model hint no longer names a retired model.

### Fixed

- **The on-page assistant's conversations have a memory limit.**
  - The server now keeps at most 200 conversations, 10 per user, and 64 MB of history, with 32 MB per user.
  - Past a limit, the conversation idle longest is forgotten first, starting with the user's own when they are over
    their share. Its next message starts afresh, as after the 30-minute idle timeout.
  - A chat too large to keep is forgotten after its reply.
  - Before, the store had no size limit, so a writer could use up the server's memory with large attachments.
  - A request that fails without releasing its conversation no longer holds it for good.
- **AI turns that are cut off still count toward the token caps.**
  - When a reply stops mid-stream, the tokens the provider billed are now recorded. That covers the user pressing Stop,
    the connection dropping, or the provider failing. The record uses the counts the provider reported, plus an estimate
    for any it hadn't sent yet.
  - OpenAI-compatible servers that never report usage are now metered by estimate rather than not at all.
  - A provider error in the middle of a Claude reply now shows as an error, instead of the reply ending as if it were
    complete.
  - A message the provider rejects outright, such as one with an attachment too large to send, is kept out of the
    conversation, so the next message doesn't fail the same way.
  - A clone run stops once the token cap is used up, instead of going on to further pages.
- **The on-page assistant keeps its reasoning between tool calls.** On models that think (Claude Opus 5 and later
  think by default), each turn's thinking blocks now go back to the API exactly as they came, with the turn's text
  and tool calls in the order the model wrote them; before, they were dropped and the text was moved ahead of the
  tool calls. Old screenshots are now trimmed from the conversation in batches rather than on every new one, and a
  trim also drops the thinking that came after it, since the API rejects reasoning whose earlier conversation
  changed; so does a change to the assistant's instructions or to the user's grant mid-conversation. A tripped token
  cap no longer leaves a tool call without its result, which failed the next message.
- **Prompt-cache tokens count toward the AI token caps.** Anthropic reports cached tokens apart from the input, so a
  cached prompt went largely uncounted. They are now recorded and counted at their price next to an ordinary input
  token: a cache write as 1.25 tokens, a cache read as 0.1. Long assistant sessions use up a cap faster than before.
- **OpenAI-compatible models: a refusal is reported.** A response stopped by the provider's content filter, or a
  streamed refusal, now shows the "declined" message instead of ending as a silent "done", and its tool calls are
  not run.
- **The on-page assistant is ready for models that think by default.** With Claude, the default reply limit is 16,384
  tokens (was 8,192), because thinking counts toward it and a large page edit was cut off before it finished;
  OpenAI-compatible models keep 8,192, which more of them accept. A request the model declines now says so in the chat
  instead of ending as a silent "done", and a message declined before anything happened is dropped from the
  conversation, so a rephrased one is not declined along with it. A clone run reports the refusal and moves to the
  next page; the copy-writing endpoint answers 422 instead of returning empty text.
- **The on-page assistant's prompt cache keeps hitting across a conversation.** The page the user is looking at (and
  any highlighted text) now travels with their message instead of changing the system prompt on every page switch,
  which made the whole conversation miss the cache. Highlighted text is quoted so it cannot pose as another line of
  context. Cache reads and writes are reported on the chat's usage event.
- **The on-page assistant and clone runs get instructions that fit them.** They are told they are already connected,
  instead of being sent to tools and prompts they do not have (`get_scope`, `login`, `clone_site`), and the chat-panel
  reply style now reaches only the on-page chat rather than every MCP client.

## [0.90.1] — 2026-12-02

### Fixed

- **LinkedIn feeds fill in a busy day's posts.** Bright Data reads LinkedIn dates as whole UTC days (measured
  2026-12-01), so a fill for the posts a full fetch skipped got the held post at its end back first and, at one post
  per fetch, gave the rest of that day up. A fill now asks on top for the held posts its window's last day brings back
  and takes as many missing ones with them (seven posts in a day, at one per fetch: three quiet fetches). A read crowded
  out by posts the feed does not keep (Instagram too) asks for that many on top next time instead of giving the day
  up, and a window that brings back a post from before it is closed, not read again on every quiet fetch.

### Security

- **ws 8.23.1 fixes GHSA-37g9-w4hg-h9qr** (high): a peer that floods Ping frames while it stops reading could make
  ws buffer the replies until the process ran out of memory. ws is under the database client (remote libsql URLs
  only) and Lighthouse's connection to its local Chromium; neither talks to visitors.

## [0.90.0] — 2026-12-01

### Added

- **Data feeds fill in posts on quiet fetches.** A fetch that finds fewer new posts than *Posts per fetch* spends the
  rest at once on posts the feed is missing: first any posts a busy day skipped (a fetch that came back full, with
  more posted since the last one), then posts older than the oldest held, until the feed holds *Posts kept*. A feed
  set up with 10 per fetch and 30 kept holds 30 posts after three fetches, even when the page posts nothing new. It
  stops when there is nothing older, or once it has read three times *Posts kept* looking for the kinds of post the
  feed keeps; keeping more posts later starts it again. Through Bright Data for all three networks, and through Apify
  for Facebook (Apify's Instagram and LinkedIn readers cannot read older posts). Only feeds that fetch on schedule
  fill in. A fill never changes the feed's shown state, a failed one pauses filling for a day, and a deploy does not
  wait for one.

- **Data feeds travel with a project export, import and duplicate**: their settings, the posts they hold (entries
  and media, as before), where their reads had got, and the JSON feed's document. The imported feeds pick up where
  they were, at their next scheduled time: the first read asks only for newer posts, and none is stored twice. Until
  now an import dropped the feeds and their datasets. An RSS or JSON address, which can carry a key, travels whole only in an export by agency staff;
  from anyone else's export those feeds come in paused, asking for their address again.

### Changed

- **A data feed fetch with nothing new costs nothing through Bright Data (Facebook and Instagram).** Each fetch asked
  again for the newest post the feed held — and an Instagram fetch for every post of the day before and that day —
  and Bright Data billed them. A Facebook fetch now starts a second after the newest post read, and an Instagram fetch
  leaves the posts held out by id (measured: an empty answer, which is not billed).
  LinkedIn takes no ids to leave out and its dates are loose, so a quiet LinkedIn fetch still costs about one post.
- **Kinds of post a feed does not keep are no longer read where the provider can skip them**: Instagram reels
  through Bright Data when videos are not kept, and LinkedIn reposts and quote posts through Apify when shared posts
  are not kept. Elsewhere they are still read (and paid for) and then dropped, but never read again.
- **System Settings → API providers: each provider starts collapsed**, showing only whether it is set up and what it
  is used for; its uses are switched with toggles, as everywhere else. So is an analytics integration's "Load without
  consent", the last plain checkbox among the settings.

### Fixed

- **Apify Instagram fetches are booked at their real cost**: the "post details" charge on every post was missing from
  the platform's count, so the budget saw about two thirds of the spend.

## [0.89.0] — 2026-12-01

### Added

- **Data feeds: a site's latest Facebook, Instagram, LinkedIn and RSS posts, kept up to date without publishing.**
  Agency staff set a feed up per channel in Website settings → Data feeds: the page, account, company/profile or
  feed address, the provider, the schedule (once a day by default), how many posts a fetch reads and how many are
  kept, and which kinds of post to keep (text, images, videos, links with their preview, shared posts). Posts land in
  the channel's own dataset (`social_facebook`, `social_instagram`, `social_linkedin`, `social_rss`), with their text,
  link, date, images and videos downloaded into the media library; the entries can be edited, and a later fetch never
  undoes an edit. Fetches run on a schedule (from every hour to once a week) and, when switched on, before every
  publish and deploy, so the site goes out with the newest posts. `{{#sw-feed "facebook"}}` shows them through markup the author writes, with a loading state and an
  entrance animation; published pages then ask the platform for newer posts on their own. No Meta or LinkedIn app is
  needed: Facebook, Instagram and LinkedIn are read through Bright Data or Apify, either of which reads all three the
  same way, and RSS costs nothing. Clients see each feed's state. A feed's media ships in its own folder,
  `_assets/social/<channel>/`. Also available over MCP (`get_social_feeds`, `configure_social_feed`,
  `fetch_social_feed`, `remove_social_feed`); the set-up tools answer agency staff only. See docs/social-feeds.md.
- **The JSON feed.** `{{ website.json_data }}` now comes from a JSON feed in Website settings → Data feeds, fetched on
  the same schedules and before deploys, and kept between fetches (a failed fetch keeps the last good document). The
  JSON data URL in the Site tile is gone from there: a project that has one keeps using it until a JSON feed is set
  up. The JSON feed form starts from that address, and setting the feed up clears it from the website settings and
  fetches the document at once.
- **API providers in System Settings.** DataForSEO, Apify and Bright Data are each set up once, and each is allowed
  only the uses an admin ticks: keyword tracking and/or social feeds. A use still in place (keyword tracking's provider,
  a feed) cannot be taken away until it is switched elsewhere.

### Changed

- Website settings → Images: the thumbnail cache is cleared with a trash icon beside the upload size cap (its tooltip
  says what it does).
- **Videos and audio files open in the file manager's preview, as images do,** instead of in a new tab: played in
  place (with the video's poster), with their type, size and embed URL, Replace file and Open original. ← and → step
  through the folder's videos, or its audio files; a focused player keeps the arrow keys for seeking.
- **Keyword tracking chooses its provider among the API providers allowed for it.** Its credentials moved to the API
  providers section, and "Test saved credentials" with them (`POST /admin/rank-tracking/test` is now
  `POST /admin/api-providers/:provider/test`). Stored credentials carry over, allowed for keyword tracking.

- **New installations come with the SiteWright website as their example project.** The first start used to import
  "Example Project", the Northwind Web Studio demo. It now imports "SiteWright", the platform's own site: its pitch,
  16 feature pages, 16 live component showcases and 34 pages of documentation, with screenshots and screen videos
  of the editor. It stays a project like any other, to open, study, publish to Local Hosting or delete. Its
  Production URL is the official site, so a published copy names sitewright-cms.github.io as its canonical address;
  change it in Website Settings to publish the project as a site of your own. It is the only example project, and
  the image grows by about 29 MB, mostly the videos. Existing installations are unaffected, as the seed only runs
  on an empty instance.
- **Dependency refresh** (Dependabot #1323, #1324 and #1325). Each resolves to the version Dependabot proposed:
  `daisyui` 5.8.2, `vanilla-calendar-pro` 3.4.1, `lucide-react` and `lucide-static` 1.77.0, `simple-icons` 16.38.1,
  `crawler-user-agents` 1.71.0 (two new bots, and Datadog's synthetic checks in their newer spelling),
  `@fastify/rate-limit` 11.3.0, `isomorphic-git` 1.44.18, `terser` 5.51.4, `vitest` and `@vitest/coverage-v8`
  5.1.1, `typescript-eslint` 8.73.0, `jsdom` 31.0.1, `pnpm/action-setup` 6.1.1, and patch releases of
  `@fastify/multipart`, `@fastify/static`, `nodemailer`, `openid-client`, `jose`, `turbo` and
  `@testing-library/user-event`.
  - daisyUI 5.8.2 reorders its components and themes internally. Compiled for every daisyUI class with both
    versions, the stylesheets set the same properties in the same order; the one addition is
    `print-color-adjust: exact` on avatars, so they keep their colours when printed.
  - The date and time picker's popup now closes when Tab leaves it, moves focus past a hidden arrow when tabbing in,
    and keeps the date and time when its field is disabled while it is open.
  - lucide-static 1.77 adds 51 icons, removes none, and redraws 19, among them the clock badges and the
    fold and unfold arrows. Icon search finds everything it found before.
  - simple-icons 16.38.1 has Netlify's new logo, whose brand colour is black (`#000000`) instead of teal.

### Security

- **cross-spawn 7.1.2 fixes GHSA-ghv9-86vm-4v8m** (critical): command injection through a batch file's arguments,
  on Windows only. SiteWright runs on Linux, where cross-spawn behaves as before.
- **glob 14.0.6 fixes GHSA-qxr8-q827-836c**: brace expansion in `ignore` patterns had no limit. The last copy of
  glob 13, under Lighthouse's error reporting, moves to 14; no pattern here comes from a visitor.
- **`@fastify/static` 10.1.12** fixes a listing of denied dot-directories (GHSA-7533-p376-8gg5), which needs
  directory listing, which SiteWright never turns on. **`@fastify/multipart` 10.1.9** stops a JSON request body from posing
  as an uploaded file. **isomorphic-git 1.44.17** drops the credentials when a git push is redirected to another
  origin.

## [0.88.0] — 2026-11-29

### Added

- **A git deploy shows how far it has got.** Deploying to a git target (GitHub Pages and the like) showed only
  "Pushing to gh-pages…" under a moving bar until it finished. The deploy window now follows each step: the files
  being staged (150/317), packing, the upload as megabytes of the whole with its measured speed, and then "Waiting for
  GitHub to receive and accept the push…". It ends on what was sent and how long the push took. Over SSH it counts
  git's own objects, as git reports no total size.
- **"How to deploy to GitHub Pages"**, a button on a git target's form. It opens the steps from an empty GitHub
  account to a live site: the `<owner>.github.io` repository, a fine-grained token that can write to that repository
  only (a link fills in most of it), this target's fields, the first deploy, GitHub's own Pages switch, and the
  site's Production URL. Once the form holds a GitHub repository, the steps name it and link straight to its
  settings, and they warn when the repository would serve the site in a sub-folder.

### Changed

- **A large git deploy is no longer cut off at a minute.** The whole push had 60 seconds (120 over SSH), so a site
  too large to upload in that time failed partway through an upload that was still moving. A push now fails when
  nothing moves for a minute (two over SSH), when the remote has not answered five minutes after receiving the whole
  push, or after 15 minutes in all. Packing the site, which happens on the server, no longer counts against it.
- **Search results look like results.** Each one now sits on a faint card that deepens when it is hovered or
  focused, in light and dark alike. The tint follows the site's own theme: the old hover colour followed the
  visitor's system setting instead, so on a site switched to dark by its theme toggle it was invisible.

### Fixed

- **A shop's card checkout shows its order summary properly.** After a buyer chose to pay by card, the step that
  confirms the order showed the server's figures as bare text: lines and amounts ran together ("Total24.00"),
  without the shop's currency symbol, above a plain grey Back button. It now shows as a card under the checkout
  button: each line and its amount in two columns, the total ruled off, amounts with the shop's currency symbol on
  the side the shop chose (or, in a market, that market's currency), then Pay now and a quiet Back. The progress
  line under the checkout button ("Checking availability…") no longer leaves a gap when it is empty. A published
  site picks this up on its next publish.
- **Site search results open the page they name.** Every result linked into the site's internal runtime folder
  (`/_assets/_sw/features/…`), so clicking one gave a "not found" page, in the preview and on a published site
  alike. Results now link to the page itself, whether the site is served at a domain root, in a sub-folder or under
  `/sites/<slug>/`. A published site picks this up on its next publish.
- **A search box is no longer indexed as page content.** On a site with a search box on many pages, its "nothing
  matched" message was indexed on each of them: every one matched a search for those words, and the message showed
  up inside other results' snippets. Search boxes are now left out of the index.

## [0.87.0] — 2026-11-29

### Changed

- **The editor stays smooth on a computer without a graphics card.** Every editor surface is frosted glass, and
  without a GPU the browser redraws that blur in software each time anything behind it moves. One pulsing
  status dot behind an open dialog was enough to hold the editor at about 4 frames a second. When the browser
  has no GPU to give the page (a virtual machine, a remote desktop, a blocked graphics driver), the editor now
  turns the blur off and keeps the surfaces' translucent colour. The same scene then runs at about 30 frames a
  second, and nothing on screen moves. An animated platform background (set by an admin from System Library →
  Animated backgrounds) shows as a still image on such machines, as it already did for anyone who asks their system for reduced motion.
  - **The editor decides by itself.** It asks the browser for a graphics context that must not be drawn in
    software. A browser that blocks WebGL on purpose (a policy, a privacy setting) is treated the same way and
    loses only the blur. To override the guess in one browser, set `sw:render` to `gpu` or `software` in its
    local storage (the browser's developer tools → Application → Local storage).

- **The product name is spelled "SiteWright" everywhere.** The platform's own default name, its authenticator
  and passkey labels already said SiteWright, while the README, the docs, the logo, the editor's tab title, the
  sign-in and authorization pages, emails, the MCP and CLI texts said "Sitewright". All of them now say
  SiteWright, and the logo lockups are redrawn with the capital W. A name an admin set (System settings → Branding) is
  untouched, and so are lowercase identifiers: the `sitewright` command, the `@sitewright/*` packages and
  addresses. Generated files carry the new spelling from the next publish: the comment heading `.htaccess`,
  `contact.php` and the component scripts, and the author name of git deploys.

## [0.86.1] — 2026-11-28

### Fixed

- **Snippets can read the page's parent, its child pages and other pages.** A page reads `page.parent`,
  `page.children`, `page.code`, `pages.…`, `item.…` and `{{sw-page-url}}` only when it uses them. The platform
  used to check the page's own code alone, so the same reference inside a `{{> snippet}}` the page includes came
  out empty, with no error: a hero snippet's back link to the parent page was blank, and a snippet listing
  `pages.features._attributes.children` showed an empty grid. The built-in `page-vars` recipe had the same
  problem. The check now also reads every snippet the page or its template includes, snippets those include
  in turn, and the header, footer and sidebars. It works the same in the editor preview and on the published site.
  - **The `@root.` form counts too.** `@root.page.parent`, `@root.page.children` and `@root.pages.…` are how a
    snippet reaches the page from inside a `{{#each}}` loop, and they were missed even in the page's own code.
  - **You no longer need to pass these values in.** `{{> page-hero parent=page.parent}}` still works.
  - **A dynamic include cannot be followed.** `{{> (lookup …)}}` names its snippet only while rendering, so pass
    such a snippet the values it needs, as above. Quoted names (`{{> "page-hero"}}`) are followed like bare ones.
  - **A page that uses none of these still costs nothing extra.** A snippet that exists but is not included
    does not count, and the size limits are unchanged. A publish whose snippets read too much from other pages
    now stops with the same clear error as a page that reads it directly.

- **An agent can save a page over 1 MB through the remote MCP endpoint.** `/mcp` had no size limit of its own,
  so it refused anything over 1 MB while the editor saves up to 4 MB: a 1.1 MB page saved in the editor and failed
  from an agent, reported as "internal error". `/mcp` now accepts what the content routes accept, and a request
  that is still too large says so.
- **Help texts and agent guides now say what the product does.**
  - The API key form called a `member` key "read-only". A member key can write; only importing a website needs an
    owner key.
  - The connect-an-agent steps (System Settings → Agents, the agent details dialog) pointed to "Settings → API
    Keys". Project tokens are under **Account Settings → Access keys**. They also told you to use
    `switch_project`, which only works in the `sitewright mcp` CLI bridge: over the remote endpoint you reconnect
    the agent to pick another project. The agent instructions and the tool's description now say so.
  - Keyword rankings (`get_rankings`) were described as Google or Bing. Rank tracking checks Google only.
  - The template reference showed `{{sw-control}}` with a positional path and said it renders the value on the
    published site. It takes `target="…"`, and the chip is removed on publish. It also left out
    `{{sw-theme-toggle label="…"}}`, and said `page.children` stops at 500 children: the limit is 2,000, or about
    2 MiB of child data.
  - The import guide said owners import websites in the editor and that imported pages are drafts. Importing is
    done by an agent or the API (the editor screen was removed), and imported pages are saved as published.
    `ai_clone` reported that "the site was published"; it never deploys, and now says so.
  - The navigation guide said a header or footer slot can hold `{{> nav-footer}}`. Slots render without
    snippets, so that markup has to sit in the slot itself, which is how new projects start.
  - Datasets have 18 field types, not 15 (docs) or 17 (README).
  - `SW_RENDER_WORKERS` defaults to 1, 2 or 3 workers depending on the memory limit, not always 2. Storage &
    backups is under System Settings → **Ops**.
  - The nginx example capped every request at 210 MB "for project imports". A project import can be up to 32
    GiB, so the example now raises the cap for `/projects/import/zip` only.

- **SVG shapes with the morph animation (`data-sw-svg="morph"`) show up straight away.** Animated SVG parts are
  hidden until their animation starts, but nothing ever un-hid a morph shape, so it changed shape out of sight and
  only appeared after about nine seconds. A morph shape now shows its starting shape from the first moment and
  changes into its target in view. Adding `class="sw-svg-shown"` to work around this is no longer needed (it does
  no harm). Every other SVG animation is unchanged.

- **The date picker follows the site into dark mode.** The picker chose light or dark once, when the page loaded,
  so a visitor who switched the site to dark with the theme toggle (or whose system switched while the page was
  open) still got a white calendar on a dark page. It now changes along with the site, whether it is open or
  closed. Its dark look is also the site's own now (the page's dark background and text colours) instead of a
  navy panel of the calendar library's. A site that sets its background in `oklch()` or another modern colour
  format no longer gets a dark calendar on a light page. The light calendar is unchanged.

- **Image map triggers elsewhere on the page show the hotspot's tooltip where it belongs.** On a map whose
  tooltips follow the cursor, an element with `data-sw-imap-trigger-object-…` or `data-sw-imap-show-tooltip-…`
  opened the tooltip under the cursor, on top of the trigger itself, where it flickered or disappeared. It now
  opens at its hotspot and stays there. Two more trigger fixes:
  - A trigger names a HOTSPOT, never a floor. When a hotspot and a floor (artboard) share a name, the trigger
    acts on the hotspot. A floor's name on its own no longer switches floors: it used to switch to that floor
    and show nothing. To switch floors from the page, use `data-sw-imap-change-artboard`.
  - A trigger naming a group opens the group's tooltip (when the group has one), and no longer stops every
    other trigger on the page from working.

  Hovering the map itself behaves as before.

- **Renaming a dataset now updates everything that uses it.** Renaming a dataset with "update all references"
  (or the `rename_dataset` tool) rewrote its entries and the loops in pages and templates, but other places kept
  the old name, with no error:
  - **Reference fields** still pointed at the old name, in other datasets and in the dataset itself, so the
    entry editor showed "No target dataset set" instead of the entries to pick from.
  - **Snippets and the site's header, footer and sidebars** kept `dataset.<old>` loops, and pages kept
    `{{item.<old>.<key>}}` lookups, so they rendered nothing.
  - **Data files** (`website.dataFiles`) were published as an empty list.
  - **A dataset a client picked with a dataset dropdown** (`{{sw-control as="dataset"}}`) stayed on the old name.
  - **The dataset's copy for another language** (`team_de` for `team`) kept its name, so pages in that language
    showed the main language instead.

  All of these are now updated in the same step, and the language copy is renamed with the dataset
  (`team_de` → `staff_de`). A save made in another tab while the rename runs is kept, not overwritten. The rename
  is refused, and nothing changes, when:
  - one of the new names is already taken, or a dataset under the new name already exists for one of the site's
    languages (pages in that language would switch to it);
  - the dataset (or its copy for a language) belongs to a widget used on the site, such as the hero slider's
    `hero`, because the widget only finds its settings under that name. The message says where the widget is
    used, and the dataset's display name can still be changed;
  - a template or snippet from the shared library that the site uses reads the dataset by name, because the
    library is shared with other sites and is not rewritten. "Rename slug only" still works.

  The start-up step that renames old dataset names written with hyphens (`faq-list` → `faq_list`) now renames a
  dataset before its language copy, so the pair stays together. A dataset it may not rename for one of the
  reasons above is left as it is, and the server log says which one and why.

- **A shop or a paid booking works on the site's own domain.**
  - **Calls are passed through to the platform now.** On a custom domain or `<slug>.<SW_SITES_DOMAIN>`, the cart's
    checkout, its anti-bot challenge, the thank-you page's order status and a booking page's **Pay** button weren't
    passed through. A site built without the platform's public URL calls them on its own address, so they reached
    the site's pages and failed with "not found". They now reach the platform; the site's own pages under `/pay/`
    stay the site's.
  - **The buyer comes back to the site's own address.** After paying, the provider returns the buyer to the
    site's Production URL (Settings → Website), as bookings already did, so set it only once the site is live
    there. If there's no Production URL, the buyer returns to where the platform hosts the site.
    - Before, a shop never used the Production URL. A site on the business's own server sent the buyer back to the
      platform's copy of the shop.
    - A site hosted at `/sites/<slug>/` lost that prefix, which sent the buyer to the platform's front page.
  - **No address means a clear refusal.** With no Production URL and no `SW_PUBLIC_URL`, a checkout used to fail
    with "internal error" after the stock was already held. It's now refused before anything is held, and an
    agent's `list_payment_providers` names the problem in advance.

## [0.86.0] — 2026-11-28

### Added

- **Demo copies.** A remote deploy target (FTP, FTPS, SFTP or Git) can be marked **Demo copy**. Its deploys
  show the site's forms, cart, checkout, thank-you page and booking working in the browser while nothing is sent
  anywhere, for a public showcase on GitHub Pages, say, or a preview for a client.
  - **A small script answers them in the page,** only on the pages that use them:
    - forms show their success message;
    - a checkout is priced as the live checkout would charge it (the site's own prices, shipping and tax, per
      market), and its thank-you page reads it as paid;
    - the booking widget offers sample times and can book and cancel.
  - **The build leaves out every receiver:** the platform's addresses, the statistics counter, email,
    `contact.php`, third-party and WhatsApp delivery, the cart's WhatsApp, mailto and payment-link channels,
    captchas, the consent manager's managed analytics integrations, and search engine verification tags.
  - **A demo deploy never changes what checkout charges.**
  - **Turning a target that has already been deployed into a demo copy needs a confirmation**
    (`demoAck: true` over the API).
  - **Everything else stays live:** the same project deployed to Local Hosting or any other target.
  - **Editing a deploy target keeps when it was last deployed,** unless the edit points it somewhere else (another
    repository, branch, host, account or folder). Every edit used to clear it.

  See [docs/deployment.md](docs/deployment.md#demo-copies-of-a-site).

### Fixed

- **A site deployed to GitHub Pages through a Git target now keeps its styles and files.** Pages runs a branch
  through Jekyll, which leaves out every folder whose name starts with `_`, so the site's `_assets/` folder (its CSS,
  scripts and files) was missing and every page rendered unstyled. Git deploys now add an empty `.nojekyll` file
  at the site root, which turns that processing off. Other Git hosts ignore the file.

- **Animated backgrounds keep their colours in dark mode.** The dark theme writes its brand colours as `oklch()`,
  and the shader read those as black, so every animated background on a site with themes turned black when a
  visitor switched to dark (or arrived with dark already chosen). Colours in any format the browser understands
  are now converted to sRGB for the shader; `rgb()` and hex colours are read exactly as before.

## [0.85.0] — 2026-11-26

### Added

- **Animated backgrounds: a Neuro Noise preset** (`data-preset="neuro-noise"`), ported from Paper Shaders (Apache 2.0)
  to our own WebGL runtime. Glowing, slowly shifting filaments in three colours: slot 1 the glow, slot 2 the bright
  cores, slot 3 the background. At the default intensity it renders like Paper's original to within 3/255 per colour
  channel. It scales with the section rather than the screen, so its thumbnail in the picker looks like the section,
  and it takes the usual speed, intensity, angle and `auto` colour settings; the pointer does not move it. Paper's
  license and notice are in `packages/blocks/vendor-src/paper-shaders/`, and the shader that ships names its source
  and license.

### Changed

- **The Docker image is about 100 MB smaller.** Its `node_modules` no longer carries files that nothing reads at
  runtime: type declarations, source maps, READMEs and changelogs, and Tailwind's WebAssembly fallback (the image
  uses Tailwind's native scanner). Every package's `package.json` and license file is kept, so image scanners and
  license notices see the same packages as before. CI checks both on every build of the image.

## [0.84.1] — 2026-11-24

### Fixed

- **DataForSEO: a result left behind Google's redirect read as Google's, so the site was not found.** DataForSEO now
  resolves Google's `google.com/goto` redirect links in its results (its notice of November 2026), and returns a link
  it could not resolve as it came. The tracker took such a link for a google.com result, so the site's own result
  counted as a miss. It now reads the link by the address shown under the result and asks Google for the page, as it
  already did for Bright Data and Apify (0.83.1). Re-reads of checks stored before 0.83.0 now ask DataForSEO for
  resolved links (`resolve_goto_urls`), with up to a minute to answer. A re-read that DataForSEO does not answer in
  that time, or will not resolve, is read the usual way. Re-reads go four at a time, so a "check now" waits for at
  most one round, and they stop for the pass when a round reads nothing. Usual reads are unchanged. The tracker never
  sent `stop_crawl_on_match`, which DataForSEO rejects from 30 November 2026, so nothing else needs changing.

## [0.84.0] — 2026-11-23

### Changed

- **Dependency refresh** (Dependabot #1289, #1290 and #1291). Each resolves to the version Dependabot proposed:
  `daisyui` 5.7.50 → 5.8.1, `sanitize-html` 2.18.2, `nodemailer` 10.6.0, `openid-client` 6.9.0, `isomorphic-git`
  1.44.14, `playwright-core` and `@playwright/test` 1.65.1 (and the image's headless Chromium with them, 158 → 159),
  `motion` 14.14.0, `lucide-react` and `lucide-static` 1.73.0, `simple-icons` 16.38.0, `jsdom` 31.0.0, `vite`
  8.3.8, `eslint` 10.15.0, `crawler-user-agents` 1.67.0 (one new monitoring bot), and patch releases of
  `@fastify/static`, `@codemirror/lint`, `isbot`, `mmdb-lib`, `jose`, `turbo`, `typescript-eslint` and
  `@testing-library/user-event`.
  - daisyUI 5.8 changes a few components on a site's next publish. Each component was rendered with both versions
    and compared pixel by pixel. Themes, the exclusions and the neutralised `aria-current` styling are unchanged.
    - An alert with text and a trailing button but no icon puts the button at its end, not right after the text.
    - A compact vertical timeline with `timeline-snap-icon` sits at the start edge, not in the middle.
    - A daisyUI component placed directly in a `footer` keeps its own layout: a carousel scrolls sideways instead
      of stacking. Menus, links and nav columns in a footer look the same.
    - Joined inputs keep their focus and hover stacking. Lightning CSS used to drop those two rules as invalid.
    - Pages with many components get smaller CSS; daisyUI no longer emits duplicate rules.
  - lucide-static 1.73 adds 37 icons, removes none, and redraws the question-mark icons. It also moved the tags of
    `square-arrow-out-up-right` to a new name, `square-arrow-up-right-exit`. Searching "external" or "link" then
    stopped finding `arrow-square-out`. The new name is now an alias of `arrow-square-out`, so it is found again.
  - jsdom 31 reads CSS values back the way browsers do (`translate3d(0px, 100px, 0px)`, `inset(100px 0px 300px)`,
    `6px` for `0.375rem`). Five tests compared those spellings; they now compare the values, and pass on jsdom 30
    and 31.

### Fixed

- **Bright Data checks stopped early, before Google's list ended, and missed sites ranked further down.** Each
  results page is a search of its own, and Google answers some from a shorter list than others. On 21 November 2026,
  page 8 of one search, asked six times, came back four times past the end of a 66-result list and twice with nine
  results and a next page. A check read on such an answer ended at 66 results when Google had about 140. A page that
  ends the list, other than the first, is now asked up to three more times, and the check reads on from the first
  answer that goes on. A list that really ends costs three more requests. In a real test the same day, one of two
  reads of that search reached 95 results, where every read before had stopped at 66; the other still ended at 67.
- **"Not in the N results read" said the same thing for two different cases.** A check now records why it read fewer
  results than its depth. When Google's answers ended, it reads "Not in the 74 results Google returned". When the
  check stopped short (the budget ran out that day), it reads "Not in the first 20 results", noted "The check stopped
  there". Checks recorded before this keep "Not in the N results read". The rankings API and the `get_rankings` tool
  carry the reason as `listEnded`.

### Security

- **sanitize-html 2.18.2 fixes three advisories** (GHSA-2rjc-9xvg-45j7, GHSA-6wrv-5cp6-h3c5, GHSA-8g6g-w2rq-xcmc).
  Rich text allows no `svg`, `math` or `style`, so only the first reaches it: a `<![CDATA[` section, which the
  editor never writes, used to be dropped whole and is now sanitised like the rest of the text.

## [0.83.1] — 2026-11-20

### Fixed

- **A keyword's ranking page read as the site's home page for most results from Bright Data.** Google wraps many
  results in its own redirect, `google.com/goto?url=…`, which names the page nowhere. The address Google shows under
  them names only the site, and its breadcrumb holds the site's own labels, not the path. For the site's own result,
  SiteWright now asks Google where the redirect leads, without following it, and records that page when it is on
  the tracked site. On 20 November 2026, 6 of the 9 keywords found for one site read as its home page. Apify results
  get the same treatment. Checks recorded before this fix keep the home page.

## [0.83.0] — 2026-11-18

### Added

- **Bright Data as a rank-tracking provider, and the one to choose for a small market.** System Settings →
  Integrations → Keyword rank tracking now offers Bright Data's SERP API, with an API key and a SERP API zone. Its
  searches run through a connection in the keyword's country, so the positions are the ones people there see.
  DataForSEO searches from its own servers abroad. For a Namibian company's own name it found the site nowhere in 84
  results, while Bright Data, Apify and people searching from Namibia all saw it first. Every Bright Data account gets
  5,000 free requests a month; after that, a results page costs $0.0015 on pay as you go. The setup guide under
  Statistics → Search rankings now leads with Bright Data, and System Settings says which zone settings to choose
  (Full JSON; no custom headers, with which failed requests are billed too). Results Google wraps in its own redirect
  (`google.com/goto`, on some pages every result) are read by the address Google shows. A search Bright Data could
  not run (an empty answer, when Google challenged its connection) costs nothing and is tried again after 16
  seconds. See [docs/rank-tracking.md](docs/rank-tracking.md).
- **Apify as a second rank-tracking provider.** System Settings → Integrations → Keyword rank tracking now offers
  Apify's Google Search Results Scraper beside DataForSEO, with an API token as its only credential. Searches
  that share every setting go out as one run, the budget books the listed price and then the run's real charge,
  and each run is capped at twice its estimate or at $0.50, the least cap Apify accepts. Apify has no list of
  places, so new keywords are tracked by country; keywords already tracked for a city keep it. Google's own "Map"
  link, which Apify lists as the first result of a local search, is not counted. See
  [docs/rank-tracking.md](docs/rank-tracking.md).
- **Rank tracking for thousands of keywords.**
  - **Time-limited passes:** each pass sends for at most three minutes. Anything left goes out on a pass 30 seconds
    later, and "Check now" goes ahead of a scheduled pass instead of waiting for it.
  - **Same-day retries:** a search the provider could not run, and did not charge for, is tried again an hour later,
    at most twice more that day.
  - **Confirmed drops:** a keyword that ranked on its last check and now reads "not found" is read once more five
    minutes later, and that second reading is the one recorded, because results vary from one request to the next.
    This applies with every provider; the second reading costs what the first did.
  - **Bright Data in parallel:** Bright Data reads 10 searches at once by default, up to 20 (System Settings →
    **Searches at once**). A keyword several projects track in the same place is read once, and its cost is shared.
  - **Daily figures for admins:** System Settings → Integrations → Keyword rank tracking shows the last 7 days per
    provider: checks, found, not found, failed, retried, confirmed, pages and cost.
  - **Load test:** in a simulated run of 5,000 keywords across 100 projects, every keyword was checked once, every
    position read right, and the charges matched what the checks cost. See
    [docs/rank-tracking.md](docs/rank-tracking.md#many-keywords).

### Changed

- **A rank check reads further results pages only while the site has not turned up.** It reads page 1, then 2,
  then 3–5, then 6–10, and stops at the page where the site appears or where Google stops. A site on the first page
  now costs one page instead of ten. The depth (now Top 10, 20, 50 or 100) sets how far a check goes when the site is
  not found, and the setup form says how many pages that is at most. Each stage is booked against the budget before
  it is sent. A check the budget stops partway is recorded with what it read: "Not in the 20 results read".
  Projects set to Top 30, which is no longer offered, were moved to Top 50.
- **A web application firewall in front of SiteWright is no longer recommended.** [docs/waf.md](docs/waf.md)
  now says so, and why. `docs/waf/sitewright-before.conf` is now the list of exceptions for a WAF that stays
  anyway: it leaves the editor's and agents' paths alone entirely, plus one rule each on the statistics
  beacon, local apps' sign-in, passwords and payment webhooks. With nginx, the guide routes those paths
  around ModSecurity instead and limits bodies to 1 MB where it stays on, because ModSecurity holds a
  whole body in memory before it refuses it (measured: 150 MB took the WAF from 157 to 493 MiB). The 0.82.0
  file instead exempted requests by the format of their credential, which was too complex and too fragile
  to recommend.

### Fixed

- **Keyword rankings jumped between a good position and "not in the top 100".** Two reasons, both fixed:
  - **The site's own featured snippet was not counted.** Google does not repeat the snippet's page among the
    ordinary results below it, so on days the site held the snippet it read as not listed. Positions now count
    as Google and Search Console count them: the snippet is position 1, marked "featured snippet", and the
    ordinary results after someone else's snippet start at 2.
  - **A short results list read as "not in the top 100".** Since Google stopped serving 100 results at once, a
    deep check is fetched ten at a time, and Google often stops after a few pages. Each check now keeps how many
    results came back. A miss in a short list reads "Not in the 30 results read", and the chart shows it as a
    dashed mark below them instead of a fall to the bottom.

  The DataForSEO checks of the last 29 days are read again from DataForSEO's stored results, free of charge, so
  the recent history follows the same rules. Older checks keep the earlier reading.

### Security

- **The dependency audit accepts a high advisory in the build and test toolchain alone, while no fix exists.**
  A ReDoS in `picomatch` (GHSA-fc5q-39xc-vjpf), reached only through vite, vitest and typescript-eslint and
  with no fixed release, blocked every merge. Such an acceptance is honoured only while a production-only
  audit does not report the package: the moment it reaches the server's dependencies, the advisory blocks
  again. Critical advisories are never accepted, and an acceptance that no longer matches still fails the gate.
  GitHub has since withdrawn the picomatch advisory, so its acceptance was removed.
- **The editor's and agents' API checks who is calling before it reads a request body.** Each route used to
  check the session or access key only after the body had been read and parsed, up to 4 MB for a save and
  60 MB for a message to the on-page agent, so anyone could make the server do that work on every request.
  Writes under `/projects`, `/admin`, `/account` and `/invites`, and calls to `/mcp`, now refuse a request
  without a valid credential (401) first. One answer changes: a dead access key on a route that only accepts
  a signed-in session now gets 401 instead of 403.
- **Agents' upload links check the link before they store the upload.** An unknown, expired or used link
  was refused (404) only after the upload had been written to disk.

## [0.82.0] — 2026-11-17

### Added

- **Running behind a web application firewall: a guide and a ready-made exclusion file.** A WAF running the
  OWASP Core Rule Set at its defaults refuses:
  - a fifth of the editor's saves;
  - agents' page writes and uploads;
  - large imports, and every upload over 12.5 MB;
  - the statistics beacon;
  - sign-in from the CLI and from MCP clients on the user's machine.

  [docs/waf.md](docs/waf.md) lists what breaks and why, measured with CRS 4.30 in front of both end-to-end
  suites, an agent session and real-world public traffic. It covers the exclusion file
  (`docs/waf/sitewright-before.conf`), what that file costs, how to route uploads around the WAF, and what
  to exclude when a WAF can only exclude by path. `scripts/waf/run.sh` repeats the measurement.

### Changed

- **Dependency updates (9 development packages).**
  - **Icons for published sites:** Lucide 1.66 → 1.70 adds 30 icons and removes none. Sixteen of the new
    ones are new names for existing glyphs, such as `triangle-exclamation-point` for `alert-triangle`. Three
    are redrawn (`chef-hat`, `circle-letter-j`, `square-letter-j`), and a site that uses one shows the new
    drawing after its next build. The editor's icon search now offers the new names for warning-style icons;
    the old names still work. Simple Icons 16.37 redraws the Python logo's path; the mark looks the same.
  - **Also updated:** vitest and its coverage plugin 5.1, @playwright/test 1.65, and in the editor build
    vite 8.3.6, @vitejs/plugin-react 6.3 and @tailwindcss/vite 4.3.5 (the version sites already build with),
    plus jose. No new package enters the dependency tree.

## [0.81.0] — 2026-11-16

### Changed

- **Dependency updates (14 packages).**
  - **Tailwind CSS 4.3.3 → 4.3.5:** published sites' stylesheets change slightly on their next build:
    empty `var()` fallbacks gain a space, the `group-*` / `peer-*` selectors are rewritten for faster style
    updates, daisyUI's button-group (`.join`) rules move into a top-level `@scope`, and Safari's `@property`
    fallback is detected correctly again. Every class the example project uses, plus every `/`-modifier
    class in the repository, rendered the same computed styles in Chromium before and after, at rest,
    hovered, checked and focused.
  - **Security fixes:** basic-ftp 6.2.6 fixes a path traversal in a download helper (not used here), and
    @fastify/multipart 10.1.8 sanitizes the temporary file's extension.
  - **Also updated:** @fastify/rate-limit, @fastify/static, @simplewebauthn/server (passkey origins must now
    be ASCII; ours come from the request host and always are), chrome-launcher, isomorphic-git,
    nodemailer, playwright-core 1.65 (its own headless Chromium in the image), and in the editor
    lucide-react and motion.

- **Site builds can run beside the server instead of on the thread every request waits for.** A preview,
  publish or deploy build runs on a worker thread, at a lower CPU priority than the server, so while builds
  run the server keeps answering. On by default on instances with 2 GiB of memory or more.
  - **Measured with the stress suite at 2 GiB / 6 CPUs**, the whole plan up to ten agents with uploads,
    cold previews, screenshots, PageSpeed audits, publishes and exports: no memory kill and no request
    refused. The preview after an edit took 1.1 s with four agents and 3.1 s with six plus the heavy work
    (median), a publish 1.8 s, and the health check answered within 7 ms (90% of requests).
  - **Below 2 GiB it stays off unless you turn it on** with `SW_BUILD_THREADS=1`. At 1.5 GiB with threads
    on, the heavy phase got faster: preview 4.3 s instead of 6.2 s, health check within 5 ms instead of
    137 ms. But the memory peak rose by about 100–150 MB, because a thread is a second copy of the build
    engine and more work happens at once. Under the deliberately overloaded extreme phase that was enough
    to run the container out of memory in 3 of 5 runs, while builds on the main thread survived every run.
    `SW_BUILD_THREADS=0` turns threads off on a larger instance.
  - **One build per thread, kept warm.** Builds run at most one per thread, publishes, deploys and site
    zips ahead of queued previews. A thread is reused while warm and stops after 30 seconds idle. A new
    one starts only while the server's memory budget has room for it.
  - **A build always has somewhere to run.** If no thread is free, a thread cannot start, gets stuck
    starting or stops mid-build, the build runs on the main thread. This works on any number of CPUs,
    including one.
  - **A site too large for the instance's memory fails as a build** ("this site is too large to build in
    the memory this instance has") instead of taking the whole server down.
  - The output is byte-for-byte what a build on the main thread produces: compared file by file on the
    example project, for previews and minified publishes.
- **Builds wait for memory and for each other more sensibly, with or without threads.** Each build reserves
  room in the server's memory budget while it runs, so other heavy work sees it. A second build waits while
  memory is short, and one build always runs. A publish, deploy or site zip goes ahead of queued preview
  builds: with one build slot and six agents' previews queued, a publish used to wait 145 s (median), and
  now waits 2.3 s.
- **Project export zips and site zips are compressed off the main thread.** Compression used to run in
  JavaScript on the thread every request waits for. Zips are still standard DEFLATE archives, readable by
  every tool that read them before, including Java's streaming reader, and every file in them is
  world-readable (0644) so an unpacked site works on any web server.

### Fixed

- **A generated image variant is never left half-written.** Variants are written to a temporary file and
  renamed into place, so a build that stops mid-write (out of memory, a crash) can no longer leave a
  truncated image that the next build would reuse.
- **Under heavy parallel load the server no longer runs itself out of memory.** A stress test on a
  1.5 GiB, 6-CPU container (agents editing with the preview open, big photo uploads, cold previews,
  screenshots, PageSpeed audits, publishes and exports at once) got the container killed for running out
  of memory in both runs before this change, in the heavy phase or the extreme one. With it, the run
  finished every phase, the health check answered within 0.11 s for 90% of requests throughout (1.2–2.4 s
  before), and CPU and memory came back down as soon as the load stopped.
  - **At most a few whole-site builds run at once:** two on a 1.5 GiB instance (one below 1 GiB, three
    below 4 GiB, four above). A preview, publish or deploy build past that waits its turn, fairly between
    projects, and is never refused. Each build holds its pages in the server's memory, and nothing limited
    how many ran: about 20 did under that load. Operators can set `SW_SITE_BUILDS` to change it.
  - **Image processing uses at most two threads per image.** With the container's memory allocator it
    used one thread per core of the HOST machine, whatever the container was given, and every thread
    holds its own buffers. Six photos encoding at once needed 1.3 GB that way; now they need 0.6 GB, and
    they encode slightly faster. Operators can set `SW_IMAGE_THREADS` to change the limit.
  - **Builds that run at the same time no longer bypass the memory check.** Each build could always
    encode one image, even with no memory free and above the limit on encodes at once, so ten builds ran
    ten large encodes unchecked. Now only one encode on the whole instance runs without the check (so
    every build still makes progress), and a build that has none running goes first.
  - **The memory each image encode reserves matches what it really uses** (about 100 MB for a 24-megapixel
    photo to WebP, 160 MB to AVIF; it reserved 76 MB for either).
- **Previews come back faster when several agents are working.** The same stress test: with 6 agents
  editing beside the heavy work, the preview after an edit took 7 s instead of 43 s (median). Under the
  heaviest load builds now queue instead of piling up, so the slowest ones still take minutes there.
  - **The platform's own scripts are minified once, not on every build.** Every build re-minified the same
    ~20 runtime scripts: 28% of a preview rebuild's time, all of it on the thread every other request waits for.
  - **The minified-CSS cache keeps the stylesheets every page shares.** It threw them out as fast as each
    page's own one-off stylesheets arrived, so they were minified again on almost every page.
- **A slow stock-photo provider no longer holds up the search.** Openverse has been answering slowly since
  about 20 October (5–17 seconds a search, sometimes a gateway timeout, an outage on Openverse's side), and
  an "All" search waited for every provider with no time limit. So Unsplash, Pexels and Pixabay results
  stayed off the screen for as long as Openverse took.
  - **An "All" search waits up to 8 seconds for every provider.** After that it shows what has arrived
    and says which provider did not respond, as it already did for a provider that failed. If nothing has
    arrived yet, it shows the first provider that answers.
  - **No provider call waits more than 30 seconds,** in an "All" search, in a search of one provider, in
    the key test in System settings, and in the lookup an import starts with. That is longer than Openverse
    itself takes to give up (it answers "gateway timeout" after about 17 seconds), so any answer it can
    still give arrives; only a request that would hang is cut off. A search nobody answered in time now
    says so ("openverse did not answer within 30 s — try another provider, or again later") instead of
    waiting indefinitely.

## [0.80.0] — 2026-11-13

### Changed

- **A cold single-page preview loads its images about three times as fast.** Measured with 60 new photos
  (2400×1600) on one page: every image loaded in 1.3–1.4 s instead of 3.7–3.8 s, and none was refused as busy
  (37 were before). The single-page preview now gets the image handling the whole-site build got in 0.79.0:
  - **The images of a page you preview are encoded the way a build's are:** several at once while there is
    free memory for them, under the same limits that keep a build from running the server out of memory.
    When that room is taken they use the public limit of three at a time, as before. When that is full too
    they wait their turn instead of being refused, for up to 30 seconds and up to 64 images at once; past
    that an image is refused as busy, as before, and the page asks for it again a few seconds later.
  - **This applies only to the images on the pages a member just previewed, for ten minutes.** Every other
    image is handled as before.
  - **On a small server it is faster too:** with four threads, 3.7–4.1 s became 1.9–2.1 s.
  - The preview also reads the project's media list once instead of twice, and groups dataset entries
    without copying the list for every entry (5,000 entries took 16 ms per preview).
- **The OAuth "Approved" page is quieter.**
  - **No button is highlighted when it opens.** "Copy Callback URL" is no longer focused, so its focus ring
    is gone. **Enter still copies the callback URL,** on HTTPS and on plain-HTTP instances alike, and the
    button stays unringed afterwards.
  - The heading reads **"Approved — finish on <host>"**, with the host in the brand's primary colour
    instead of the gradient.
  - The sentence under the heading ("Most clients … expires in 10 minutes") is gone.

### Fixed

- **The editor's single-page preview shows AVIF images when the site uses AVIF.** With AVIF chosen for the
  project, or as the instance default, the whole-site preview and the published site serve `{{sw-image}}` as a
  `<picture>` with an AVIF version. The single-page preview ignored the setting and always showed plain WebP.
  It now follows the same rule, in the page and in the header, footer and sidebars.
- **Images on a large page no longer stay broken in the single-page preview.** That preview encodes each image
  size the first time it is shown, three at a time with up to 20 waiting per project, and it loads every image
  at once. So a page with many new images got some of them refused as "server busy", and they stayed broken
  until a reload. A refused image is now asked for again a few seconds later, up to ten times over about a
  minute, so the images arrive batch by batch. Only this instance's project images are retried, never SVGs
  or other sites' images, and the page's markup is not changed.

### Security

- **`hono` 4.13.17 and `@hono/node-server` 2.1.6,** pinned past six new moderate advisories (middleware
  bypasses in `hono`'s router, `mount()`, `csrf()` and `validator('form')`; a path-separator bypass and a
  crash on a reset WebSocket upgrade in `@hono/node-server`). Both come in through the MCP SDK, whose Node
  transport uses them. The platform's MCP endpoint runs the SDK's web-standard transport, which loads
  neither, so nothing the platform runs changes.

## [0.79.0] — 2026-11-10

### Added

- **Agents can import any file by URL: `import_media`.** It takes every file the File Manager takes and stores
  it the way an upload would:
  - images are optimized (up to 15 MB) and SVGs sanitized;
  - a **font becomes a usable font**, named by the family, weight, style and fallback the agent gives (before,
    a font by URL landed as a download-only file no typography slot could use);
  - video and audio play inline;
  - **PDFs, documents and archives** are downloads.
  Video, audio, PDFs, documents and archives may now be 200 MB when the URL names the extension (`.pdf`, `.zip`,
  `.docx`…), the same as an upload; before, only video and audio could pass 15 MB. A URL with no extension (a CDN
  id such as `…/v/8f3a`) stays at 15 MB but now gets the right extension from the file's type; before, such a
  video or PDF was refused after the whole download. Bytes behind a `.mp4` name that are not
  video are kept as a download, never served as a playable video. `import_image` still works and is now the same
  tool, so prompts that name it keep working.
- **When an agent cannot reach an upload link, it sends you to the File Manager.** claude.ai's code sandbox only
  reaches allowlisted domains, so its upload to the instance is refused even though every tool call works. Each
  upload link (`create_media_upload`, `create_media_replace`) now comes with what to do instead:
  - a file up to 256 KB goes inline;
  - anything bigger, the agent asks you to upload it in the File Manager of that project (named, with the folder),
    or to use **Replace file** on the named file for a replacement, and finds it afterwards;
  - it does not retry or hotlink the original, and it tells you which domain you could allow in the sandbox
    instead.

- **Statistics tables sort by any column.** Click a header in Search rankings or in Search performance's Top
  searches and Top pages to sort by it; click it again to flip the order. The first click puts the best first:
  the most clicks, impressions and click-through, position 1, the biggest climb, A to Z. A row with no value
  (a "—") stays last either way. In the rankings, a keyword outside the checked results sorts below every
  position and one not checked yet goes last; an opened keyword keeps its chart under it. Each table opens on
  the order it always had (keywords A to Z, the most clicked first), and that header shows it. The sorted
  column has an arrow, and on wide screens the others show a faint one. The Trend sparklines have no single
  value, so that column does not sort. The headers are buttons, so the keyboard sorts too, and screen readers
  hear the order (`aria-sort`). On every screen size the tables are the same size as before.

### Changed

- **A cold full-site preview builds about twice as fast.** Measured on a copy of a 1,085-page project with
  7,692 images, in a 768 MB container: 16–22 s → 9 s with its thumbnails cached, and 31–32 s → 12 s when 339 of
  them had to be encoded. Every one of the preview's 11,271 files is byte-identical to before. No extra workers:
  the build stopped doing per-page work it only needed once, and stopped waiting on one thing at a time.
  - **Media list and page lookups are built once per build, not once per page.** Every page rebuilt a list of
    all 7,859 media items and an index over it, and the page map for its translations and parents.
  - **Files are copied by the operating system, several at a time,** instead of one by one through memory: a
    reflink on a copy-on-write disk. This covers the project's documents, videos and fonts (2.6 s → 0.3 s) and
    its cached thumbnails.
  - **Pages are written while the next pages render,** instead of each render waiting for the disk.
  - **Images are processed while the pages render,** not after the last one, and a build encodes several images
    at once when there is free memory for them. Admission counts what the build itself already uses, so a
    small container takes fewer at a time; one always runs, so a build is never slower than before. Public
    thumbnail requests keep their own limit of three at a time.
  - Node's file and image thread pool is sized to the machine (4 to 16 threads) instead of always 4.
- **The OAuth "Approved" page is three buttons.** After a client (Claude Code, the CLI, an MCP client) is
  approved:
  - **"Continue to <callback host>"** is a full-width gradient button that follows the callback.
  - **"Copy Callback URL"** and **"Copy Auth Code"** sit side by side under it.
  - The callback URL box and the "My client asks for just the code" disclosure are gone.
  - **Enter still copies the callback URL:** that button is focused when the page opens.
  - **If the browser refuses to copy, the value appears, selected,** so it can be copied by hand.
  - **With JavaScript off, both values are shown.**
- **Dependency refresh** (Dependabot #1250 and #1251; each at the version Dependabot proposed). Production:
  `fastify` 5.12.8, `@fastify/multipart` 10.1.7, `isomorphic-git` 1.44.10 and `openid-client` 6.8.9, which
  bring Fastify's router (`find-my-way` 9.10), serializer, trust-proxy parser, `light-my-request` 6.8 and
  `pino` 10.4 along. Development: `@vitejs/plugin-react` 6.2.1.
  - **Nothing reaches published sites.** These packages run the platform's server and the editor's build; no
    site CSS, JS or HTML comes from them.
  - **The router was rewritten inside, and answers the same.** 57 URLs (double slashes, `%25`, `%2F`, dot
    segments, trailing slashes, query strings) on the draft site, a hosted site and the platform give the
    same status, redirect and content type as before, signed in and out.
  - **An upload cut off mid-file now fails instead of hanging** (`@fastify/multipart`, GHSA-5849-5m6q-9632).
    Media upload, media replace and project import awaited a directory before reading the file, so a body
    that ended inside the file could hold the request open.
  - **The editor builds byte for byte the same** with the new React plugin.
  - With an IPv6 range in `TRUST_PROXY`, an IPv4 proxy is now trusted only by an IPv4-mapped range of /96 or
    longer (`::ffff:10.0.0.0/104`). `TRUST_PROXY=true`, and lists of IPv4 ranges, behave as before.

### Fixed

- **Security: a file claiming to be a video can no longer run as a web page on the platform's address.** An
  upload or URL import whose stated type was a list such as `video/x,text/html` was kept as a video and served
  inline with that type, and browsers read such a list by its last entry, so the file rendered as HTML. A video
  now plays inline only with a known video extension or one clean `video/…` or `audio/…` type; anything else is
  served as a download, and URL import stores it as a plain file.
- **A dialog reopened right after it closed stays open.** Since the animation library update in 0.78.1, a
  closing dialog told the editor it was gone one step after it left the screen. Reopening it in that moment
  (for example "Open the project selector" right after closing the selector) was undone by the late close.
  Every editor dialog now reports its close in the same update that removes it. This also made one editor
  test fail about one run in four.
- **The Forms tab works on a phone.** Measured at 390px wide:
  - **Form rows:** they wrap instead of running off the screen. Before, a form's Show submissions and Delete
    buttons sat past the right edge, so its inbox could not be opened from a phone, and a long name broke one
    word per line. Its details now take the line and the buttons move under them. On a wide screen the row
    looks as before. One field reads "1 field", not "1 fields".
  - **The form editor's fields:** they are laid out as drawn, at every screen size. The inputs' fixed widths
    never applied, so each field stacked five full-width boxes deep even on a desktop. A field is now one row
    on a wide screen. On a phone it is two-up: name and label, then type, required and remove, then the
    placeholder. The editor is about a third shorter on a desktop and 18% shorter on a phone.
  - **Submissions:** on a phone each answer sits under its label instead of beside it, where a long message
    was a narrow strip. A long raw field name (`utm_source_campaign_identifier`) breaks instead of running
    over its value. The date drops the seconds and keeps the exact time in a `<time>` element. Resend and
    Delete move under the summary when there is no room beside it.
  - **Project SMTP:** the settings are one column on a phone, as intended. A stray `col-span-2` had made them
    two-up, which cut the host name off.
  - **The delivery warning:** it no longer points to a Submissions tab that no longer exists. It says to open
    the form's submissions.

## [0.78.1] — 2026-11-09

### Changed

- **Dependency refresh** (Dependabot #1230, #1231 and #1232; 16 packages, each at the version Dependabot proposed).
  Production: `@modelcontextprotocol/sdk` 1.32.2, `nodemailer` 10.1.7 → 10.2.1, `isomorphic-git` 1.44.4,
  `crawler-user-agents` 1.62 → 1.65, `@codemirror/view` 6.43.15, `motion` 14.1 → 14.6, `lucide-react` 1.61, and
  `@fastify/static` 10.1.7. Development: `vite` 8.3.5, `turbo` 2.11.10, `typescript-eslint` 8.72, `jose` 6.2.13,
  and the two icon sources below. CI's `actions/setup-node` moves to 7.1.0.
  - **What reaches published sites: only icons.** None of the other packages is used by a site's CSS, JS or
    HTML; they run in the platform, the editor or the build.
  - **12 new Lucide icon names** render through `{{sw-icon}}`: `avocado`, `bacon`, `brain-off`,
    `circle-chevrons-down`/`-left`/`-right`/`-up`, `graph-hub`, `letter-spacing`, `line-height`,
    `smartphone-user-round` and `tombstone` (`lucide-static` 1.59 → 1.61). No icon was removed. Lucide redrew
    3 existing glyphs: `brain` resolves to its Phosphor twin and looks the same; `brain-circuit` and
    `brain-cog` render through the Lucide fallback, and compared side by side the new drawings are the same
    picture with refined paths. The Lucide → Phosphor aliases did not change.
  - `simple-icons` 16.36 changes none of the bundled brand icons, and no flag changed.
  - **Statistics:** the bot list gains three crawlers (`9bot`, `IsonAI-User`, `InfoSifter`). None of the new
    patterns matches a common desktop, mobile or in-app browser, so no real visitor is newly counted as a bot.
  - The CodeMirror pin moved with the manifest, so the editor runs the new `@codemirror/view`, and the lockfile
    still holds one copy of every CodeMirror and Lezer package.
- **`@eslint/js` 9 → 10** (Dependabot #1201; development only, ESLint itself was already 10). Its recommended
  set adds `no-useless-assignment`, which found 31 initial values that every path overwrote, or left the
  function, before reading. They are removed; the type check confirms nothing read them, so behaviour is
  unchanged. The image-map runtime, a fork of Image Map Pro that sites download, is exempt from the rule
  rather than edited, so no site JavaScript changes.
- **Dependency refresh** (Dependabot #1246 and #1247; 18 packages, each at the version Dependabot proposed).
  Production: `@fastify/cookie` 11.1.5, `@fastify/static` 10.1.8, `basic-ftp` 6.2.5, `crawler-user-agents` 1.66,
  `isomorphic-git` 1.44.9, `lighthouse` 13.6, `mmdb-lib` 3.0.4, `nodemailer` 10.3.1, `otplib` 13.6, `lucide-react`
  1.66 and `motion` 14.9. Development: `eslint` 10.14, `eslint-plugin-security` 4.2.1, `globals` 17.14,
  `typescript-eslint` 8.72.1, `@types/node` 26.6.6, `jose` 6.2.15 and `lucide-static` 1.66.
  - **What reaches published sites: only icons.** `lucide-static` 1.61 → 1.66 adds **121 icon names**: letters
    `letter-a`…`-z` in plain, circle and square forms, `margin-*` and `square-padding-*`, `calendar-arrow-left`/
    `-right`, `chart-bell-curve`/`-quadrant`/`-radar`, `archive-arrow-down`/`-up`, `earbuds`, `hot-air-balloon`,
    `azerbaijani-manat`, `emirati-dirham` and more. No icon was removed.
  - **21 existing icons were redrawn**, all rendered side by side: the currency symbols (yen, pound, ruble, peso,
    rupees, lari, riyal, lira, franc) are slimmer and better centred, and the parking signs have a reshaped "P".
    They mean the same and keep their size. `heading` and `square-m` changed only path syntax (0 pixels differ),
    and `bold`, `copyright` and `dollar-sign` render through their Phosphor twins, so they look as before.
  - **Statistics:** the bot list gains one AI crawler (`AIWebIndex`). It matches none of 14 common desktop,
    mobile and in-app browsers, and no existing pattern changed category.
  - Lighthouse 13.6 brings Sentry's packages in as dependencies. They are only loaded by Lighthouse's own CLI
    with error reporting on; the PageSpeed audit uses the Node module, which never initialises them.

### Fixed

- **Icon search finds "complete" and "tick" again.** `lucide-static` 1.66 reworded the search keywords of 978
  icons, and some bare words lost every match: "complete" found nothing, and "tick" no longer found the check
  marks, because the tags became "completed" and "ticked". A search word now also matches the verb forms of a
  keyword (-ed, -ing, and -d after a final e), and a plural or verb form matches its stem ("users" finds the user
  icons). It never matches a different word that happens to share letters ("time" does not match "times", the
  × sign). Across 76 common search words, 5 gain results and none lose any. A 24-word search, the most one
  request takes, also runs 6× faster, because keywords are indexed once instead of re-split on every search.

## [0.78.0] — 2026-11-08

### Added

- **The platform itself stays out of search results.** Everything an instance answers outside `/sites/` now
  sends `X-Robots-Tag: noindex`: the editor and its API, the draft site and its share links, the editor's
  previews, media, and the sign-in and error pages. A new `/robots.txt` on the platform's own hosts disallows
  all of it except the `/sites/` path form. A share link a client posts somewhere public therefore stays out
  of search. It is always on, with nothing to switch. A preview's HTML is untouched (it is a header, not a
  `<meta>` tag), so it still matches the published page. Hosted sites are the exception: at
  `<slug>.<sites domain>`, `/sites/<slug>/` or a custom domain they keep their own rules and their own
  `robots.txt`. `/sites/` stays open in the platform's `robots.txt` even with "Keep sites at platform
  addresses out of search results" on, so crawlers can fetch those pages and see their noindex.

## [0.77.0] — 2026-11-08

### Added

- **Keep hosted sites at platform addresses out of search results.** A new admin switch, under System
  Settings → Integrations → "Hosted sites in search results", asks search engines not to index sites served
  at `<slug>.<sites domain>` or `/sites/<slug>/`. Everything served there, from pages and files to
  `robots.txt`, is then sent with `X-Robots-Tag: noindex`. A site served at its own verified custom domain
  (its primary) stays in search results. A site with no custom domain drops out of search, and its Local Hosting target says
  "Hidden from search engines" so its owner can see why. The publish status carries `searchHidden: true` for
  agents. `robots.txt` stays allow-all, because a crawler that may not fetch a page never sees its noindex.
  Off by default, so nothing changes until an admin switches it on.

### Changed

- **Slider dots sit in a frosted pill on every slider.** Before, only a single-slide slider got the blurred,
  rounded backdrop behind its dots, and a multi-item row showed bare dots over its cards. Now every slider
  with dots gets it. The thicker dot ring stays on single-slide sliders. As before, an authored utility class
  on the dots overrides any of it. A published site picks this up on its next deploy.

## [0.76.1] — 2026-11-06

### Fixed

- **A lightbox opened from an autoplaying slider stays open.** When gallery images sat in an autoplaying
  slider, the open image closed itself at the slider's next step and the page could no longer scroll. Each
  step updates the slider's hidden "Slide n of N" text, and the lightbox took that as a new gallery image and
  rebuilt itself, removing the open viewer without closing it. It now rebuilds only when an image it doesn't
  know yet has really been added, and never while it is open. A rebuild also removes the previous viewer
  completely, so each one no longer leaves window listeners and an empty container behind.

## [0.76.0] — 2026-11-03

### Added

- **Preview share links in a frame on sites you allow.** System Settings → Security → "Preview share links in a
  frame" lists the sites (origins such as `https://review.example.com`, at most 20) that may show a preview share
  link inside their own pages, for example a page where a client reviews a draft that was never published.
  Through a valid share link, the page and the draft-page notice then answer `frame-ancestors 'self'` plus those
  sites, without `X-Frame-Options`. Everything else keeps its policy: the logged-in preview, an expired, withdrawn
  or forged link, the preview's files, hosted sites and the admin panel. It is a separate list from "Embedding
  (iframe)", so a site trusted with drafts cannot frame the admin panel. The sandbox is unchanged, so a framed
  draft still runs at an opaque origin with no access to the platform's session. A saved change applies to the
  next request.

## [0.75.0] — 2026-10-28

### Added

- **The data folder's size in System Settings.** Storage & backups now also shows the uploaded media, the site builds
  and previews (made again when needed) and the data folder's total. It counts every file under the folder, follows
  a sub-folder linked to another disk, and stops after 10 seconds on a very large instance, showing "at least" what it
  counted. The database figures appear at once; the folder's arrive when the count is done. A count is reused for
  half a minute, except after a snapshot purge, which always counts afresh.
- **Booking tools for agents.** `list_bookings` (the Bookings tab: upcoming, requests or past, with each booking's
  state, times on its clock and the customer's details, marked as personal data and untrusted text),
  `answer_booking` (accept or decline a request, cancel a booking or an accepted request waiting for its payment;
  each emails the customer, so the agent confirms with the user first) and `booking_availability` (an offering's
  free times, as the site's widget sees them). Ids are path-safe, so none can climb out of its URL.
- **Booking reminders.** The booking set-up can remind customers by email before their booking starts (Settings →
  Reminders, "Remind customers … hours before"; off unless set). The reminder is in the language the booking was made
  in and links to the customer's booking page; a booking made closer to its start than that gets none (its
  confirmation has just gone out, as for a request accepted close to its start). Each booking is reminded once: one
  timestamp per booking is all that is kept, set before the mail goes, so two passes never send two; bookings already
  passed over while reminders were off are not reminded when they are switched on. The pass runs every five minutes,
  reads all projects in pages (one project's many bookings never hide another's due reminder), and a reminder is not
  counted against the customer's daily share of booking mails.
- **Paid bookings on request: the customer pays once the business accepts.** An offering on request can now have a
  price. The request goes out as before (the customer reads that it is paid once accepted); accepting it holds its
  time for the customer to pay within the offering's window ("Time to pay … hours after you accept", 48 hours unless
  set, never past its start) and emails them a "Pay now" link to their booking page, which shows the deadline and
  the button. The payment books it, with the usual confirmation; unpaid by the deadline, its time is free again and
  both sides are told. The business can withdraw an accepted request still waiting for its payment, and the
  Bookings tab now lists bookings being paid for ("Awaiting payment", with the deadline). A paid offering on request
  needs the customer's booking page (Settings), since that is where it is paid.
  - Each pay attempt is a checkout of its own, one at a time per booking, at most five open at once, and none while a
    payment is already going through; one that cannot start keeps the time held for another try; a checkout begun
    close to the deadline keeps the time a little longer, so a payment made in time is not refunded for arriving a
    moment late.
  - **Hardening (security review):** a booking names the payment that booked it, in the same statement that books it,
    so of two payments for one booking exactly one is kept and the other refunded, whatever order they settle in.
- **Customers can cancel a paid booking, with a refund until a deadline.** A customer who cancels a paid booking on
  their booking page gets their payment back in full until the offering's deadline before it starts (set per
  offering under its price, "Refunded if cancelled … hours or more before"; 24 hours unless set), and nothing after.
  The page says which before they confirm, and both sides' emails say where the money stands. The money goes back
  before the booking is cancelled, so a failure in between leaves a booking standing rather than a cancelled one
  nobody refunded. The business cancelling still always refunds in full.
  - **Hardening (security review):** one cancellation of a booking at a time, the customer's and the business's
    alike, so a double click refunds and mails once; a payment kept because the cancellation came too late is
    marked settled, so no sweep refunds it later; a cancellation retried after its refund went out still says it
    was refunded; and a paid booking is not cancelled online in its last minute, so its refund and its
    cancellation both land before it starts.
- **Paid bookings: an offering can be paid when it is booked.** An offering gets a price (per booking, per seat or
  unit, or per night or day of a stay) and the booking set-up a payment provider and currency (Settings → Payment):
  one of the project's providers whose keys are complete, the same as the shop's (Website settings → Shop →
  Payments).
  - **Booking:** the widget shows the total and "Book and pay"; the time is held for the customer for 20 minutes
    and they pay on the provider's page, coming back to the business's own booking page. The provider's report of
    the payment confirms the booking, and only then do its emails go out. A failed, abandoned or expired payment
    gives the time back. The status page says a held booking is waiting for its payment.
  - **Money rules (the shop's):** the price is the server's, never the browser's; only the provider's webhook
    settles a payment; a payment that arrives after its hold ran out never books over anyone: it is refunded,
    claimed before the provider is asked so a retry cannot refund twice. A booking's payment owes none of the
    shop's order emails, and touches no stock.
  - Every place a payment ends (the webhook, its failure, the expiry sweep, the reconciler) now goes through one
    settlement step, which a shop order and a booking each answer in their own way.
  - **Cancelling:** a paid booking the business cancels in the Bookings tab is refunded in full, and the tab and the
    customer's email say so (or that the business must refund it from the provider's dashboard, when the provider
    would not).
  - **Hardening (security review):** money that arrives after the checkout was closed as failed or expired is
    recorded and refunded rather than lost; a payment is settled exactly once and marked so, and one a crash or a
    busy moment interrupted is finished by the maintenance sweep (confirmed, or refunded); a moment of load never
    refunds a booking that still holds; a refund the provider will not make is mailed to the business as one to make
    by hand, and the customer is told it will be refunded. A payment that comes too late sends both sides a "not
    booked" email, written from the booking's facts the payment kept (its hold is gone by then). Refunding a
    booking's payment from the Orders inbox never touches stock.
  - The confirmation of a paid booking is in the customer's language and links to their booking page, as a free
    booking's is.
  - For now a price is for offerings booked at once; paying after a request is accepted comes next.
  - New labels in Translations & Labels: "Book and pay", "Total", "Taking you to the payment…", and the status
    page's "waiting for its payment".
- **Booking reads and writes Google calendars.** A resource's calendar can be a Google calendar, through the
  platform's own Google account (the one System Settings → Search engines already holds). No one signs in, and
  nothing per business is stored but the calendar's id.
  - **Connecting:** the business shares its calendar with the platform's account ("Make changes to events"), adds
    its project's proof code to the calendar's description, and gives the Calendar ID. ★ The code is needed because
    every project shares that one account: being shared with it says nothing about whose calendar it is, and only a
    calendar's owner can set its description. It can be removed once connected.
  - **Reading:** Google expands recurring events itself; events marked free, cancelled ones and our own bookings
    are skipped; all-day events are on the calendar's own clock. A calendar that cannot be read in full (too many
    events, an event that cannot be placed, not shared any more) is unreadable, so its resource is busy.
  - **Writing:** the same as for CalDAV (on when connecting, by default), with an event id made from the booking,
    so a booking is updated in place and found again to be taken out. Shared read-only, or no longer shared, stops
    at once and says so on the calendar's row.
  - **Hardening (security review):** our own bookings are skipped only when the platform's account made them (an
    invitation from outside can carry any UID); a customer's note is written as text, never as markup Google would
    show as a link; connecting answers "not shared" and "not proven" alike, so it cannot be used to find calendars
    shared with the platform; and calls to Google are limited across the instance, so one project cannot use up the
    shared account's quota.
  - **Requirement:** the Google Calendar API enabled in the platform's Google Cloud project; the error says so
    when it is not.
  - **API:** `GET /projects/:id/booking/google` (the address to share with, and the proof code), and
    `kind: "google"` on connect.

- **Bookings go into CalDAV calendars.** A CalDAV calendar connected to a resource can take its bookings: switched
  on when connecting (on by default), or later on the calendar's row.
  - **What goes in:** a booking as a confirmed event and a request as a tentative one. A request accepted becomes
    confirmed. A cancellation, a declined request or one that lapsed is taken out again.
  - **Backfill:** a calendar that starts taking the bookings gets the upcoming ones at once.
  - **Same booking, same event:** the event carries the booking's UID, as in its invitation and the feed. Reading
    the calendar back skips it, so a booking never blocks its own time twice.
  - **Reliable:** a booking's change queues "sync it", and what to do is decided when it is sent, from the booking as
    it then stands. So the order of changes never matters, and a booking cancelled meanwhile is never put back. It
    is retried with a back-off over about 15 hours. What retrying cannot fix (a refused sign-in, a calendar no
    longer at its address) stops at once, and the calendar's row says why. Switching it on again retries it.
  - **Switched off:** new bookings stop going in, but one put in earlier is still taken out when cancelled.
  - **Privacy:** no customer detail waits in the queue: the event is written from the booking when it is sent.
  - **API:** `writes` on a CalDAV connect, and `PATCH /projects/:id/booking/calendars/:id` with `{writes}`.
  - Checked against a real Radicale server: a request in as tentative, accepted to confirmed, cancelled and gone,
    and read back (skipped as our own).

- **Booking reads CalDAV calendars.** Besides an iCalendar address, a resource's calendar can be a CalDAV account's
  calendar: Nextcloud, Fastmail, iCloud, Radicale, Baïkal and other CalDAV servers.
  - **Connecting:** the server's address, a username and an app password find the account's calendars (the
    well-known address, the principal, the calendar home), and one of them is connected. Calendars that hold only
    tasks are left out.
  - **Reading:** the server is asked for the events of the stretch read (recurring ones included), and they are read
    like any feed: in the worker, failing closed. Any answer that may leave an event out counts as unreadable: one
    cut short, an entry that failed or came without its data, a malformed event, a body that is not WebDAV.
  - **The password is a credential:** the calendar's address, username and password are stored encrypted together
    and never returned. They never go to another server: not on a redirect, and not to an address a server names
    on another host (iCloud's own hosts excepted). Answers are bounded in size and nesting.
  - **Network:** the platform's guarded HTTPS client now also speaks WebDAV (PROPFIND and REPORT follow a redirect
    on the same server; PUT and DELETE never follow one).
  - **API:** `POST /projects/:id/booking/calendars/discover`, and `kind: "caldav"` on connect.
  - Checked against a real Radicale server.

- **Bookings in the business's own calendar.** The booking set-up's Settings tab makes a calendar address that
  Google Calendar, Outlook or Apple Calendar subscribes to. Every booking and open request then shows there and
  stays up to date, with no invitation to accept.
  - **Contents:** bookings are confirmed events and requests are tentative ones, with the customer's details. A
    rental by the day is written as whole days. Each event carries the same id as the booking's invitation.
  - **Scope:** all bookings, or one resource's (for example one employee's own calendar).
  - **The address is a secret:** it lists customers' details. It is shown to owners and members only, never
    cached, and can be replaced by a new one (the old one stops at once) or switched off. The editor also shows
    when a calendar last fetched it.
  - **White-label:** the address is on the base the published site already calls for bookings, and the calendar
    is named after the business.
  - **API:** `GET/POST/DELETE /projects/:id/booking/feed`, and the feed itself at `GET /b/:project/feed/:token.ics`.

- **Booking set-up screen.** A Booking tile in the Website settings (Modules) opens the whole set-up. Until now it
  was reachable only through agents and the API.
  - **Offerings:** what visitors book, in one of four kinds: appointments, set times (tours, classes), from–to
    (rooms by the hour), and nights or days (rentals). Each has its own confirmation (at once, or on request),
    notice, horizon and quantity, and shows the snippet that puts it on a page.
  - **Resources:** what a booking takes. Each has its time zone, capacity, opening hours, blocked times (whole days,
    once, every week), the address its invitations go to, and its outside calendars. Calendars are connected, read
    again and removed right there, and each shows whether it can be read and why not.
  - **Settings:** the business's address, the customer's booking page, and spam protection (proof of work
    recommended, or the project's captcha).
  - **Saving:** the set-up is checked against the same rules as the API before it is saved, so a mistake is marked
    at its field, with a count on its tab. It is saved with the version it was read at, so a change made meanwhile
    by an agent or in another tab is not overwritten. Ids follow the names until first saved, then stay fixed.
  - **Layout:** the Modules band now has Shop, Booking and Consent side by side, with Languages and Translations
    below.

- **Booking reads the business's own calendars.** Each resource can be connected to the iCalendar feed of a calendar it
  keeps elsewhere, and a time taken there is neither offered nor bookable. That covers Google's secret address, an
  Outlook published calendar, an iCloud calendar (`webcal://` works), and the exports of rental platforms such as
  Airbnb and Booking.com.
  - **What blocks time:** recurring events (moved, removed, added and cancelled occurrences included, in whatever
    time zone the calendar writes them), all-day events, and the calendar's own time zones. Events marked free do
    not block.
  - **Freshness:** a feed is read again every few minutes, in the background, so a visitor never waits for it. It is
    read again right before a booking if its last reading is over a minute old.
  - **When a feed cannot be read:** its last good reading is shown for a day, and relied on for a booking for six
    hours. After that, or if it was never read, its resource shows as busy, so a missed appointment never becomes a
    double booking. The calendar shows why.
  - **Limits:** a feed of up to 5 MB and 20,000 events. Each feed is read on a thread of its own and stopped after 8
    seconds, so a large or malformed calendar never slows the site. A calendar too large, too busy or too slow to
    read in full counts as unreadable, never as free.
  - **The feed address is a credential:** it is stored encrypted and never shown again, only its host. It is not
    part of exports.
  - **API:** `/projects/:id/booking/calendars`, writers only, like the project's SMTP and captcha.
  - **Dependency:** the iCalendar library `ical.js` (MPL-2.0, no dependencies of its own).

- **Bookings tab.** A project that takes bookings (its booking set-up offers something) gets a Bookings tab next to
  Orders. It disappears again when booking is switched off.
  - **Views:** upcoming bookings and requests, grouped by day on the booking's own clock; the requests alone, with
    a count on the tab; and past bookings while they are kept.
  - **Details:** a booking opens to show the customer's details (email and phone as links), the note, and when a
    request must be answered by.
  - **Answers:** the business accepts a request (it becomes a booking: the customer gets a confirmation, and the
    calendars an invitation), declines one, or cancels a booking until it ends. Each asks once more first, because
    each emails the customer.
  - **Undelivered emails:** booking emails that could not be sent are flagged there, where the business looks.
  - **Lapsed requests:** a request that runs out unanswered now tells the customer and the business, instead of
    vanishing.
  - **Access:** the same as orders: content read access to look, write access to answer.

- **Booking emails.** A booking, a request and a cancellation each email the customer and the business, sent at
  once and retried like the shop's order mails.
  - **The customer** gets their confirmation in the language of the page they booked on. It comes from the business
    and links to the booking's own page on the business's site; replies go to the business.
  - **Calendar files:** a confirmation carries the booking as a calendar file, and a cancellation takes it out
    again. A request says it is waiting.
  - **The business** gets every booking with the customer's details at its own address, with a calendar file. Each
    resource with its own address (a person's or a room's calendar) also gets a calendar invitation from the business.
    A cancellation takes the event out of every calendar again.
  - **New settings:** the booking set-up's `notifyEmail` and a resource's `email`. Customers see `notifyEmail`:
    their replies to a confirmation go there.
  - **Limits:** a customer address gets at most 4 booking emails a day from one project, so the booking form cannot
    be used to send someone a stream of mail. `name+tag@` counts as `name@`. The business always hears.
  - **Links:** a link always points at the site's own address (its production URL, or its own subdomain). It is left
    out rather than pointing at the platform.
  - **Neutral calendar objects:** they name the business and its site, never the platform.
  - **Sending:** mails go through the project's own SMTP when it has one, like the shop's.
  - **Storage:** a sent mail is not kept; one that could not be delivered after the last retry is kept for a week,
    then deleted with the customer's details in it.

- **Booking on the published site: `{{sw-booking "<offering>"}}` and `{{sw-booking-status}}`.** The widget shows
  what an offering has free on the business's own clock, and names the time zone when it is not the visitor's.
  - **Pickers, by offering:** a week of days and times for appointments and set times; a start and a length for a
    room by the hour; check-in and check-out on a month calendar for nights or days.
  - **Booking:** the visitor gives their name, email, and optionally a phone number, a note and a number of places,
    then books, or sends a request when the offering is confirmed by hand. Where the offering allows it, they also
    pick the person or room.
  - **Protection:** the form's bot traps, plus proof of work and the project's captcha where the booking set-up asks
    for them.
  - **The status page:** `{{sw-booking-status}}` is a page of the site that shows a booking and cancels it until it
    starts. The booking set-up's new `statusPath` names it, so the widget links there after a booking, and the
    coming booking emails will too. Every link stays on the business's own site.
  - **No platform address in the markup:** both read the platform through the same encoded address as forms.
  - **Translations:** every string is a `booking.*` translation, under Translations & Labels once an offering
    exists. The example project carries them in German and Spanish.
  - **Editor preview:** the widget runs there too, as a dry run: a booking is checked and nothing is taken, and
    nothing is cancelled.

- **Public booking API, for the coming booking widget.** A published site (on any host) asks what an offering has
  free (`GET /b/<project>/<offering>/availability`), books (`POST /b/<project>/<offering>`), and the visitor shows or
  cancels their booking with the signed reference it returns (`/b/<project>/_booking/<reference>`), until it starts.
  An offering on request becomes a request the owner has up to three days to accept, never past the booking's own
  start. A booking is checked and written as one step per project, so two visitors can never both get the last
  place. Because bot traps are evidence a script can forge, a project takes at most 60 new bookings an hour and one
  email address holds at most 10, so a scripted stream cannot fill a business's calendar; proof of work stops it
  outright. The request runs the forms' bot traps
  (honeypot, time trap, interaction), validates the visitor's name, email, phone and note, and, where the booking
  set-up switches them on, proof of work and the project's captcha. A public answer never shows other customers'
  details, shows seats only for set times (and never more than one booking may take), and names the resources only
  where the visitor picks one (`chooseResource`). `?preview=1` checks a booking without taking the time.

- **Booking set-up, as project content (API and agents; no editor screen yet).** A project can hold one booking
  set-up: the resources that get booked (people, rooms, apartments, items: time zone, capacity, opening hours,
  blocked times) and the offerings visitors book, in four modes: appointments of a fixed length, set times with
  seats, a start and end the visitor picks, and nights or days. It is the content kind `booking`, a single entity
  with the id `booking`: read and written like the settings (`/projects/:id/content/booking/booking`, and the agents'
  `get_content`/`put_content`), with a history, and exported and copied with the project. It is replaced whole, never
  merged, and cannot be deleted: saving an empty one switches booking off. Unknown fields are refused,
  so a typo is an error rather than a setting that does nothing. Visitors cannot book yet; the public booking pages
  come next.

- **Website settings → Site behaviour → Install as app: a switch for the browser's "Install" offer.** On, the
  default and the behaviour until now, a site whose icon is uploaded to the media library is offered as an app by
  Chrome, Edge, Samsung Internet and Firefox on Android. Off, its manifest asks to open in a normal browser tab
  (`display: browser`), so they make no offer, while a home-screen shortcut still gets the site's name and icon.
  Measured in Chromium, which answers `manifest-display-not-supported`; Firefox for Android's rule was read in its
  source. Safari, and Firefox on Windows, let visitors add any site as an app whatever a site declares, as do the
  browsers' own menus, so the switch only removes the offer. It applies from the next deploy. Agents set it as
  `website.installable`.

### Changed

- **Shop order emails come from the project's own SMTP when it has one.** Paid-order notifications and receipts,
  and the order forms behind a shop's "form" channel, used the instance's global SMTP whenever it was on, so a
  customer's receipt came from the platform operator's address. Now every mail the platform sends on a project's
  behalf goes through the project's SMTP whenever the instance allows per-project SMTP and the project has one.
  Global SMTP is the fallback: when the project has none, when the instance does not allow per-project SMTP, or
  when the project's SMTP cannot send at all (for example a password that no longer decrypts). A delivery the
  project's server refused is retried through it, never re-sent from another address. The choice is made for each
  mail, so adding or removing a project's SMTP, or an admin changing the instance's modes, applies to the next
  mail and to retries already queued. Ordinary forms keep the mode their author chose.

- **Statistics → Search performance: the page addresses in Top pages are links.** A page opens its live address in
  a new tab. It is still shown as its path when it is on the site, with the full address in the tooltip, and the
  whole row height is its tap target on a phone. The list is what Google or Bing reported, so only an `http(s)`
  address is linked: a relative one resolves against the site's address, and anything else stays plain text, shown
  exactly as reported. Search rankings' page links now follow the same rule. An address on another host is always
  shown in full: with a site URL saved without its trailing slash, `https://example.com.evil.net/…` used to be
  shown as a path on the site.

### Fixed

- **A checkout channel with a captcha or proof of work refused every buyer.** The shop settings offered both and
  the server required them, but neither reached the page, so the cart sent neither. A checkout that asks now draws
  the project's captcha in the drawer (once the drawer first opens, one per cart; for reCAPTCHA v3, no widget) and
  solves the proof of work before it posts. An authored drawer gets the captcha in its own `captcha` part, else
  just before the checkout button. The prompt is translatable (`cart.captcha`). A cart that shows a captcha
  opens its drawer as a plain (non-modal) dialog over a scrim of its own. The vendors put their picture puzzle
  at the end of the page, and a modal drawer made it unreachable (measured in Chromium). Esc and a click on the
  scrim still close it, Tab stays in it, and it is marked `aria-modal`. The default cart moves to the end of the
  page first, so a transformed or low-stacked header can't confine the drawer. An authored drawer stays in place,
  and opens as a modal where its layout would confine it.
- **The cart's order form loads its own captcha.** Its captcha appeared only on a page that also had a captcha
  contact form loading the vendor's script, and never worked with reCAPTCHA v3. It now draws the widget itself, as
  the booking widget does, and the two share one implementation.
- **Shop emails read as emails.** Order notifications and receipts went out through the contact-form path, so
  each one opened with `New submission for "order"` and a `body:` line, and the HTML version was never sent. They
  now go out as written, as text and HTML.

- **Shop: checkout and the thank-you page work on a hosted site again.** With the platform's public URL set, a
  hosted site calls the platform on another origin, and its page policy names that origin only where a page
  needs it. A page with a contact form did; a page with the cart or the thank-you panel did not. So the browser
  blocked every checkout and every payment status check before it was sent, with nothing in any log, unless
  statistics were on (the statistics collector names the same origin). The cart and the thank-you panel now
  count, and so does a captcha the cart's order form asks for.

- **Search engines: switching Google off no longer fails while the live site still carries the tag.** Google will
  not give up an ownership while the site still serves its verification tag. It answers 400 ("You cannot unverify
  … until your verification token … has been removed"), measured on a real site. Every build carries the tag while
  the switch is on, and that answer was read as "Google could not be reached, try again". So the switch stayed on,
  and no later try could get through. Now the switch goes off and the site leaves Search Console at once, and the
  owners lose their access as before. The platform's own ownership is given up right after the next deploy or
  Local Hosting publish, the first build without the tag. The tile says so in the meantime. If the live site still
  serves the old pages at that point (a git host still building, or a cache), the hourly sweep tries again. A new
  Production URL whose old address still carries the tag no longer blocks verifying the new one: the old ownership
  is queued and given up once the old pages are gone. A refusal for any other reason is unchanged.

### Security

- **A token can no longer cancel a paid booking.** Cancelling a paid booking refunds the customer, and on this
  platform no token moves a merchant's money (as with the shop's orders): the Bookings tab's cancel answers a token
  (an agent, an API key) with 403 for a paid booking, and a token's cancellation never reaches the refund step at
  all (a payment landing after the check finds the booking gone and is refunded by the platform, as any late one is).
  A person cancels it in the Bookings tab. A free booking, or one already refunded, a token may still cancel.
- **A booking paid twice is judged by the payment that counts.** Looking up a booking's payment now prefers one still
  holding money over a refunded duplicate, so cancelling (by the customer or the business) refunds the real payment
  rather than reading the booking as already refunded.

- **A project's SMTP host is checked against the instance's SMTP allowlist when a mail is sent**, not only when
  the setting is saved, so a host saved before the allowlist existed, or before it was dropped from the list, no
  longer sends. Such a project's shop mails go through global SMTP instead.

## [0.74.0] — 2026-10-24

### Changed

- **Three major dependency upgrades** (Dependabot #1131, #1132, #1133), each tested beyond the unit suite:
  - **`ssh2-sftp-client` 11 → 12**, which every SFTP deploy and SFTP connection test goes through. The
    unit tests use a fake client, so 11.0.0 and 12.1.1 were also run side by side against a real OpenSSH
    server. Results matched in every case: password and key sign-in, wrong credentials and wrong
    passphrases, a 126-file deploy (the remote tree byte-identical, the mail credentials file still
    mode 600), an incremental re-deploy, a refused connection, and a server killed mid-upload. The
    messages authors see are identical too.
  - The one change: 12 no longer retries a failed connect, where 11 retried almost any failure once,
    25 s later. A wrong host-key pin is now refused in 0.1 s instead of 25 s. **A connection the server
    drops before the handshake is still retried once**, now by SiteWright itself, after 5 s and on a
    fresh connection. Busy shared hosts do this at random when too many logins are pending (OpenSSH's
    `MaxStartups`). A reset or broken connection and a temporary DNS failure are retried the same way.
    Nothing else is: rejected credentials, a host-key mismatch, an unreadable key, a refused or unknown
    host and a handshake timeout all fail at once.
  - **`motion` 12 → 14**, the editor's animation library (it is not shipped to published sites). The
    settings panel's entrance, the swap between Corporate Identity and Website Settings (one panel at
    a time), and a dialog opening and closing were measured frame by frame in Chromium on both versions,
    with and without reduced motion. They match, and a closed dialog leaves the page at the same frame.
  - **`@types/yauzl` 2 → 3**: type definitions only, now matching the `yauzl` 3.4 that already runs.

- **Development dependency refresh** (Dependabot #1194, 13 packages, each at the version Dependabot proposed):
  `eslint` 10.13, `typescript-eslint` 8.71.2, `vitest` and `@vitest/coverage-v8` 5.0.5, `@playwright/test`
  1.64.1, `jsdom` 30.1.3, `turbo` 2.11.9, `globals` 17.13, `@types/node` 26.6.5,
  `@testing-library/user-event` 14.6.8, and the three icon sources below.
  - **29 new Lucide icon names** render through `{{sw-icon}}`, among them `certificate`, `cpu-ai`,
    `eighth-note`, `groceries`, `guitar-electric`, `perfume-bottle`, `server-nas`, `shield-house` and
    `wifi-lock` (`lucide-static` 1.52 → 1.59). No icon was removed. Lucide redrew 32 existing glyphs.
    27 of them, among them `music`, `music-2`, `chess-queen`, `salad` and `toothbrush`, render through
    the Lucide fallback, so a site that uses one shows the new drawing after its next publish. The
    other 5 (`pen-tool`, `circle-x`, `asterisk`, `car-battery`, `lighthouse`) resolve to a Phosphor
    glyph and look the same. The Lucide → Phosphor aliases did not change.
  - **12 flags redrawn upstream** (`flag-icons` 7.5 → 7.6). No flag was removed. Most are cleaner
    geometry with the same colours. Côte d'Ivoire's orange and green are now deeper shades
    (`#ff8200` and `#009a44`), and New Caledonia's and Vanuatu's artwork was redrawn.
  - `simple-icons` 16.35 changes none of the bundled brand icons.
  - **Running the E2E suites after this bump needs Playwright's Chromium 1248**
    (`pnpm -F @sitewright/editor exec playwright install chromium`). Without it, every spec fails
    within a millisecond, because the browser never launches.

### Fixed

- **SFTP: a host key that does not match the pin is named as such.** When a pinned SFTP server presented a
  different key (it was rebuilt or rekeyed, or the connection is being intercepted), the deploy and the
  connection test said only "The deploy to … failed." The check looked for wording the SSH library never
  uses. It now matches the real message ("Host denied (verification failed)"), so authors see that the
  key does not match the pinned fingerprint, with the advice to confirm the new one out of band. A
  connection dropped before the SSH handshake is likewise reported as closed unexpectedly rather than
  as an unexplained failure. Found by running deploys against a real OpenSSH server.

## [0.73.0] — 2026-10-24

### Changed

- **Dependency refresh** (Dependabot #1191, 17 production packages). Each resolves to the version
  Dependabot proposed, except nodemailer, which an advisory took further (see Security):
  `@codemirror/language` 6.12.4 → 6.13.1, `@codemirror/view` 6.43.13 → 6.43.14, `daisyui` 5.7.47 → 5.7.50,
  `isomorphic-git` 1.43 → 1.44, `lucide-react` 1.52 → 1.58, `nodemailer` 10.0.15 → 10.1.7,
  `playwright-core` 1.63.0 → 1.64.1 (and the image's headless Chromium with it), `react`/`react-dom`
  19.3.1, `zod` 4.6.7, `drizzle-orm` 0.45.4, `basic-ftp` 6.2.3, `secure-json-parse` 4.1.1, and patch
  releases of `@fastify/cookie`, `multipart`, `rate-limit` and `static`.
  - As proposed, the batch broke the editor's code view. It raised CodeMirror in the editor's manifest,
    but the repo's pins kept installing the old versions, and the lockfile ended up holding two copies
    of the Lezer parser packages, which made highlighting throw. The pins now move with the manifest,
    and the lockfile is deduplicated: one copy of every CodeMirror and Lezer package.
  - daisyUI 5.7.50 changes only how components look in Windows High Contrast mode (`forced-colors`).
    Its themes are identical, and published sites look the same after a republish.
  - nodemailer 10.1 hardens mail sending: a header key can no longer smuggle in a second `From:`
    line, and a few inputs that took seconds to parse are now bounded. It also pipelines the
    envelope on servers that offer it (MAIL FROM, RCPT TO and DATA in one round trip). A message
    whose recipients are all refused still fails, and its content is never sent.

### Fixed

- **Pages: Move to ▸ Top/Bottom of group works when a menu link sits at that end.** Reordering treated
  every slugless page as Home and left menu links out of the group. A move aimed at a menu link did
  nothing and showed no error. This affected Top/Bottom of group, drag, arrow keys and Select sibling….
  A moved menu link could also land past the next link.

### Security

- **Node's October 2026 security fixes are now the minimum.** Node 22.23.4, 24.22.1 and 26.12.1 fix
  CVE-2026-111497 ("Node2Shell"), an out-of-bounds write in the Brotli decoder. A malicious server can
  reach it through `fetch()`, which decompresses `br` responses on its own. SiteWright fetches
  author-supplied URLs when importing, cloning and taking screenshots. The same releases also fix two
  TLS hostname-check bypasses. Release images since 0.69.0 already run Node 22.23.4. Two new
  safeguards keep it that way:
  - `engines.node` and the `pnpm verify` Node gate now require `^22.23.4 || ^24.22.1 || >=26.12.1`,
    so building from source on an older Node fails up front.
  - CI and the release workflow build the image with `--pull` and refuse an image whose Node is below
    that floor, before anything is pushed.
  - CI, release and audit jobs set `check-latest: true` on `setup-node`. Without it, the runner's cached
    Node 22.23.3 was still being used after the fix shipped.
- **fastify 5.12.7** fixes GHSA-389g-gv7q-r4x8 (low), a header-validation bypass via case-sensitive
  `propertyNames`.
- **Advisories published 2026-10-23 and 2026-10-24**, all cleared by upgrades:
  - **nodemailer 10.1.4+** (resolves 10.1.7): three address-parser flaws, GHSA-8c8m-p3m8-cjg8,
    GHSA-m943-m63m-w62w and GHSA-85x2-q946-cp5h. A nested comment, a `;` inside a quoted string or a
    `>` inside a quoted local part could turn display text into a recipient, or send mail to a domain
    the header does not name.
  - **body-parser 2.4.0** (GHSA-27r3-jxmh-p828, high): trailing bytes after a compressed request body
    could take the process down. Reached through the MCP server's Express stack. 2.4.0 is younger
    than the 3-day release-age cooldown, so it is excepted by exact version until 2026-10-25.
  - **fast-uri 3.1.9 and 4.2.3** (GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr and two lows): scheme
    spoofing through a percent-encoded scheme, and host confusion. Reached through fastify's and the
    MCP SDK's JSON-schema validators.
  - **zod 3 is gone from the tree** (GHSA-mrhx-c7xc-m3w5, high, no 3.x fix). Its only user was
    Lighthouse's copy of puppeteer-core, now 25.15 (still inside Lighthouse's own range), whose browser
    protocol layer uses zod 4.
  - **undici 8.12.3** (GHSA-xjj6-f33q-929c high, GHSA-4qv8-2p9j-2685, GHSA-f72v-6w45-q472): in the
    test toolchain only, through jsdom. Node's built-in `fetch` has its own copy.

## [0.72.0] — 2026-10-22

### Added

- **Agents can read search rankings and search performance.** Two read-only tools join `get_site_stats`, so an
  agent can now read all three Statistics views. Both need `content:read`.
  - `get_rankings`: the tracked keywords and where each places in Google or Bing, for a range of days. It gives
    the latest position and the page that ranked, the change, the best position and the checks (one a week
    over a range longer than 120 days).
  - `get_search_performance`: Google's and Bing's clicks, impressions, CTR and average position, per day and for
    the top queries and pages. It reads one search engine, or every one the site has data at. These come from the
    same answers the view uses, kept for an hour, so an agent asking again within the hour does not ask Google or
    Bing again.
  - Search queries, listed pages and ranking URLs are outside text, and the tool descriptions tell agents to treat
    them as data.

### Changed

- **A new Bing key of the same Bing user is the same account.** Generating a new API key in Bing Webmaster Tools and
  saving it in System Settings used to count as another account: it asked to replace it anyway, and every site then
  had to be verified again. Now the platform asks Bing first. When the new key is handed the same verification codes
  for the sites the platform registered, it is the same Bing user: the key is saved without a question, the sites stay
  verified, and switching one off removes it with the new key. Another user's key, or one Bing could not be asked
  about, still asks first, and the message now says Bing did not confirm the key.

### Fixed

- **A write that met another one in progress no longer fails or freezes the server.** libsql keeps a small pool of
  connections, and the database's setup reached only one of them: the others failed at once with "database is locked"
  instead of waiting. Waiting inside SQLite does not help either: it would have frozen every request for up to 5 seconds
  and then failed anyway, because the write it waited for could only finish once the wait was over. Writes in one
  process now take turns: a write that meets a transaction in progress waits for it (at most 5 seconds), and plain
  reads never wait. Every connection now also gets `synchronous = NORMAL`. This covers the platform database and the
  statistics file, and among others the hourly clean-ups, which ran beside an open transaction.
- **Phone header: the agent chip no longer covers the project switcher.** "Agent connected" and "Agent working…" kept
  their full label on a phone and painted over the project pill, so a tap on the pill opened the agent window. On a
  phone the chip is now its dot or spinner alone (a screen reader still hears the words, with the count), and on the
  narrowest touch screens the pill steps aside: the brand mark beside it opens the same project switcher.

### Security

- **ip-address 10.7.4** (GHSA-rxp7-6hxx-x8q5): a long address string could make it match a zone identifier in
  quadratic time and stall the process. It parses client addresses in the rate limiters and backs the SSRF guard.

## [0.71.0] — 2026-10-22

### Changed

- **Search engines: the tile reads "Registered"** once every switched-on search engine verified the site (each row
  still says "verified").
- **Sitemap & owners: a tab each.** The window splits into **Sitemap** and **Search Console owners**; an owner typed but
  not saved survives a look at the other tab, and the window opens on the owners when some did not get access.
  - **Sitemap:** opens the sitemap, and links each search engine's sitemap report (Google's for the site's Search
    Console owners, Bing's for the platform's Bing account).
  - **Search Console owners:** says what each new owner still does once. Being an owner does not put the site in their
    Search Console list, so they add it as a **URL prefix** property with the exact address (a Copy button), and Google
    confirms the ownership at once. Links open Search Console's Add property and the site's reports.
- **Statistics → Search performance loads faster, and shows that it is loading.** Measured against Google, a first
  view took about 3 seconds: two access-token trades (about 0.75 s each) and two rounds of questions one after the other.
  - **One Google access token per hour** for every call (verification, sitemap, owners, numbers), instead of one per
    call; a token Google refuses is dropped, and the read is sent once more with a new one. Test saved credentials still
    trades the key every time.
  - **One round of questions** when the period ends where this site's last answer ended: the days, the top searches
    and the top pages are asked together. Only a guess that was off asks the searches and pages again.
  - **Bing is asked once for every period:** it answers with the whole history, so 7, 28 and 90 days are cut from
    one answer, kept for ten minutes.
  - **Asked ahead:** opening the Statistics tab asks for the view Search performance opens on, while the visits show.
  - **While it loads,** a spinner in the title bar ("Asking Google…") and the numbers' shape as pulsing placeholders;
    switching the period keeps the numbers on screen, dimmed, with the spinner.
- **Search rankings: Country, Searched from and Language are searchable.** In **Manage keywords → Add keywords**
  each of the three opens a search box over its list, instead of a plain dropdown you had to scroll.
  - **Country** finds a country by its name or its code (`DE` finds Germany), without accents (`Cote d'Ivoire`) and
    by a common other name (`UK`, `USA`, `Holland`, `Turkey`).
  - **Language** finds a language by its name, its code (`de`, `zh-TW`) or its own name (`Deutsch`, `español`).
  - **Searched from** asks the rank-tracking provider as you type, as before, and now shows the chosen place and
    its kind (City, Region) in the field. Its list now opens over the page, like the other two, so the edge of the
    Search rankings card can no longer cut it off.
  - **Searched from** only offers the answer to what is typed now: while that answer is on its way the list says
    "Searching…", so a quick Enter cannot pick a row left over from the previous search. A failed search says why
    in the list.
  - The choices, the defaults (the tracked keywords' country, the country itself as the place, English) and what
    is added are unchanged.
- **Statistics: admins and developers always see Visits, Search rankings and Search performance; a view that is not
  live yet explains how to set it up.** Project members see a view only once its feature is set up and enabled.
  - **When members see each view:**
    - Visits: once the built-in statistics are switched on (they need nothing in System Settings).
    - Search rankings: once a rank-tracking provider with credentials is set up in System Settings and the project has
      a tracked domain with at least one keyword. Before, a tracked project showed the view even with no provider.
    - Search performance: once the platform has a Google or Bing account and the site is switched on and verified in
      Website Settings → Search engines.
    - The Statistics tab shows for a member only while at least one of the three does.
  - **What admins and developers see instead of empty charts:** a note that only they see the view for now, and the
    steps that make it live.
    - Not set up in System Settings: numbered steps for DataForSEO (account, API login and password, funds or the free
      sandbox), the Google service account (project, the two APIs, the key file) or the Bing Webmaster API key, with
      links to each provider. Instance admins get a button that opens System Settings → Integrations at the right
      section; developers are told an instance admin does it.
    - Not enabled for the project: how to enable it, with a button that opens Website Settings at the Analytics or
      Search engines tile. For Search rankings the note sits above the existing keyword setup.
  - Each view waits only on its own read, and a re-check that cannot read keeps the last answer: a passing failure
    never hides a view or the tab, or tells staff to switch on what is already on.
  - The rankings read now tells every reader whether a rank-tracking provider is set up (`configured`); why checks
    may not run is still for staff only.
- **Statistics: a device or country filter now applies to every tile it can, and each of those tiles shows it.**
  Top pages, Sources and Goals follow both filters, and the Bots, the bot pageviews and the chart's bot bars follow
  the country (a bot has no device, so they say "Any device" instead). Every filtered tile carries the filter's
  pill, and clearing any pill clears the filter everywhere. While a new filter loads, the tiles are dimmed.
  - **Privacy:** under a filter, a page, source or form counted fewer than 3 times in the period is not listed, and
    nothing is listed when fewer than 3 visitors match the filter, so a narrow filter cannot show what one person
    did. A filtered goal total under 3 reads "< 3". What is left out still counts, in each list's last line
    ("Fewer than 3 views each, or not broken down"). Unfiltered lists are unchanged.
  - **Older days:** pages, sources and goals are broken down by device and country from the day this version
    first runs. Earlier visits are in the same last line, with a sentence saying so, instead of looking missing;
    goals from before say how many are in no filter, and the conversion rate shows only when every goal of the
    period is placed. Under a device filter, goal figures are marked approximate (≈): a form's device is read
    without the page's own hints.
  - **Storage:** the breakdown is kept beside the exact lists for the same 25 months. Each finished day keeps its
    busiest 1,000 page, 500 source and 200 goal rows per site, by count (up to 10,000 / 5,000 / 1,000 during the
    day), so a burst of one-off traffic cannot decide what is kept: about 13 KB a day for a site with 150 visitors
    a day, at most about 110 KB. Every total stays exact.
  - Agents: `get_site_stats` returns the same filtered lists and a `breakdown` of what they could not place.

### Fixed

- **Statistics: "1 visitor"**, not "1 visitors", in the Devices tile.

- **Searchable lists: Enter picks the first match of a new search.** Typing narrowed the list but kept the row
  highlighted before by its position, so typing `de` in a country list and pressing Enter could pick Sweden instead of
  the first match. Every searchable list in the editor had this (page, template and parent pickers too).
- **Searchable lists: Tab moves on to the next field.** Tab from a list's search box closed the list and dropped
  focus out of the form (the open list sits at the end of the page). Focus now goes back to the field the list
  belongs to, and the Tab moves on from there.
- **Searchable lists: a list under a narrow field is at least 256px wide,** and every list stays inside the window.
- **History: clearer words, a search by name, and a list that loads as you scroll.** The project's History tab
  now says what each change did and finds any change by name, however long the history is.
  - **Status:** a save is shown as **Updated**, and the change that made a page, dataset entry or other item is shown
    as **Created**. The platform records which one it was at the moment of the save, from whether the item already
    existed, so a page created again after a delete is Created too. Restored and Deleted are unchanged. The action
    filter offers the same words.
  - **Older history stays Updated:** changes saved before this release did not record whether they created the item,
    so they show as Updated, creations included, and are not guessed at. The tab says so: under the Created filter,
    and in a search that reaches them, a note gives the date from which new items are marked Created.
  - **Dataset Entry:** entries are labelled "Dataset Entry" instead of "Entry", in the rows and in the content filter.
  - **Search:** a search box finds changes by the name the row shows (a page's title, a dataset's or template's
    name), together with the content and action filters. It searches the whole history on the server, not only the
    rows already on screen, starts once typing pauses, and takes up to 200 characters.
  - **Scrolling:** a long history renders only the rows on screen, like the Pages list, and the next 50 load by
    themselves as the end of the list comes into view (the **Load more** button still works, and waits for a click
    after a failed load). New changes that arrive while you scroll appear at the top without repeating or skipping
    any row, and changing a filter or the search never mixes in rows from the one before.
  - **API:** `GET /projects/:id/revisions` takes `q` (name search) and pages with an opaque `cursor`, returning
    `nextCursor` (null at the end). This replaces `before` / `nextBefore`, which skipped changes saved in the same
    millisecond. An unknown `kind` or `op`, a search over 200 characters or an invalid cursor is now a 400 instead
    of being ignored. Revisions can carry the new `op` value `create`.

- **Statistics: only agency staff can switch them on, by an import too.** Importing a project bundle wrote the
  settings without the check a settings save makes, so a client could switch the built-in statistics on by
  importing a bundle that said so. Now a client's import, and a client's website import, leaves the setting as it
  was and applies the rest; staff import it as before. A settings save, a merge and a revision restore were
  already checked, and duplicating or creating a project from an archive is for staff only.
- **Statistics: an import that switches them on or off takes effect at once.** The visit counter kept the site's
  previous settings for up to 30 seconds after a project or website import, where a settings save applies at
  once; an editor open on the project now also sees the imported settings without a reload.
- **Statistics: a deleted project's numbers are always removed in the end.** When the cleanup failed during a
  permanent delete, the numbers could stay for up to 25 months: the hourly sweep that removes leftovers refuses to
  delete most sites at once (a restored old database looks like that), and a bulk delete looks like that too. A
  permanent delete now records the project in the statistics file before it deletes anything, removes the
  statistics even when a later step of the delete fails, and the hourly sweep finishes every recorded delete,
  however many there were. Leftovers with no recorded delete are still held back as before.
- **Statistics: the list of named referrers is capped across all sites**, not only per site, so traffic from
  many made-up referrers on many sites cannot grow memory without limit. Past the cap a visit still counts, under
  its kind of source.

- **Rank tracking: removing keywords or deleting a project no longer takes money already spent out of the monthly
  budget.** The month's spend was read from the checks, which go with their keyword or project: removing keywords
  after a check and adding them again bought every check twice while the budget showed almost nothing. What each check
  cost is now kept on its own and counts for the rest of the month, including a check whose project was deleted while
  the provider had it. Updating keeps what was already spent this month.
- **Rank tracking: checks older than 25 months are deleted**, once a day, the same period the built-in statistics
  keep. Nothing removed them before: a project with 500 daily keywords gained 180,000 a year.
- **Search engines: a site that could not be removed when its project was deleted is tried again.** If Google or
  Bing could not be reached when a deleted project was removed for good, the site stayed in the platform's account and
  nothing remembered it. It is now tried again every few hours, with the account that registered it, for up to 14 days;
  after that the server log names the site to remove by hand.
- **Search engines: a deleted project keeps its switches and Search Console owners.** Deleting a project still removes
  its site from Google and Bing, but a restored project now shows its search engines on and not verified, with its
  owners, and Verify now registers the site and gives the owners access again. A removal that could not get through no
  longer shows the search engine as off while the site is still registered.
- **Search engines: a replaced Google or Bing key no longer reports old sites as removed.** Only the account that
  registered a site can remove it; asked with a new key, Google and Bing answer as if the site were already gone, and
  the platform forgot it. Switching off now says the site was not removed, and keeps the record. When Verify now with
  the new key moves the site to another address, the old address stays on record (removed if the old key comes back,
  named in the server log otherwise); at the same address nothing is removed, since a new Bing key of the same Bing
  user holds the same site. No removal ever runs while a live project registers that address, whatever the account.
- **System Settings: removing or replacing a Google or Bing account that sites are registered with asks first.** Only
  that account can remove those sites, so they would stay in it with nobody able to take them off. The save is refused,
  account by account, with how many sites each holds and what to do: switch them off in the Search engines tile first,
  or, for a key that no longer works, **Remove anyway** or **Replace anyway** after reading that those sites stay
  registered at the old account, to be removed there by hand. Saving the same account's key again is not a change.
- **Statistics → Search performance: a deleted project's numbers are no longer kept in memory**, and answers past their
  hour are dropped as new ones come in, instead of waiting for the cache to fill.

## [0.70.0] — 2026-10-22

### Added

- **Statistics → Search performance: Google's and Bing's numbers for the site.** Once a search engine verified the site
  (Website settings → Search engines), Statistics gets a **Search performance** view, read from the platform's own
  Search Console and Bing Webmaster accounts, so neither the agency nor the client needs an account there.
  - Clicks, impressions, click-through rate and average position for the last 7, 28 or 90 days, each against the
    period before; clicks and impressions per day; the top 25 searches and pages. A choice of Google or Bing when both
    verified the site.
  - **Who sees it:** anyone who can read the project, the client included (like the search rankings). A client whose
    built-in statistics are off sees the Statistics tab for it.
  - **Freshness:** both search engines report a day or two late, so a period ends on the newest day they have reported
    and is compared with as many days before it, added up the same way. Google's newest days can still change; Bing
    updates searches and pages once a week and gives no overall position.
  - **Load:** the platform asks each search engine at most once an hour per project and period, and after a refusal not
    again for two minutes. A refusal reaches readers in plain words; its details go to the server log.
  - Nothing is asked for a site that no search engine verified, or after the Production URL changed, until it is
    verified again.

- **Search engines: sitemap submission and Search Console owners.** The Search engines tile gets a **Sitemap & owners**
  window beside **Verify now**.
  - **Sitemap:** Verify now hands the site's `sitemap.xml` to each search engine right after it verifies the site.
    A sitemap that is not taken never undoes the verification; the window can submit it again at any time (after new
    pages, say), and shows when each search engine last took it and why one refused.
  - **Owners (Google):** agency staff choose Google accounts that own the site in Search Console beside the
    platform's service account, so they (or the client) can open its reports at search.google.com/search-console.
    Only once Google verified the site; a later verification, after a new Production URL, gives them access again.
    Removing someone takes that ownership away. Owners added at Google directly are never touched.
  - **Switching Google off** takes those owners off before the platform gives the site up. An owner Google will not
    take off (one who also verified on their own) does not stop the site being given up; the tile says they stayed.
  - **Owners that did not get access** at a verification (Google refused or could not be reached) are shown in the
    window, and Save owners tries again with the same list.
  - **Two projects with the same Production URL** share one Search Console property, so its owners can't be changed
    from either; the window says why.

### Fixed

- **Search engines: giving up a site at Google no longer fails when Google never verified it.** The removal tried a
  second, double-encoded address that Google answers with an error. Measured against Google: the address takes the
  site encoded once, and a site the platform does not own answers "not an owner", which now counts as already removed.
  Only that answer does: Google's quota and rate refusals (also 403) are retried, never read as "already removed".
- **Search engines: a step that times out stops.** Every request of a step ends at the step's deadline, so a slow
  answer can no longer finish after the next step and undo it.
- **Settings tiles on a phone or tablet: no row is cut off.** A touch screen makes every button 44px tall; a tile's
  row block now grows to fit instead of hiding its first or last row (the Search engines and Shop tiles did).
- **Settings tiles in dark mode: a disabled action has a dark border** instead of a bright one, and a locked switch row
  fills its tile's width.

## [0.69.0] — 2026-10-21

### Added

- **Search engines tile: register a site with Google and Bing.** Agency staff now have a **Search engines** tile next
  to Analytics (Website settings). It registers the site with the platform's Google Search Console and Bing Webmaster
  Tools accounts, so the client needs no account of their own.
  - **Switches:** one per search engine. Each works only once the site has an https **Production URL** and the
    platform has that account. The tile shows each one's state and the reason when one failed.
  - **Verify now** opens a step-by-step progress view:
    1. finds the deploy target that serves the Production URL and tests its connection. That is Local Hosting when
       its address is the Production URL, otherwise the project's remote target; with several, it asks which one.
    2. gets each switched-on search engine's tag;
    3. deploys to that one target only, showing upload progress;
    4. asks each search engine to confirm the tag on the live site. Google then makes the platform's service account
       a verified owner and adds the site to its Search Console.
  - **Nothing happens on its own:** no publish or deploy contacts Google or Bing. Builds only keep the switched-on
    tags in every page's `<head>`, because a search engine that finds its tag gone drops the site again.
  - **Switching a search engine off** asks first. It then removes the site from that account (Search Console and the
    ownership at Google; the site at Bing) and stops tagging it. If the search engine can't be reached, the switch
    stays on so the removal can be tried again. An address another project also registers is kept.
  - **Deleting a project** removes its site from both accounts. Anything that could not be removed then is removed
    when the project is reaped.
  - **A new Production URL:** the next verification removes the old address first, and stops if it can't.

### Changed

- **Search rankings: one "Manage keywords" section for staff.** The former "Add keywords" section is now
  **Manage keywords**, and it is the only place a keyword's lifecycle happens. You add keywords there, pause or
  resume them, remove them with their history, and use **Check now**.
  - It shows how many keywords are tracked and paused, and adds a filter once the list is long.
  - It renders for agency staff (admins and developers) only. The server already refuses every keyword write
    from a client or a token.
  - The results table no longer carries pause or remove buttons, so it reads the same for everyone.
- **Statistics: a bigger Visits / Search rankings switcher.** The two tabs sit centred on a solid bar with
  larger buttons, instead of the small frosted strip.

### Fixed

- **Manage keywords: a filter can no longer get stuck, and a row waits for the list.** Removing keywords until the
  list was short enough to hide the filter left the filter applied, hiding rows with no way to clear it. And a
  row's buttons came back before the list was read again, so a second click repeated the change or tried to
  remove a keyword that was already gone.

### Security

- **sanitize-html 2.18.1** (GHSA-c9rx-x947-fp3h, moderate). Rich text with a crafted iframe that the sanitizer drops
  could make it recurse without limit and overflow the stack. Rich text drops every iframe without an https address,
  so anyone who can edit content could reach that path.

## [0.68.0] — 2026-10-21

### Added

- **Keyword rank tracking.** The platform can now record where a project's site appears in Google's results for
  chosen keywords, on a schedule, and keep the history.
  - **Statistics → Search rankings** lists each keyword with its position, the change since the check before,
    the best position in the period, a trend line and the page that ranked; opening a keyword shows its position
    over time (up is better, the editor's tooltip on each check). On a phone the table keeps the keyword, its
    position and the change, and the rest moves into the opened row. Clients see the tab once their site is
    tracked.
  - **Agency staff** also see the setup (domain, weekly or daily, how many results to read), a form to add
    keywords searched from a place chosen from the provider's list, a device and a language, "Check now", pause
    and remove, and a note when checks are not running (no provider, budget used up, or the provider refused).
  - **System Settings → Integrations → Keyword rank tracking** (instance admins): the provider, its credentials
    (a saved secret is never shown again), the monthly budget with this month's spend, a test of the saved
    credentials that shows the account balance, and the provider's last refusal.
  - **Who does what:** an instance admin picks the provider, enters its credentials and sets a monthly budget.
    Agency staff (admins, and developers on their own projects) choose each project's domain and keywords. Clients
    can only read the results, and no API key or token can change what is tracked or spent.
  - **Providers are exchangeable.** DataForSEO is the first, including its free sandbox for testing. A provider
    only runs the search; where the site appears is worked out by the platform, the same way for every provider,
    and each check records which provider ran it.
  - **Cost control:** each keyword is sent at most once a day, daily or weekly per project, to a depth of 10 to
    100 results. Checks stop for the month at the budget (10 USD until an admin changes it); a check's estimated
    cost counts against it from the moment it is sent, and a reply lost on the way is counted as paid rather than
    sent again. If the provider refuses the credentials or the balance, nothing is charged, and the reason is kept
    for the admin. A tight budget serves the longest-unchecked keywords first, so every project gets its turn.
  - Results are read against the domain a check was made for, so changing a project's domain starts a new history
    instead of comparing two sites.
  - Credentials are stored encrypted with `SW_ENCRYPTION_KEY` and are never sent back to the browser.
- **Search engine accounts in System Settings.** Instance admins store the platform's one Google service account
  (by uploading its JSON key file) and its one Bing Webmaster Tools API key. Sites will be registered with Google
  and Bing under these, so clients need no Search Console or Bing account of their own.
  - Both are encrypted at rest with `SW_ENCRYPTION_KEY`, entered only in the UI (never env vars or files), and never
    sent back to the browser: the card shows only which service account the Google key belongs to and its project.
  - **Test saved credentials** reads only. For Google it signs in as the service account and counts the sites it has
    verified and those in its Search Console, naming the API to switch on (and the project) when one is off. For
    Bing it counts the account's sites.
  - A wrong file (an OAuth client file, a user credential, something that is not JSON) is named as soon as it is
    picked, and nothing in a save is stored unless all of it is valid.
  - The key file's own token address is ignored: the platform signs in only at Google's fixed endpoint.

### Changed

- **Statistics belong to the agency.** Only agency staff (an admin or a developer) can switch the built-in
  statistics on; the server refuses anyone else, an agent acting for a client included, and anyone may still
  switch them off. The Statistics tab is always there for staff and appears for clients only while the
  statistics are on.
- **The AI Agent is back in Website Settings, for everyone who edits the project.** A project's own agent (its
  own provider and API key) had moved into Project Settings, which only owners can open, so clients lost it. It is
  now an "AI Agent" tile on the Website Settings board again.
  - **Use Built-In Agent** (agency staff only): switches the platform's own assistant on for one project, even
    where it is switched off or limited to staff for the instance (the platform still needs a key).
  - **Who gets which first:** a project's members are answered by its own agent first, agency staff by the
    platform's agent first; either way the other is the fallback, and staff can still pick in the chat.
- **The Datasets drawer has less space on its left.** Its content started 40px in (20px on a phone), room left over
  from when other edge tabs could sit over an open drawer. It now uses the editor's 16px gutter, matching its
  right side, so the dataset list and editor gain 24px of width.

### Fixed

- **The slot picker in the skeleton editor is readable in dark mode.** The editor's title doubles as a dropdown
  of the five chrome slots (main navigation, sidebars, footer, bottom). Its open list showed near-white names on a
  light background in dark mode. The list now has its own colours in both themes, with the current slot shaded.

### Security

- **vite 8.3.4** (editor build tooling) clears GHSA-698v-4r3x-3vcv: the dev server's open-in-editor helper did not
  escape `%` on Windows. Only the development server used it; the built editor and the runtime image never did.

## [0.67.0] — 2026-10-20

### Added

- **Agents deploy the site: `deploy_project`.** One MCP tool puts the site live wherever it is hosted. It deploys
  to every deploy target, or one by `targetId`. For Local Hosting it builds the copy the platform serves. For FTP,
  SFTP or git it builds fresh and uploads. Before this, agents could only publish: on a site hosted elsewhere that
  built a copy nothing served. Each target needs its own permission, as before: `publish` for Local Hosting,
  `deploy` for a remote target. A connection holding only one of them is told which targets it left alone. The
  result reports every target, and one failing doesn't stop the rest. For a shop it carries the price lists
  checkout now charges, as publishing did.

### Changed

- **The clone workflow no longer deploys on its own.** It used to publish when every page passed. Deploying can now
  upload to a remote target, where it would replace the client's live site, often the very site being cloned. So
  the agent now hands over the preview to review and deploys only when asked.
- **Statistics tab:**
  - **Tooltips:** hovering a day in the chart or a country on the map shows the editor's own tooltip, with one
    figure per line, instead of the browser's plain one-line tooltip. The chart's tooltip sits above that
    day's bar, and the map's says whether a click filters.
  - **Filter pills:** an active device or country filter now also shows in its own section (Devices,
    Countries, Map), as well as above the figures. Either copy clears it.
  - **Buttons:** the "Open Website Settings" button uses the editor's primary button, as does the Analytics
    window's "Turn on the consent banner" (as a secondary button).
  - **Wording:** the tab's hints now say "deploy" rather than "publish".

### Deprecated

- **`publish_project`** (MCP): use `deploy_project`. It still works as before: it builds the Local Hosting copy
  and never uploads to a remote target. It is no longer offered to the on-page assistant.

### Fixed

- **A remote deploy now sets the prices checkout charges.** Only a Local Hosting publish used to write a shop's
  price lists.
  - A shop deployed only by FTP, SFTP or git refused every checkout ("no published price list yet").
  - A shop published once and later deployed remotely charged the prices from that publish, while its pages
    showed the new ones.

  Every successful deploy now saves its build's price lists, and a failed upload leaves them unchanged. A project
  has one price list, so the most recently deployed build sets it. A shop both locally hosted and deployed
  elsewhere should deploy both together, which `deploy_project` does by default.
- **A deploy started right after another one answered is no longer refused as "already in progress".** The
  deploy routes that answer in one response (not the editor's streaming one) replied before deleting their
  temporary build, and released their lock only after the deletion. An agent deploying several targets in a row
  hit this.
- **The schema.org `logo` and `image` are absolute URLs again.** A site with a site URL already had an absolute
  `og:image`, but the logo and image in its JSON-LD were page-relative (`_assets/…`, `../_assets/…` deeper down),
  which search engines can't resolve. They now resolve against the site URL the same way `og:image` does, and the
  record carries the site's `url`. Without a site URL they stay relative, as before. Deploy a site again to pick
  it up.
- **The schema.org `@type` of an imported site is a real type name.** The website importer stored the type in
  spaced form ("Educational Organization"), which was emitted as the `@type` and isn't valid. It now keeps the
  exact type. Types already stored with spaces are joined back into the name when the page is built, and a value
  that can't be a type name falls back to `Organization`.

## [0.66.0] — 2026-10-19

### Added

- **Built-in statistics: the platform counts a site's visits itself.** No third-party tool, no cookie and nothing
  stored on the visitor's device. An owner switches it on per site in Website Settings → Analytics; the numbers
  are in a new **Statistics** tab and, for agents, the new `get_site_stats` tool. It works for local hosting and
  for sites uploaded by FTP, SFTP or git. See [docs/statistics.md](docs/statistics.md).
  - **What it counts:**
    - human (organic) and bot traffic, with bots split into search engines, AI crawlers and assistants, SEO
      tools, uptime monitors, link previews and other bots;
    - for humans, the device (desktop, mobile, tablet) and the country, counted together so the tab can filter
      by either or both;
    - top pages, traffic sources (direct, search, social, AI assistant, referral, campaign) and form submissions
      as goals.
  - **Bots on local hosting:** crawlers rarely run a page's script, so a page the platform serves to a bot is
    counted as it is served. Sites hosted elsewhere only see bots that run JavaScript.
  - **Privacy:** the IP address and user agent are never stored. A visitor is counted once a day by a hash with
    a salt that rotates at midnight UTC and is deleted after two days. Only daily totals are kept, for 25 months.
  - **Lightweight:** nothing is written per visit. Visits are classified and added up in memory, and the totals
    are written once a minute to their own file, `analytics.db`. The page script is under 1 KB and sends one
    request per pageview. The country database (DB-IP Country Lite, CC BY 4.0, attributed in the tab) loads only
    once a site counts visits; `SW_GEOIP_DB` can replace it with another MaxMind-format country file.
  - **Abuse-resistant:** every page's route is signed when it is published, so a stranger posting to the public
    collector cannot invent pages. A site with a site URL counts only pages running on its own host. Every
    in-memory structure is capped per site, so one site under attack cannot cost another its accuracy.
  - **Lifecycle:**
    - A soft-deleted project stops counting and keeps its numbers for a restore.
    - Deleting a project for good removes its statistics.
    - An hourly sweep removes any statistics no existing project owns.
    - Freed space is returned to the filesystem.
  - **Sites on other hosts need a public URL** (`SW_PUBLIC_URL`) to report visits. Without one, builds for
    remote targets ship no counter and the Statistics tab says that only locally hosted visits are counted.
  - The tab shows visitors, pageviews, bot share and goals, a daily chart, devices, countries with a world map,
    pages, sources and bots, and downloads each table as CSV.

- **Plausible, Umami, Matomo, Fathom and Simple Analytics as built-in integrations.** Until now the consent
  manager knew only Google Analytics 4 and Tag Manager; any other analytics tool had to be added as a custom
  script, where it could not be identified correctly.
  - Each preset takes the identifier from the tool's own snippet: Plausible's `pa-…` script id (or the site
    domain for its older snippet), Umami's website id, Matomo's site id, Fathom's site code. Simple Analytics
    needs none. Self-hosted Plausible and Umami take the instance address; Matomo always needs it.
  - The platform loads each tool the way its vendor documents, including the start-up call Plausible's current
    snippet needs and Matomo's command queue, and allows exactly the addresses each tool contacts in the site's
    content security policy.
  - **Cookieless tools can load without a consent banner.** Plausible, Umami, Fathom, Simple Analytics and
    Matomo (with its cookies switched off) set nothing on the visitor's device, so the owner may let them load
    on every page without waiting for consent (`requireConsent: false`), with the consent manager on or off.
    Google Analytics, Tag Manager and custom scripts always wait for consent. Whether a site still needs consent
    for a cookieless tool is the owner's legal decision.
  - Google Analytics 4 and Tag Manager sites also allow `www.google.com`, where GA4 now sends some of its data.
    Google's own guidance lists every `*.google.com` host, but that would also open the way to Google Apps Script
    and Forms, so only the host GA4 uses is added.

- **An Analytics tile in Website Settings.** It lists the site's analytics tools and opens an editor for just
  those, without the chat widgets and other integrations the Consent tile also holds.
  - Every tool has its own fields: Google's measurement id, the site id from the tool's own snippet, the
    address of a self-hosted Plausible, Umami or Matomo, and for cookieless tools a "Load without consent"
    switch.
  - When a tool waits for visitor consent but the consent banner is off, it can never load. The tile then reads
    "Banner off", and the editor says so and offers to turn the banner on.
  - The Consent tile's integration editor offers the same tools.

### Changed

- **Head HTML is no longer suggested for analytics.** The Head HTML slot was labelled "analytics, meta", but a
  tracker pasted there runs before any visitor consent, and on platform hosting the site's security policy
  blocks it while the preview shows it working. The slot now says it is for meta and verification tags, and
  the document map flags a known tracker in Head HTML or Scripts ("Google Analytics: move to Analytics"). The
  agent guidance says the same.

- **The agent design guide accepts the familiar website header.** The guide's generic-template check
  counted a header with the logo on the left, links on the right and one button far right as a sign
  of the stock AI layout. In the v0.65.0 test builds, four of five sites still chose that header,
  because it is where visitors expect the menu. The guide now calls it a usability convention: agents may
  use it whenever it serves visitors, and vary the pages instead. The four-column footer stays on the
  list, and a thin utility strip over a centred wordmark still counts as the second-wave look.

### Fixed

- **Security: a made-up `Authorization: Bearer` header no longer bypasses rate limits.** The rate limiter keyed a
  request on its bearer token before checking that the token was real, so an anonymous client could send a
  different random token with each request and get a fresh bucket every time. That defeated the per-IP limits
  on every public route, including login, form submissions and the statistics collector. A bearer token now
  selects its own bucket only once it has authenticated; until then the request is limited by its IP address.

- **Sites built by the isolated build worker (`SW_BUILD_WORKER=true`) keep their form endpoints and captchas.**
  The worker received neither the instance's public URL nor the project's captcha settings, so a site it built
  posted its forms to a root-relative address — nothing, once uploaded to another host — and showed inert
  captchas. Both are now passed to the worker, along with the statistics signing key.

- **Saving Website Settings no longer deletes an agent's data files and extra CSP origins.** The editor
  replaces `website.*` on every save, and `website.dataFiles` and `website.cspOrigins`, which only agents and
  the API set, were not carried through, so any unrelated edit in the Website section removed them.

- **Consent-gated analytics now behave as visitors and owners expect.**
  - **Vendor attributes are kept.** A gated script (`<script type="text/plain" data-sw-consent="analytics">`)
    lost every attribute except `src`, `async`, `defer`, `crossorigin` and `id` when it was released. Plausible
    (`data-domain`), Umami (`data-website-id`), Fathom (`data-site`) and others identify the site through such
    attributes, so they loaded but recorded nothing. The released script now keeps its attributes, except the
    gate's own markers: it copies `data-*` attributes plus `src`, `async`, `defer`, `crossorigin`, `integrity`,
    `referrerpolicy`, `nonce`, `id`, `class`, `charset` and `fetchpriority`.
  - **Google Consent Mode v2.** Google Analytics 4 and Tag Manager integrations now receive Google's consent
    signals: everything denied by default, then the visitor's choice, before the tag starts, and an update
    whenever the visitor changes it. Google expects these signals for visitors in the EU/EEA.
  - **The owner's previews are no longer counted.** The editor's draft preview accepted every consent category
    so embeds would render, which also loaded Google Analytics and any other analytics or marketing code. Those
    now never run in the preview. Embeds and functional widgets still render there.
  - **Withdrawing consent takes effect at once.** Withdrawn consent used to apply only from the next page load,
    and the tracker's cookies stayed behind.
    - The known tracker cookies of a withdrawn category (`_ga`, `_gid`, `_gcl_au` and the like) are now deleted
      at once.
    - If a script from that category already ran on the page, the page reloads so the rest of the visit runs
      without it. It does not reload while a form on the page holds unsaved input.
    - A Google tag is also told immediately through Consent Mode.
    - Authors can take over the reload by cancelling the new `sw:consentrevoked` event; `detail.reload` says
      whether the runtime would have reloaded.

## [0.65.0] — 2026-10-19

### Changed

- **Agents now design each site for its own business instead of filling in one template.** The agent
  design guide used to hand every agent the same copy-paste page, so sites built by different agents for
  different businesses came out with one skeleton. That page was a split hero with two buttons, three icon
  cards, alternating image rows, a stats band, testimonials, pricing, an FAQ and a gradient
  call-to-action, with a fixed type scale and a "6–9 sections" quota.
  - The guide now asks the agent to decide an art direction first, from the brief and the brand: layout
    approach, type, colour, shapes, imagery, motion, header and footer. The agent states that direction
    in one line, and saves its choices as brand tokens.
  - Pages are composed from a wide menu of openings, sections and layout devices.
  - A "generic-template check" lists the stock layout's hallmarks. Four or more on one page means the
    layout gets reworked.
  - The header and footer recipes are described as mechanics to keep, not a look to copy.
  - A before/after test on three briefs showed that the stock skeleton was gone. The three new sites had
    converged on a second shared look: cream paper with a serif, monospace captions, a utility strip over a
    centred wordmark, and a footer opening with one big statement. The guide had suggested those header
    and footer options first, and all its examples were printed artefacts. Its second round:
    - names that "second-wave template" in the check;
    - drops the stock header and footer options;
    - draws its example ideas from materials, light, motion, scale, colour, pattern and space;
    - asks for a reason to use the fonts generated sites reach for by reflex.
  - The rules that keep sites working are unchanged: theme colours for dark mode, the shared content
    width, fonts, image sizing and editability.

### Fixed

- **Checkboxes and radio buttons in hand-written forms keep their size.** Inside a
  `<form data-sw-form>`, daisyUI `checkbox`, `radio` and `toggle` controls shrank to thin 2px bars. Native
  controls sized with classes like `w-5 h-5` lost their width. The platform form style now leaves
  checkboxes and radios alone, so they keep their normal, daisyUI or author-set size. Forms rendered with
  `{{sw-form}}` look exactly as before.
- **The date picker's range mode works again.** `data-mode="range"`, any `data-months` of 2 or more,
  `data-mode="datetime"` and `data-mode="time"` all failed with an error, leaving a plain text box. The
  error also stopped every picker after it on the same page from loading. Only the plain date picker was
  working. All modes now open: range shows its two-month view and writes "start – end" into the field.
  This broke in v0.57.0, when the calendar library (vanilla-calendar-pro 3.4.0) began requiring its
  multi-month and time features to be switched on explicitly.
- **The mobile menu now closes when a visitor taps a link to a section on the same page.** The page
  scrolled to the section, but the stock slide-in menu (the `#sw-nav-drawer` checkbox) stayed open on top
  of it.
  - This covers `#section` and `/#section` links and links that open a dialog, on the published site and
    in the editor preview.
  - The checkbox fires a `change` event when it closes, so a site's own listeners see it close.
  - Links to other pages, and every link with JavaScript off, behave as before.
- **ScrollSpy no longer highlights two items in a header split either side of a centred logo.** Each
  half was treated as its own menu, so each half kept one item lit.
  - Now all spied lists in the same navigation share one active item. That includes the desktop halves
    and the mobile menu. Wrapping both halves in `data-sw-scrollspy` is no longer needed.
  - A separate spy elsewhere, such as a sidebar table of contents, still keeps its own active item.
- **`border-b border-dashed` draws only the bottom border.** Sites get Tailwind without its reset, so
  every side kept the browser's default 3px width. A border-style class then drew a dashed or dotted box
  instead of one rule; `divide-dashed` did the same. Border widths now start at zero, except on form
  controls, buttons, fieldsets, `<hr>`, dialogs and tables or images with a `border` attribute, which
  keep their own borders.
  - Published sites change on their next publish only where this bug showed. The example project's 91
    pages render identically at desktop and phone width.
  - One case does change: a border style with no width anywhere (`border-solid` alone, or
    `style="border-style:solid"`) used to draw a 3px border and now draws none, as in standard Tailwind.
    Add a width class such as `border` or `border-2`.
- **The recipe snippets the agent guides point to can be read.** `get_content("snippet","nav-header")`,
  `form-custom` and the other built-in recipes returned 404, because they live in the instance-wide
  library rather than in the project. The MCP tool now falls back to that library for a snippet or
  template the project does not have. The result is marked read-only and says how to override it with
  a project snippet of the same name. This works with project keys and member tokens. The
  `list_content` and `get_content` tool descriptions name the built-in recipes and say to read them with
  `get_content`; `list_content` itself still lists only the project's own.
- **A Google Maps embed from `maps.google.com` loads.** That address redirects to `www.google.com`,
  which the site's content security policy did not allow, so the map frame stayed blank. The policy now
  also allows the redirect target for Google Maps addresses. This applies to any iframe on a
  `maps.google.*` or `google.*` address, not only to map paths, so such an iframe also allows
  `www.google.*`.
- **A third font is easier to set up correctly.** The design guide now says how to add a third face
  beside the heading and body fonts. You select the font and reference it from a named slot
  (`font-<name>`).
  `typography.fontFamilies` only names a font and ships no file.
  - A settings write now warns when a font it names is not served: a `fontFamilies` entry or a system
    slot naming an uninstalled face, or a slot pointing at a missing font asset. The warning names the
    fix. The write still goes through.
  - A `fontFamilies` entry with no generic fallback now gets one (`JetBrains Mono` becomes
    `JetBrains Mono, monospace`). Before, a missing font showed in the browser's default serif.
- **`preview_page` screenshots of long pages are readable now.** A long page used to be squeezed into a
  single 2,000px-tall image, so a 1440px-wide page came back about 360px wide and the phone view about
  65px wide: too small to judge type or detail. Agents gave up on the tool and drove their own browser.
  - The page is now shown at half size. It is cut into parts of about 2,700px of page each, and a call
    returns up to two parts per screen size, starting from the top. The reply says how many parts the
    page has, and `segment: 3` asks for the next ones.
  - A phone-width page is laid out as side-by-side columns in one image, so it usually fits whole.
  - The new `screenshotSelector` argument shows one section on its own, at up to full size, for a
    close look at type and spacing.
  - Each part is taken separately, which needs about half the browser memory of one tall capture. A
    preview now reserves memory according to what a capture really needs, so on a small server it is
    skipped as "out of memory" far less often.
  - Older clients that send none of the new arguments still get one image per screen size. It is now
    taken at its final size, and a medium-length page is no longer blown up and blurred.
- **Screenshots no longer move sticky elements.** A sticky sidebar column used to be captured squeezed
  down to the width of its text, or pushed down the page when its parent was positioned. A sticky
  header could also leave a gap that the content below slid into. Sticky elements now stay exactly where
  the page lays them out. A fixed element inside a positioned parent also keeps the place it has on
  screen. This applies to `preview_page` and to every comparison screenshot.
- **`pagespeed_audit` no longer crashes the server, and "both" returns results.** On a server with
  768MB of memory, an audit used to run the whole service out of memory and restart it. The caller then
  saw a bare "502 Bad Gateway". Desktop audits almost never finished, and "both" (mobile and desktop)
  never did.
  - Lighthouse used to run inside the server's own JavaScript memory, and a single audit added up to
    240MB to it. That is why the server kept failing with "JavaScript heap out of memory". Lighthouse
    now runs in a separate worker with its own 256MB limit. A page too heavy for that fails on its own
    with a clear message, and the server keeps running. The memory is also handed back as soon as the
    audit ends.
  - Lighthouse also takes a full-length screenshot for its own report. Nothing here uses it, and on
    desktop it almost doubled the browser's memory. It is now turned off.
  - Each audit now checks that there is memory to spare before it starts. If there is not, it answers
    with a clear "try again shortly" message instead of taking the server down. An idle screenshot
    browser is closed first to make room. Only one audit runs at a time: the next few wait their turn,
    and beyond four waiting a new request is told right away to try again shortly.
  - A run that takes longer than 150 seconds is stopped and reported as a timeout that is worth
    retrying.
  - With "both", if one device fails, the other device's result is still returned, along with the
    reason the missing one failed. The editor's audit panel shows that reason too.
  - A crashed browser tab now says it is almost always a memory problem and is worth one retry.
- **Tailwind classes inside a Handlebars condition are styled on the published site.** In markup like
  `<div class="p-6 {{#if (eq phase "dusk")}}bg-orange-500{{/if}}">`, the quotes around `"dusk"` hid
  `bg-orange-500` from the published and draft site's stylesheet. The editor preview looked right, but the
  published block was unstyled.
  - Classes in every branch now count: `{{else}}`, `{{else if}}`, `{{#unless}}` and nested conditions,
    with single or double quotes.
  - Classes that only exist once the page is rendered are now styled too, as they already were in the
    editor preview. Examples are a built name like `bg-{{tone}}-600` and classes in a helper's output,
    such as the default `h-5 w-5` of an `{{sw-icon}}` or the `rounded-sm` of a language flag. When only
    such a class changes, the stylesheet's cache-busting `?v=` changes with it, so visitors get the new
    rule.
  - Only classes that produce CSS count. Rendered classes that produce none, like the platform's own
    `sw-icon` or an imported page's `wp-image-12`, change nothing: a site without utility classes still
    ships no stylesheet, and a site whose pages render no new utility builds exactly as before.
  - If a site has so many classes that some had to be left out, the publish result now says so
    (`utilityClassesCapped`) and the server logs a warning.
  - Raw-HTML pages still add nothing to the shared stylesheet.
  - A class attribute full of unclosed `{{` or `{{!--` no longer stalls a publish or a preview. One such
    256 KB page took about 19 seconds to scan; it now takes milliseconds.
- **AVIF images no longer ship an oversized fallback.** With `{{sw-image … format="avif"}}` or site-wide
  AVIF delivery, the fallback image inside the `<picture>` got the largest file (up to 2400px wide), with
  no `srcset` or `sizes`. `pagespeed_audit` flagged every AVIF image as oversized. The fallback now gets
  the same responsive `srcset` and `sizes` as a WebP image, so the audit has nothing to flag.
- **Checkboxes, radio buttons and toggles in a hand-written cart order form keep their size.** In an
  authored cart drawer, daisyUI `toggle`, `checkbox` and `radio` controls shrank to thin 2px bars. Native
  controls sized with classes like `w-5 h-5` lost their width. A checkbox placed in an `order-field`
  wrapper was stretched into a full-width bar. The cart style now gives these controls only their row
  layout, as the form style does since the fix above. The platform's own cart drawer looks exactly as
  before.
- **A bulk change no longer floods the editor with reloads.** An editor list refreshes itself when an
  agent or another tab changes its content, and a bulk operation reports one change per item. The list
  used to re-read itself for every one of them.
  - Moving 450 unused files to the Recycle Bin made the File Manager send about 900 requests, and the
    session's rate limit refused hundreds of them.
  - The same happened in the forms list (five requests per change), the datasets view, the page list
    and the snippets and templates rails.
  - Each list now reads at most once at a time. Changes that arrive during a read trigger one more read
    when it finishes, so a burst of any size costs two reads and the list still ends up current.
  - An older read that answers last no longer overwrites a newer list. In the datasets view, a read for
    one dataset that answered after the author switched to another showed the first dataset's rows under
    the second one's heading. The page list and the snippets and templates rails were already protected
    against this; the forms list, the datasets view and the File Manager now are too.

## [0.64.0] — 2026-10-18

### Fixed

- **The current nav link no longer turns into a dark filled pill after a republish.** daisyUI 5.7.38
  (bundled since v0.62.0) started painting any `.menu` link with `aria-current` like `.menu-active`: a
  `--color-neutral` background plus a shadow. The platform's nav pattern puts `aria-current="page"` on the
  current link, and scrollspy sets `aria-current="true"`, so every site built that way gained the pill on
  its next publish. Nothing in the site's own CSS or markup changed. Where a site recolours `.active` text,
  this was text on a background of nearly the same colour.
  - The site stylesheet now leaves `aria-current` alone, as it did before v0.62.0. `aria-current` stays in
    the markup for screen readers.
  - The visible active state again belongs to `.active`, the nav effects and the site's own CSS.
  - `.menu-active` still gets its pill.
  - The current item highlights on hover and focus like every other item.
  - The same applies to `.dock` items, which had gained daisyUI's active bar.
  - **A site published on v0.62.0 or v0.63.0 keeps the pill until it is published again.**

## [0.63.0] — 2026-10-17

### Added

- **Shop markets: one shop selling in several currencies and regions.** A shop could charge in one
  currency, at one set of prices, through one provider. It now has **markets**, the first being the
  default. Each market has a currency, the countries it ships to, a default language, its own
  shipping and tax, and the payment providers it offers. An optional *Rest of world* market covers
  every country no other market claims.
  - **Prices are entered per market, never converted:**
    - `{{sw-add-to-cart prices=…}}` takes `{ eu: 95, ch: 99 }`, and the new `{{sw-price prices=…}}`
      shows the price.
    - Each market gets its own sealed price list at publish, in its own currency.
    - A product with no price in a market is shown there as *Not available in …*.
    - Existing pages with a single `price=` keep selling in the default market.
  - **Visitors pick their market with a switcher:**
    - It is in the default cart drawer, and `{{sw-market-switcher}}` places one anywhere else.
    - It starts from the page language, then the browser's region. The choice is remembered.
    - Prices switch to that market's currency, and there is one cart per market.
  - **Checkout asks where the order ships:** only that market's countries are offered, and the server
    checks it again. It charges in the market's currency from the market's own price list, with the
    market's shipping and tax, through a provider that market offers. A provider that declares its
    currencies is never asked to charge one it does not list. Orders record their market and ship-to
    country, and both order emails say where the order ships.
  - **In the editor:**
    - **Settings → Website → Shop → Markets** has a card per market: name, currency, countries
      (one market each), the language it is the default for, rest of world, which checkout channels
      it offers, and its shipping and tax in its own currency. The first card is the default market.
      The schema's checks are shown on the board as you edit.
    - A new dataset field type, **Prices**, has one input per market. A blank market means the
      product is not sold there.
    - The orders inbox shows each order's ship-to country and market.
  - A shop without markets works exactly as before.

- **A shop can take payments through several providers.** A project could hold keys for exactly
  one payment provider, so a shop wanting a card provider for one region and a local one for another
  had to pick one. Now:
  - Each checkout channel names the provider it charges through.
  - Each provider has its own keys, its own test/live mode, its own *Prove it works* and its own
    webhook URL, under **Settings → Website → Payments**.
  - Webhooks, reconciliation and refunds always use the provider the order was taken through.
  - Removing a provider's keys is refused while a checkout channel still uses it.
  - Existing projects keep working unchanged: the keys they stored are read as before and moved to
    the new shape the next time they are saved.
  - `PUT /projects/:id/payment/mode` takes a `gatewayId` (required once there are several),
    `GET /projects/:id/payment` lists them all as `bindings`, and
    `DELETE /projects/:id/payment/:gatewayId` removes one.

- **Dataset entries in the site's other languages.** On a multilingual site a dataset needed a full
  copy per language (`services` + `services_de`), so every price, photo and link was entered and kept
  up to date twice. An entry now carries its other languages itself, as `translations`, holding only
  the fields that differ there. Any field can differ — text, a photo, a price, a list. A field left
  alone follows the main language, so a price changed once changes on every language page that did
  not set its own.
  - **On the site:**
    - A page in German shows each entry in its German version, falling back to the main language
      where there is none.
    - This covers `{{#each}}` loops, `{{item.…}}` access and `{{#sw-pick-entry}}`. A **reference**
      field, which is read with `{{#sw-pick-entry}}`, therefore also gets the referenced entry in the
      reader's language.
    - It applies to published pages, the editor preview, `preview_page` and the code editor's render.
      Site search follows, since it indexes the rendered pages.
    - A data file takes `locale` to emit one language.
  - **Editor:** the entry dialog has a language switch. **Translate to German** starts the German
    version with every field showing the main content to edit, and only what you change is stored.
    Each field reads *same as English* or *changed*, with a reset button. **Remove German version**
    undoes it. The entries list shows which languages each entry has.
  - **Agents** write `translations: { de: { … } }`. A merge write (`merge: true`) changes one
    language, and `null` either makes a field follow the main language again or removes a language.
    Only a language the site has is accepted, never its main one.
  - Removing a language from the site removes it from every entry. History keeps the old version.
  - **Existing `<dataset>_<locale>` copies keep working** and still take precedence for their
    dataset. The `localized` field flag, which never did anything, is no longer documented: every
    field is translatable.

- **Agents can run a shop, and write payment providers.** Over MCP an agent could build a shop but
  not operate one. New tools:
  - **Orders:** `list_orders`, `get_order`, `set_order_fulfilment` and `resend_order_mail`. They show
    where each order ships and whether its emails arrived, without the buyer's private order-page
    token. A token moves only paid orders, and resends only an email that failed.
  - **Payments:** `list_payment_providers` shows which providers the project can use and whether its
    keys are entered for test and live (names only, never values). It also lists what would stop a
    checkout, such as a channel whose provider has no keys.
  - **Provider definitions:** `list_gateway_definitions`, `fork_gateway_definition`,
    `put_gateway_definition` and `delete_gateway_definition`. They need an API key or member token
    owned by an instance admin, with the new **`payments:provider:write`** option, which instance
    admins can tick when creating one.
  - **Limits on what a token can do:**
    - It cannot change or delete a provider that is taking live money, or one any project has
      entered keys for (it can fork instead).
    - It never enters keys or proves a provider: both stay with a person.
  - **Proving a provider:** the payment keys dialog now lists enabled providers that have not been
    proven yet, for instance admins. Before *Prove it works* it shows where the keys and buyers go,
    and it warns when a provider's addresses differ from the shipped one it was copied from or is
    named like. A proof no longer counts if the definition was edited while it ran.
  - **Stricter definitions, for every author:**
    - A secret key may only travel in a request header or through the provider's sign-in settings.
    - A web address written into a request must be one of the provider's own.
    - Private and internal hosts are refused, as are placeholders the platform does not fill in.
  - The agent guides gain a `payments` guide, and the shop guide covers providers and orders.

### Fixed

- **Text typed into the preview could be lost when the preview reloaded.** In the header/footer
  editor, picking an image, editing a link or saving HTML source reloads the preview once the save
  lands, and the reload shows the saved copy. Text typed after that change and not yet saved vanished
  from the screen. The next edit to that text, read back from the screen, then saved over it. Every
  reload of a preview you type into now waits until you have paused (2 s) and every pending save has
  landed. A render you typed through is thrown away and redone. The page editor works the same way,
  and a reload that typing on the page cancelled is no longer dropped.

### Security

- **Payment-provider calls reach only public internet addresses, and never follow a redirect.**
  Provider definitions were checked by name only. A name that looks public but points into a private
  network, or a provider answering "go here instead", could make the server contact devices on the
  operator's own network (a router, a NAS, cloud metadata) on every checkout. Every provider call now
  looks up where the address leads, refuses it if any part is private or it does not resolve, and
  connects only to the address it checked. A redirect fails the call. A request that may already have
  reached the provider is never sent again, so a refund cannot go out twice. *Prove it works* says
  plainly when an address was refused. The importer's check also blocks a few more internal ranges
  (`198.18.0.0/15`, `192.0.0.0/24`, multicast, `fec0::/10`).

## [0.62.0] — 2026-10-16

### Added

- **Page-speed audit: what blocked the main thread.** Lighthouse files long tasks and non-composited
  animations as informative audits, so the recommendation list never showed them, and the scored
  diagnostics only said "Other: 2 s". When Total Blocking Time or the performance score is poor, the
  audit now adds a main-thread section (route, MCP report and the editor's Page audit tab): the longest
  tasks (script, duration, start) and every animation the compositor refused (element, animation name,
  animated properties, Lighthouse's reasons). Bounded to five of each. `forced-reflow-insight` now lists
  its source locations and reflow time instead of a bare title.

- **System settings → New projects: a default image size cap.** New projects have always started
  with their upload cap at 2400px, the widest size a site serves, but that value was fixed in code. An
  instance admin can now choose it (200–10,000px), or tick **No cap** to have new projects keep
  full-resolution originals. It applies to projects created after the change; existing projects keep
  their own value under Settings → Website → Images.

- **Database integrity: Fix all issues now has something to fix.** The button only appeared when an
  issue had a repair it could run unattended, and most real reports had none, so it seldom showed:
  - **History of a deleted dataset is no longer reported.** Deleting a dataset keeps its entries'
    history so a restore brings them back, and the check reported that undo as damage, with deleting
    it as the only fix. Every dataset ever deleted showed up as a warning.
  - **New repairs**, all of which Fix all can run:
    - *Move under the home page* for pages whose parent is gone (deleting a page leaves its children
      pointing at it). A main-language page keeps its address.
    - *Restore the template from History* for pages whose template was deleted, when History still has it.
    - *Delete the translations* of a page that is gone (restorable from History).
    - Fix all can now also delete stranded entry history, which only happens when no deleted dataset
      can bring it back, and no entries are still stored under its slug.
    - *Release the hostnames* held by a deleted project. This one stays a per-issue button, not part
      of Fix all: a deleted project keeps its domains on purpose, so restoring it brings them back.
  - **The button always shows when there are problems.** When nothing can be fixed automatically it
    is disabled, with the reason.
  - **The confirmation separates repairs from removals** and says which removals can be undone. It
    also counts what is left alone, either because it needs a decision or because it cannot be fixed
    from here.
  - **One request per 200 repairs** (`POST /admin/integrity/repair-batch`) instead of one per issue,
    which ran into the 20-a-minute repair limit on a long report.
  - **Findings that are by design** (a deleted project keeping its slug) are shown as notes and no
    longer count as problems.

- **MCP: `delete_media_bulk` bins many media files in one call.** An agent pruning orphaned imported
  files looped `delete_media`, one request per file. The new tool takes up to 200 asset ids and moves
  them to the Recycle Bin (restorable for 90 days) through `POST /projects/:id/media/bulk-delete`. Its
  result is `{ deleted, failed, requested }`, so an id that is unknown or already in the bin is reported
  without stopping the rest. Like `delete_media` it needs the opt-in `content:delete` capability. The
  route keeps its flat limit of 30 calls a minute for API keys too, which is 6,000 files.
  - **The in-editor assistant is not given it** (it keeps `delete_media`). The assistant reads page and
    imported content, so text planted there can steer it, and it is not rate-limited: one file per step
    bounds a turn to about 60 files, 200 per call would put a whole library within one turn's reach.

- **Member tokens: one token for an agent that works across several projects.** A project key is
  bound to one project, so automation that creates and manages many sites needed a key per site —
  and could not create a site at all, because project creation only worked from a logged-in session.
  A member token (`swm_…`) belongs to a staff member instead. It reaches every project its owner can
  open, at the role they hold there, **looked up on every request**: a project it has just created is
  usable at once, and a membership that ends takes the token's access with it. Minted under
  **Account → Access keys**, which now has a *Project tokens* and a *Member tokens* section.
  - It carries the same in-project capabilities as a project key, plus five that are **off unless
    ticked**: `projects:create` (new, duplicated and imported projects), `projects:rename`,
    `projects:delete` (the recoverable soft-delete), `members:manage` (list and remove a project's
    members, list and revoke its invites) and `members:invite`. Inviting is separate on purpose: an
    invite becomes a person's own sign-in to the project — not narrowed by the token, able to open
    settings no token can, and still a member after the token is revoked.
  - `members:invite` also covers **approving an invite without its link**
    (`POST /projects/:id/invites/:inviteId/approve`), so an agent can add a person in one go. For an
    address that has no account yet this creates one and returns its password to the caller — which
    is what "gives someone a sign-in" has to mean for automation, and is why the capability is
    labelled that way. That password is temporary (see *Changed*): the token's holder has seen it,
    so its owner replaces it at first sign-in. Replacing the password of an account that already
    exists, staff invites and every instance-admin action stay interactive whatever is ticked.
  - Staff only, and only while they are staff: a demoted member's tokens stop working on the next
    request and are revoked. Minting, listing and revoking are session-only, so a token can never
    make another token.
  - **Minting asks for the account password or one of the account's passkeys**, so a stolen session
    cannot mint a token on its own. An account with neither is told to add one first.
  - **Adding a passkey now asks for your password** (or an existing passkey, for an account that has
    no password). A passkey is a way to sign in, and it can now stand in for the password when a token
    is minted — so a session alone must not be able to add one, or a stolen cookie could give itself a
    permanent login and mint with it. An account with nothing to confirm with (single sign-on only,
    no passkey on this hostname) still adds its first passkey on the session.
    `POST /account/passkeys/register/options` takes the confirmation as `currentPassword` or
    `passkey`.
  - **Changing your password asks what should happen to your member tokens.** Automation signs in
    with the token, not the password, so a routine change need not stop it — but a password changed
    because someone else may know it should. Only the member knows which, so the Password tab asks
    (when there are tokens to ask about) and will not proceed until answered. An admin issuing a new
    password for another staff member is asked the same, in the confirmation itself; closing that
    dialog cancels the reset. A caller that does not say gets the cautious reading: revoke.
  - **Each token has a daily limit on new projects, chosen when it is minted.** It can be lower than
    the instance maximum, never higher. The maximum — 50 unless changed — is set under **System
    settings → Security → Member tokens**, and lowering it tightens existing tokens at once, because
    the smaller of the two numbers is read when the token is used. A creation is counted when the
    project is created, so a failed import is not refunded. Nothing else bounded project creation; an
    unattended loop would have been limited only by the request rate.
  - **An admin can see and revoke every member token on the instance** (System settings → Security →
    *View all member tokens*): owner, capabilities, when it was last used, how many projects it has
    acted on and how much of its daily limit is spent. Revoked and expired tokens stay listed behind
    a switch until housekeeping removes them. Before this, a token could only be found from a project
    it happened to have touched.
  - A member token shows up in a project's agent connections once it has acted there. Only its owner
    or an instance admin can revoke it from that list, because revoking is account-wide.
  - Housekeeping removes a dead token 90 days after it expired or was revoked, with its per-project
    activity; the project-creation ledger of a token that is still alive is pruned after 30 days, as
    the daily limit only ever reads back one.
  - `GET /api-key/self` now answers with a `kind` (`project` or `member`); a member token names no
    project and lists what it can reach with `GET /projects`.
  - **Over MCP, a member token works across projects from one connection.** Every project tool takes
    a required `project` argument (an id from the new `list_projects`), so each call names its
    project and nothing is remembered between calls. `create_project` and `duplicate_project` make a
    new one and return its id. `list_members`, `invite_member` and `approve_invite` manage who has
    access to a project. These six tools and the `project` argument exist only for a member token: a
    project key's tools are exactly as they were, and it cannot be pointed at another project.
  - The clone agent (`POST /projects/:id/agent/clone`) hands its loop the full authoring set. A
    member token must hold all of it to start one, so `publish` alone cannot become write and delete
    across an account. A project key is unchanged.
  - New routes: `GET`, `POST` and `DELETE /account/member-tokens`;
    `POST /account/passkeys/confirm/options` (begins a passkey confirmation — not a sign-in); and,
    for instance admins, `GET /admin/member-tokens` and `DELETE /admin/member-tokens/:id`.
    `PUT /account/password` and the two admin password-reset routes take an optional
    `revokeMemberTokens`.

- **Links to another page follow the reader's language: `{{sw-page-url "<page id>"}}`.** Translated
  pages inherit the main page's source, so a link written there runs in every language — and none of
  the existing spellings knew about languages. `{{sw-url '/contact'}}` adds no locale prefix, so a
  German reader landed on the English page, and `pages.contact` stopped resolving once the German page
  was renamed `kontakt`. The new helper gives the address of that page's translation in the reader's
  language (else the page itself; a menu placeholder gives its link target; an unknown id gives `#`)
  on published pages and chrome slots, in the editor preview, `preview_page` and `render-template`.
  - Dataset `page` fields now resolve to the reader's language too.
  - `pages.<slug>` on a translated page also matches the main-language slug; the page's own slug
    still wins.
  - The i18n guide says hreflang, canonical and `og:url` need `website.siteUrl`, which can be set
    before the site goes live.

- **`patch_text`: find-and-replace inside one long text field.** An agent fixing small things on a page
  re-sent its 12–26 KB source every time, and one long call arrived truncated.
  `POST /projects/:id/content/:kind/:id/text-patch` and the MCP tool `patch_text` take
  `{ field, edits: [{ old, new, all? }] }` for page, template and snippet `source`, the chrome slots
  (`website.mainNav`, `footer`, `sidebarLeft`, `sidebarRight`, `bottom`) and `website.criticalCss`.
  Each `old` must match exactly once (or set `all`); edits apply in order and all or nothing, and a
  422 names the edit and how often it matched. The result is validated like a full save and may not
  grow past the 256 KB field ceiling; an edit that changes nothing writes nothing.

- **MCP: `measure_header` — a fixed header's real height at every breakpoint.** `--sw-header-h` is a
  hand-written constant, so a taller custom header hid the top of every page until the agent measured
  it with its own browser. `GET /projects/:id/header-measure/:pageId` and `measure_header` (default page
  `home`) load the draft site once, measure the header at 390, 640, 768, 1024, 1280 and 1536px the way
  the clone audit does, and return a verdict per width plus the exact CSS to apply with
  `patch_critical_css`. A draft page, or one that did not render, is refused with the reason instead
  of being reported as having no header.

- **Media in bulk, alt text and fonts over MCP.**
  - `create_media_upload` takes `count` (1–50) and returns that many single-use tickets, so 78 photos
    take two calls instead of 78. A project holds at most 200 unused tickets; when the shared store is
    full, the project holding the most gives one up, so one project's batches cannot push out
    another's.
  - **Alt text** can be given on upload (tickets carry `alt`, or `alts` per ticket; `?alt=` on the
    multipart upload; `alt` on `import_image` and `POST /media/import-url`), on `PATCH` media and
    `move_media`, and in bulk through `POST /media/bulk-alt` and `set_media_alt` (200 per call, a
    result per item). Folder galleries (`{{#sw-folder}}`) now read each asset's alt instead of
    shipping an empty one.
  - **The File Manager has an Alt text field** in the image preview. Until now only an agent could set
    it.
  - **Fonts:** tickets and `upload_media` accept `family`, `weight`, `style` and `fallback`;
    `set_font_metadata` corrects an uploaded font (renaming a Google font, or colliding with another
    face of the same family, weight and style, is refused); `select_google_font` adds a Google font as
    the editor does, and `search_google_fonts` searches the bundled catalog without going online.

- **MCP: `preview_page` returns HTML an agent can read.** With `includeHtml`, the bodies of inline
  `<style>` and `<script>` elements are left out — the stylesheet alone was over 25,000 tokens — while
  small JSON data islands are kept. `selector` returns only the matching elements (tag, `#id`,
  `.class`, attribute selectors including `~=`, `^=`, `$=` and `*=`, descendant and `>` combinators),
  `screenshot: false` skips the capture and `fullHtml: true` keeps everything. Its description now says
  it renders drafts, so nothing has to be published just to look at one.

- **The back-to-top button's position is author-tunable** with `--sw-back-to-top-right`,
  `--sw-back-to-top-bottom` and `--sw-back-to-top-left`. The defaults are the old fixed values, so
  nothing moves unless a site sets them; the guide shows lifting it above a WhatsApp button.

### Fixed

- **A page-speed audit that cannot run now says why instead of `500 internal error`.**
  - **Every render slot busy:** `503` with `retry-after` and `code: "capacity"`. The slot pool's wait
    timing out was a plain error, so the audit, `inspect_source` and anything else that let it through
    answered 500. A preview screenshot skipped for the same reason is now reported as retryable.
  - **Lighthouse could not audit the page** (the page never painted, hung, a protocol timeout): `502`
    with Lighthouse's code and sentence, with loopback addresses and file paths removed. Any other
    failure (a browser crash, a refused DevTools connection) gets a fixed sentence; its own text, which
    names ports and temp paths, goes to the server log only.
  - **A caller that goes away stops the audit.** Closing the request used to only skip the reply: the
    build and Lighthouse ran on inside their render slot, so a few timed-out calls held both slots and
    the next call queued into the 500 above. The disconnect now cancels the queue wait, stops the build
    at its next step and kills the audit's Chrome. Over remote MCP the host hanging up reaches the audit
    too, and `pagespeed_audit` gives up on its own after 4 minutes (7 for both devices), which stops the
    run the same way.
  - **The opt-in isolated build worker (`SW_BUILD_WORKER`) now stops its container** when a build is
    abandoned or times out. Killing the `docker run` client left the container running with its
    memory and CPU until the build finished; each worker container is now named and `docker kill`ed.

- **Deleting a page no longer leaves rows pointing at it.** Children kept pointing at the deleted page
  and its translated titles stayed behind — the integrity check's two most common findings. Every delete
  path (the pages list, delete across languages, removing a language, the API and MCP) now applies one rule:
  - its sub-pages move up one level, to where it was; the editor's confirmation says so;
  - deleting a main-language page through the API or MCP now also removes the language variants that follow
    its code (they rendered empty without it) and detaches the ones with their own code, as the editor did;
  - its translated titles are deleted, and removing a language removes that language's titles;
  - everything removed is restorable from History — including pages removed with a language or across
    languages, which had no History copy before;
  - it is refused for the home page (or a language's home) while pages hang under it, and when moving the
    sub-pages up would put two pages on one address;
  - a bulk delete of pages is planned once for the whole selection, so a parent deleted with its child
    deletes the child instead of first moving it up;
  - a sub-page edited while it is being moved makes the delete refuse instead of overwriting the edit.
  - *Delete across languages* now needs the `content:delete` capability like every other delete. The editor
    is unaffected; an API key holding only `content:write` can no longer use it.
- **A page an agent created could vanish from the open pages list.** Each live update re-reads the list, and
  when two writes came close together the older read could answer last and overwrite the newer list, until
  something else reloaded it. Only the newest read updates the list now.
- **Other references that could point at nothing are now refused when they are written,** instead of being
  reported by the integrity check afterwards:
  - deleting a template that pages still use, including a global library template used by any project — the
    pages would fail to render, and the whole publish with them. The editor now shows which pages use it;
  - saving a page that uses a project template that does not exist;
  - saving a translated title for a page that does not exist.
- **Removing a client account that had connected an agent failed** on a database constraint (its agent grants
  were not deleted), leaving the account behind. A test now checks that every table referencing users is
  cleared, as one already did for projects.
- **The integrity check finds two more leftovers:** language variants whose main page is gone (Fix all can
  delete them, restorable from History), and pages using a `global:` template the global library no longer has.

- **Deleting many unused files at once was refused partway through.** *Search for unused files* →
  *Move to Recycle Bin* sent one request per file, and those share the general budget of 200 requests
  a minute per session — so on a large library select-all was answered with "rate limit exceeded"
  part of the way through and the rest stayed put. It now goes through a new bulk endpoint,
  `POST /projects/:id/media/bulk-delete` (`{ ids }`, up to 200 per call, needs `content:delete`),
  which moves them to the Recycle Bin in one statement and reports any id it could not find; the
  dialog sends a larger selection in batches of 200. Still the Recycle Bin, still restorable for 90
  days.

- **The icon picker stopped at 120 icons and scrolling did nothing.** Every tab ended its list in a
  hard `.slice(0, 120)` with no mechanism anywhere to raise it, so the grid rendered the first
  screenful and ran out — hiding 1393 of 1513 Phosphor icons, 155 of 275 brands and 135 of 255 flags.
  Roughly half the world's flags could not be browsed to at all; they existed only if you knew to
  search for them. It was silent, too: no count, no control, nothing to suggest the set continued, so
  it read as "that is all there is". The grid now pages as it is scrolled, with a "Load more" button
  that doubles as the scroll sentinel (so keyboard users are not stranded in a container they cannot
  scroll), and the footer always states the set size — `Showing 240 of 1513`.

- **Picking the "Regular" icon weight gave you Fill.** Regular was emitted as a bare, unsuffixed name
  on the theory that it is the shortest spelling — but a bare name does not render regular, it falls
  back to fill. So the Regular pill produced byte-identical artwork to Fill, and the weight most
  authors actually want was the one the picker could not give them. All six weights now draw
  distinctly.

- **"Administrators" in the gear menu did nothing until a project was open.** The menu offers it to an
  instance admin everywhere, including the "Pick a project to get started" screen — but the panel sat
  behind a check that only a project-scoped panel needs, so the click closed the menu and opened
  nothing. Platform staff is instance-wide, like System Settings beside it, and now opens with or
  without a project.

- **A page saved as a template did not show up in the Templates rail until the browser was reloaded.**
  The rail keeps its list while it is closed, and ignores change notifications for writes this tab made
  itself — right for its own saves, but "this tab" also covers the pages list, which is where a page
  gets promoted. So the rail threw away the one notification that would have told it. It now re-reads
  whenever it is opened, and keeps the current list on screen while it does instead of dropping back to
  a loading skeleton. The Snippets rail shares the fix.

- **A settings tile clicked while its sheet was still closing did nothing.** A sheet plays a short
  closing animation, and until that had finished the board went on believing the sheet was open — so a
  second click on the same tile changed nothing, and then the sheet finished closing with nothing
  open. Caught in the very last instant, the click instead left the sheet invisible for good with the
  page unable to scroll. Every click on a tile now opens a fresh sheet, whatever the previous one was
  in the middle of. This was also the test that turned CI red about every other run: the runner was
  slow enough to land inside an animation that is over in a few milliseconds everywhere else.

- **A red CI build now says why.** A failing `pnpm verify` wrote the gate's output and then exited at
  once — and when stdout is a pipe, as it is on a CI runner, exiting throws away whatever has not been
  flushed yet: everything past the first 64 KB or so. That is the END of the output, which is where the
  failed test's name and assertion are. So red builds arrived with no reason in the log, it read as
  GitHub truncating an oversized log, and shrinking the output only ever helped a little. The gate
  now lets its output drain before it exits, prints its verdict after the output rather than above it,
  and a new first gate proves on every run that a failing gate's output still arrives whole.
  - The log could also be whole and still read as cut: `gh run view --log` stops, without saying so, at
    the first line longer than 64 KB, and the api suite's one-character-per-test progress line is about
    100 KB. Everything after it — the api result, the coverage table, the verdict — never showed. The
    gate now wraps over-long lines, between colour codes rather than through them.
  - And the api coverage gate no longer fails at random. Function coverage sat **2.9 functions** above
    its 90% floor, and a handful of timing-dependent callbacks not firing was enough to tip it: the
    same commit measured 90.10% on one run and 89.95% on the next. Eleven routes each carried their own
    untestable copy of "abort when the client disconnects"; they now share the one tested helper, which
    leaves 13.8 functions of headroom.

- **Stopping work when the caller disconnects never worked on POST routes.** That shared helper
  listened for the *request* closing, and on current Node a request closes as soon as its body has
  been read: attached at the start of a handler it cancelled live work at once, and attached after an
  `await` — every real route — it never fired. It now listens for the response closing before it was
  sent. An import whose caller hangs up stops fetching and crawling but always finishes writing what it
  has, so it never leaves half an import. The agent import route also had the condition inverted: it
  cancelled the background job when its request ended and let a blocking one run on.

- **A write that merges into an entity no longer reverts another writer's change.** `?merge=1` writes
  and `patch_critical_css` read the entity, changed it and wrote it back, so a write landing in between
  was silently undone while both calls answered 200. They, and `patch_text`, now write against the
  version they read and re-apply on a conflict, up to 8 times; past that the answer is a 409 saying to
  retry the same call. A caller that pins `If-Match` still gets its 409.

- **Concurrent edits to one media file no longer overwrite each other.** Alt text, renames, moves,
  replacing the file, SVG edits, transforms and folder renames each read the asset and wrote the whole
  record back. They now write only the fields they own, against the version they read, and retry on a
  conflict without redoing the file work. A folder rename or move reports which files `moved` and
  which `failed`, instead of reporting success when some did not.

- **A replaced editable image stays responsive.** When an owner replaced a
  `{{sw-image … editable="key"}}` photo, the page dropped its srcset and kept the old image's width and
  height, so every replaced photo shipped the 2400px file at the wrong aspect ratio. The replacement now
  gets what a fresh `{{sw-image}}` of it would — srcset (never upscaled), its own dimensions,
  placeholder, AVIF sources and lightbox link — and keeps the author's `sizes`, alt, class and loading.
  An alt that was derived from the old file follows the new one; an alt the author wrote is kept.
  External URLs and SVGs are swapped as before.
  - Responsive candidates are built only from a stored media record's URL, so a value with spaces or
    commas can no longer add srcset candidates — in a replaced image or in a plain `{{sw-image}}` fed
    from page data.
  - On AVIF sites the publish rewrite stopped at the `;` of `&amp;` and wrote broken files such as
    `x-sm.webp;format=avif` for every page with an editable image.

- **An open mobile menu covers every float.** The stock drawer lives inside the fixed header, whose
  stacking context left back-to-top, the banner, the cart tab, the consent button and author floats
  painting over the open menu. While the drawer is open the header is raised above them, still below
  the preloader, the lightbox and dialogs. In hide-on-scroll mode, scrolling with the drawer open no
  longer drags it off-screen. The guide now writes down the z-index scale.

- **Editor: site-wide saves happen in order, and a replaced header or footer image shows.** Picking an
  image in a slot reloaded the preview about 400 ms later while the save waited 600 ms, so the preview
  showed the old image. The slot and page editors now send site-wide data through one queue and reload
  the preview once it has drained. The page editor also stored site-wide `website.data.*` values (a
  picked image, an edited link, HTML source) under a stray key in the page's own data, so the real
  value never changed.

- **The editor preview and `render-template` resolve dataset page fields as publish does** — against
  published pages, in the page's language. `render-template` resolved none, and its
  `{{sw-translate}}` now follows the page's language too.

- **MCP: a stringified `data` field gets a clear answer.** An agent that sent `data` (or a nested
  object such as `data.website` or an entry's `values`) as a JSON string was told "expected object,
  received string" and went hunting through JSON that was fine. It is now parsed leniently — raw line
  breaks inside strings, usually from a pasted HTML header, are escaped — and one that still does not
  parse is refused with the parser's reason and the shape that kind expects.

- **MCP: preview and upload addresses are absolute.** `previewUrl`, share URLs and upload tickets came
  back as paths an agent could not open. They are now full URLs built only from an operator-configured
  origin (`SW_PUBLIC_URL` or an approved origin, never the request's `Host`), and only under those keys
  and for those exact shapes, so site data and `/media/…` URLs written into sources are never touched.
  `get_scope` names the origin.

- **Uploads and publish.** Every non-image upload was read whole into memory, so the streaming path for
  large files never ran; the size caps are now checked on disk before anything is read. Publish turned
  an absolute `https://host/media/…` into a broken `_assets` path; only root-relative
  `/media/<project>/…` URLs are rewritten now.

- **The "renderer busy" notice says what is busy.** A capacity `503` now carries `reason: "busy"` or
  `"memory"`, and the editor says the renderer is busy and when to retry instead of always blaming
  memory.

### Changed

- **MCP: `pagespeed_audit` audits mobile unless asked otherwise.** With no `formFactor` it ran both
  devices, about twice as long, while the agent guide said it defaulted to mobile. It now runs mobile;
  `formFactor: "desktop"` runs desktop and `"both"` keeps the two-devices-from-one-build result. The
  route and the editor's Page audit tab still run both. The effects guide now says the audit server has
  no GPU (WebGL renders in software), which effects cost the most there, and how to find the expensive
  one with a named `patch_critical_css` block.

- **Deploying to Local Hosting now ends on the address the site is live at.** It ended in a toast that
  counted the published pages and said nothing about where they went. It now opens the same kind of
  dialog a remote deploy does: the build while it runs, then **Open live site** with the address
  written beside it, or the server's reason when it fails. The link carries the target's preview token
  when it has one, as View live does. The production URL is linked too when it names a different host;
  without one, the dialog says what that costs. Closing the dialog mid-build brings back the old toast
  when the build finishes.
  - The no-production-URL warning, in both dialogs, used to say `robots.txt` would not be generated.
    It is: only `sitemap.xml` is missing, along with robots' pointer to it.

- **A password somebody else generated is now temporary.** Approving an invite without its link, and
  issuing a new password for a member or a staff account, hand the caller a password to pass on — so
  the caller has seen it, and when the caller is a member token, so has whatever logs the token's
  holder keeps. Until now that password simply kept working for as long as its owner did not think
  to change it, long after the token that produced it had been revoked.
  - **Its owner has to choose their own the first time they sign in.** A session on a temporary
    password gets one screen — "Choose a new password" — and the server answers nothing else it asks
    for, reads included. It may not be "replaced" with itself.
  - **It stops working after 7 days** (the lifetime of an invite link) if it has not been replaced,
    and a session opened in time cannot replace it afterwards. Someone then has to issue a new one.
    The sign-in screen says it has expired — only to a person who typed it correctly.
  - **Signing in through single sign-on discards it**, so someone who was never given the password
    is not stopped at a screen asking for it. Every session the account had is ended with it — whoever
    else knew the password may have signed in first and be waiting, and must not be let in by the
    owner's arrival. With an authenticator app this happens once the code has been given, not when
    the provider answers. A passkey sign-in deliberately does not discard it: a passkey planted on an
    account must not be a way to throw away the password an admin just issued to take that account
    back.
  - **Issuing a password holds the account's open sessions too**, from their next request, until the
    new password has been used and replaced. The confirmation says so, and an editor that is open at
    the time shows the "Choose a new password" screen at its next action rather than failing with an
    error until it is reloaded. Member tokens the admin chose to keep carry on working, and the
    forced replacement does not revoke them.
  - The responses of `POST /projects/:id/invites/:inviteId/approve`,
    `POST /admin/invites/:inviteId/approve`, `POST /admin/users/:id/password` and
    `POST /projects/:id/members/:userId/password` carry `passwordExpiresAt` beside `password`, and
    the panel that shows the password names the date. `GET /me` reports `temporaryPassword`.
  - **The forced password change now stops reads as well as writes.** This is the same gate the
    first-boot admin on the default password goes through, and it used to let every `GET` through:
    in production, the well-known default credentials could not change anything but could look at
    everything. A session that has to replace its password now gets `/me` (with no project list),
    the password change, and sign-out. It cannot approve an OAuth client either.
  - A password can no longer be issued for **your own** account through a project's member list
    (the staff list already refused): it would hold the session that asked. An expired temporary
    password typed correctly is not counted as a failed sign-in.
  - The panel that shows a generated password no longer cuts it off at phone width.
  - Passwords generated before this release are not marked — there is no telling them apart from
    ones their owners chose. Migration `0035_temporary_passwords` adds two columns.

- **Dependency refresh** — the five open Dependabot PRs (#1063, #1064, #1065, #1067, #1068), merged
  onto current main as one batch because their branches conflicted with each other. Production:
  `daisyui` 5.7.28 → 5.7.46, `@fastify/multipart`, `isomorphic-git`, `jszip`, `lucide-react`.
  Development: **`vitest` and `@vitest/coverage-v8` 4 → 5**, **`eslint` 9 → 10**, `typescript-eslint`,
  `turbo`, `eslint-plugin-security`, `@types/node`, `@types/sanitize-html`, `lucide-static`,
  `simple-icons`.
  - The two vitest PRs had each sat red for a reason neither could fix alone: vitest 5 refuses the
    v4 coverage provider and vice versa, so each bump failed on the other's version. Together they
    pass with no source or config change — the same 8,534 tests, coverage gates intact.

- **Dependency refresh, second batch** — the five open Dependabot PRs (#1088–#1092), again as one
  branch. Production: **`@simplewebauthn/server` and `@simplewebauthn/browser` 13 → 14**,
  `@modelcontextprotocol/sdk` 1.31 → 1.32, `sanitize-html` 2.17 → 2.18, `isomorphic-git`, `nodemailer`,
  `lucide-react`, `daisyui`, `basic-ftp`, `chrome-launcher`. Development: **`globals` 15 → 17**,
  `vite`, `@vitejs/plugin-react`, `jsdom`, `turbo`, `eslint-plugin-security`, `@types/node`,
  `lucide-static`, `simple-icons`. Every package resolves to the version Dependabot proposed.
  - The server half of SimpleWebAuthn was the one red PR: version 14 no longer exports
    `AuthenticatorTransportFuture` (transports are plain strings now).
  - **A passkey registration is now verified without whatever attestation statement the client
    sent.** This instance asks authenticators for no attestation, but the library verifies any
    statement that arrives — and a statement is certificates the client supplies. From version 14
    that includes fetching the revocation URL written inside them, and for the `android-key` format
    it does so against a trust anchor taken from the client's own chain, before finding the chain
    leads to no real root. Taken as is, the upgrade would have let any signed-in user make the
    server request a URL of their choosing, past every SSRF guard the rest of the code goes through
    (found in review; version 13 had no such fetch, and the fix in 14.0.2 does not cover this path).
    The statement is now dropped and the response re-encoded as a `none` attestation before the
    library sees it. Nothing relied on is lost: the challenge, origin, relying-party hash, user
    presence and the credential's key and algorithm are verified as before.
  - **Passkey algorithms are now stated rather than left to the library** — EdDSA, ES256 and RS256,
    what every earlier version offered. From 14 the library's default depends on the runtime: where
    Node can do post-quantum signatures (24.7+) it offers ML-DSA-44 first. A passkey registered that
    way only verifies on such a runtime, so one made on a from-source install running a newer Node
    would stop signing in when that instance moved to the published image (Node 22). Nothing changes
    for anyone today; offering a post-quantum algorithm becomes a decision rather than a side effect
    of which Node is installed.
  - `sanitize-html` 2.18 closes three parsing gaps (raw text inside `<noscript>`, the URL of a
    `<meta http-equiv="refresh">`, and SVG `animate` elements that set a URL attribute). Output for
    ordinary rich text is unchanged. `daisyui` 5.7.47 makes `.btn-disabled` apply only together with
    `.btn`, which is how every component here uses it.
  - The lockfile is the five Dependabot lockfiles merged, with one exception: they would all have
    moved `legacy-javascript` (Lighthouse's data, pulled in as `latest`) back from 0.0.3 to 0.0.1,
    and it stays at 0.0.3.
  - The `lucide-static` bump on its own does not change the icons a site can use —
    `packages/blocks/src/icons.ts` is generated from it. See the next entry.

- **The Lucide icon set is regenerated for Lucide 1.52, and can no longer fall behind unnoticed.**
  `{{sw-icon "name"}}` falls back to a Lucide outline for every name Phosphor has no glyph for, and
  that set is generated from `lucide-static` — so bumping the package changed nothing until the
  generator ran, and it had not run for several releases while each bump read as done.
  - **96 icon names added** (2,034 → 2,130), among them `rugby-ball`, `cupcake`, `faucet`, `galaxy`,
    `credit-card-check`/`-plus`/`-minus`/`-x`, `clef-treble`/`-bass`/`-alto`. `{{sw-icon "rugby-ball"}}`
    used to render nothing and now draws the icon — which matters most for names an agent or an
    imported page writes from memory. They are usable **by name only**: the icon picker and icon
    search list Phosphor glyphs, as before, so a Lucide icon with no Phosphor twin is not offered
    there (true of about 1,590 of them, old and new).
  - **65 existing icons are redrawn** by Lucide (`key`, `leaf`, `cookie`, `ghost`, `credit-card`,
    `door-open`, `badge-check`, …). A page using one of them as a Lucide outline shows the new
    drawing after its next publish. None was removed or renamed, and the Lucide → Phosphor alias map
    is unchanged, so no name resolves differently.
  - `pnpm verify` now checks the generated file against the installed package, as it already did for
    brand icons, flags and vendored runtimes. A `lucide-static` bump is therefore red until
    `pnpm --filter @sitewright/blocks gen:lucide-icons` is run and committed — Dependabot cannot do
    that, so expect it on its PRs. It is also where an icon Lucide removes shows up as a deleted
    line, before a client page loses it.

## [0.61.0] — 2026-10-09

### Added

- **Preview share links now expire, and show the project's name in their URL.** A share link reads
  `/preview-site/<your-project>/…` instead of carrying an internal id, and it **survives a project
  rename** — a link already sent to a client keeps working and simply redirects to the new name. New
  links expire after **30 days** by default; when you create one you can pick 1 day, 1 week, 30 days,
  1 year, a specific date, or unlimited. The default for new links is set under **System Settings →
  Preview share links**. An expired link is kept in the list, labelled with the date it lapsed, so you
  can tell a link that expired from one somebody revoked — and reclaimed for good 30 days after that,
  so keeping them never becomes clutter.

- **Share links appear in the Preview button's dropdown**, each one click-to-copy, above a renamed
  **Manage share links…** — the same shape as the Deploy dropdown.

- **Agents can create, list and revoke share links.** Previously an agent could only hand over the
  member-only preview URL, which expires within a day — fine for "look at what I built", useless for
  "send this to the client". The tool states plainly that a share link is a credential in a URL that
  anyone holding it can read.

### Changed

- **A preview link that does not work now says so.** An expired, revoked or malformed preview or share
  link renders a styled page in your platform's own branding — *"Preview link expired or invalid"* —
  instead of the browser's bare error. It deliberately does not say which of those it was: the same
  page answers every case, so the URL cannot be used to discover whether a project exists.

## [0.60.0] — 2026-10-09

### Changed

- **Corporate Identity and Website Settings are boards now, not a long stack of cards.** Each page is
  a fixed set of named bands (Identity & Brand Assets · Business details · Design tokens, and Delivery ·
  Document · Site behaviour · Modules), and every section is a tile that says something true about
  itself: *Set* with the count that matters, *Default* when untouched is the right answer, *Off* for
  an opt-in, and *Needs attention* only when the published site or the next save will show the gap —
  a missing production URL (publish skips `sitemap.xml`), a security.txt with no contact, a CSS token
  the schema would refuse, a checkout channel with no currency. Small sections are edited on the tile
  (content width, images, themes, site search); real forms open as a drill-in holding the section's
  existing form, whose ✓ saves the section; closing a drill-in keeps its edits pending for the page's
  Save. The Site tile (production URL, JSON data URL, site data) and the nav / button / preloader
  effects are edited right on their tiles, and so are the six core brand colours: each swatch opens
  the colour picker and shows its value inside it, in black or white by actual contrast (custom
  colours still open the full editor). Field descriptions on the tiles sit in a "?" beside the
  label rather than under the field. Every list on a tile has a fixed row budget with a "+N
  more" row and a designed empty state, so a tile holding 2 redirects and one holding 148 are the
  same size and nothing reflows.

  The document skeleton became a map of the page in render order — Critical CSS (with its 256 KB
  meter) and Head HTML in `<head>`, then the nav, the sidebars around the page content, footer,
  bottom and Scripts. The chrome a visitor sees — nav, sidebars, footer — opens straight into the
  full editor (live preview, in code mode); the other parts open in the code editor, and the Scripts
  editor now says plainly that nothing is wrapped for you (put JavaScript in `<script>` tags). The five
  brand images are wells that open the media picker directly. Site search got its own tile; its
  setting used to sit inside the Consent card. Nothing was removed: every control the old cards held
  is reachable, and a unit test sweeps them.

- **Orders are a project tab, shown while payments are active.** The orders inbox moved out of
  Website Settings into its own tab after History. It appears only when the shop is on *and* a
  payment gateway is bound with every required credential for its current mode, and only for
  members the server lets read payments. If orders exist while payments are not active, the Shop
  tile still opens them, so no order is stranded behind a hidden tab.

- **security.txt contacts and links can be your own, and pages can be picked by name.** The contact,
  security policy and acknowledgments are each a searchable list of the site's pages — published as
  the page's absolute URL, so it follows a renamed page — or a custom https URL (a bug-bounty
  programme, say). The phone and email are each *Disabled*, the Corporate Identity value, or a value
  of security.txt's own. A chosen page that can't be resolved fails the publish with a named reason,
  as the contact page always has; the editor warns up front when the production URL is missing.
  New optional fields on `website.security`: `contactUrl`, `phone`, `email`, `policyPageId`,
  `acknowledgmentsPageId` — existing records load and publish exactly as before.

- **History rows animate in.** New rows fade and rise in, staggered; rows already on screen stay put
  when the live feed refreshes.

- **Switching tabs starts the new tab at the top.** Corporate Identity, Website Settings, Pages and
  the rest used to open wherever the previous tab had been scrolled to; the page now jumps to the
  top at once, with no scroll animation.

- **A form's submissions open in a modal.** *Show submissions* on the Forms tab opens that form's
  inbox over the list instead of expanding it under the row, so reading leads no longer pushes the
  other forms down the page.

### Fixed

- **Escape in a colour picker no longer closes the dialog around it.** Escape closes the innermost
  layer only, as it already did for stacked dialogs.

- **Custom domains are findable.** The feature shipped in 0.59.0 but its panel only appeared inside a
  saved Local Hosting target's edit form, so nothing on any screen hinted that a site could be served
  at the client's own hostname. The Local Hosting row now names a verified host (or says a claim is
  waiting on DNS, since it serves nothing yet), and the create form says what it is waiting for instead
  of hiding the section until after the first save.

## [0.59.0] — 2026-10-09

### Added

- **A locally-hosted site can be served at the client's own domain.** Until now a site hosted on the
  platform could only live at `<slug>.<SW_SITES_DOMAIN>`; anything else meant deploying it out over
  FTP/SFTP/git to the client's own server. In a project's **Deploy targets → Local Hosting** panel you
  can now add the client's hostname, publish the TXT record it shows you, and verify — the platform
  starts serving the site there.

  A claim serves nothing until DNS proves you control the hostname, and the panel distinguishes a
  record that has not propagated yet (the normal state for the first few minutes) from one that is
  actually wrong, so you are not sent re-editing DNS that is already correct. A project can hold
  several hostnames — apex plus `www` is the usual pair — one of which is the primary: it is the
  address "View live" gives you, and the others redirect to it so the site has one canonical address.

  An unverified claim does not block another project from claiming the same hostname, because holding
  one proves nothing; a verified claim does. Agency staff can mark a hostname verified without the DNS
  check, for a domain you control out of band.

  **Your reverse proxy must hold a TLS certificate for each custom domain** — the platform routes the
  hostname but cannot issue certificates. See [deployment.md](docs/deployment.md).

- **One instance can now answer on several hostnames.** `SW_PUBLIC_URL` stays the canonical address —
  it is what published contact forms post back to, and what `security.txt` names — and **System
  Settings → Additional hostnames** adds the others at runtime, no restart and no new environment
  variable. An approved hostname becomes its own passkey relying party, returns an OIDC sign-in to the
  hostname it started on (previously you were force-landed on the canonical host and, because the
  session cookie is host-only, ended up signed in somewhere you were not looking), and serves as the
  OAuth issuer for agents that connected through it. A hostname that is not on the list falls back to
  the canonical address, so a spoofed `Host` header cannot steer any of them. `security.txt` now
  carries one `Canonical` line per configured hostname.

  Two shapes are refused when you save, because each fails silently and locks you out of the very form
  you saved it from: a hostname on a different scheme than the public URL (secure cookies are one
  instance-wide posture, so it would be sent cookies it cannot carry — a login that never sticks), and
  a hostname inside `SW_SITES_DOMAIN`, where every request is served as a hosted client site and the
  app would be unreachable.

  Each hostname is a separate sign-in — the session cookie is host-only by design — and a passkey works
  only on the hostname it was created on, which the Security tab now tells you.

- **Each passkey now names the hostname it belongs to.** A passkey is bound to its WebAuthn relying
  party, so one created on `cms.example.com` is simply not offered by the browser on
  `admin.example.com` — the user saw "no passkey available" with nothing anywhere explaining why. The
  Security tab now labels each credential with its hostname and visibly stands down the ones that
  cannot sign you in here. Credentials registered before this release report an unknown hostname
  rather than being relabelled with a guess: their relying party is not recoverable, and naming the
  wrong one would be worse than naming none.

### Fixed

- **An app host inside `SW_SITES_DOMAIN` now warns at boot instead of silently disappearing.** A
  request whose `Host` matches `<label>.<SW_SITES_DOMAIN>` is routed as a hosted client site before it
  reaches the app, so configuring `SW_PUBLIC_URL=https://cms.example.com` alongside
  `SW_SITES_DOMAIN=example.com` made the editor and API unreachable with nothing explaining why. The
  server now says so on startup, naming both values and the fix.

- **A pre-existing migration drift that would have broken the next schema change.**
  `0030_shop_payments.sql` creates `shop_transactions` with a `preview` column, but the migration
  snapshot never recorded it — so `drizzle-kit generate` re-emitted `ALTER TABLE … ADD preview` into
  the next migration anyone wrote, which fails with "duplicate column name" on every already-migrated
  database. Existing instances were never affected; the hazard was entirely in the next migration.

### Security

- **handlebars upgraded to 4.7.10** — three advisories (two critical, one moderate) describing
  JavaScript injection through template compilation: unsafe inline embedding of precompiled templates
  (GHSA-xw65-4hp5-5hc7), AST type confusion in `compile` (GHSA-8r5x-fm3f-whwj, a bypass of
  CVE-2026-33937), and an own-property check bypass (GHSA-p8wg-vrv2-v86f). handlebars **is** the
  template engine here and the platform compiles author-supplied templates, so these are reachable
  rather than theoretical — upgraded rather than accepted in the audit gate.

## [0.58.0] — 2026-10-06

### Added

- **Processed payments for the shop — the server, not the cart, decides what you are charged.** The
  mini-shop could only ever hand a cart to a deep link or an order form, because its prices live in
  the markup and are client-tamperable by design: fine for an order inquiry, unusable as a charge
  amount. A new `checkout` shop channel takes a real payment instead. The browser posts only
  `{sku, qty}` — there is nowhere in the request to put a price — and the server re-prices from a
  **catalog snapshot** harvested at publish time from the rendered HTML, so a tampered cart can at
  worst order a different quantity of a real product at the real price. One consequence is worth
  stating plainly: a price change becomes chargeable only after a republish.

  Two things stop a publish rather than being resolved quietly: a price that cannot be represented
  exactly in the currency's minor units (rounding it would charge an amount appearing nowhere in the
  project), and one SKU carrying two different prices (which would make the authoritative price
  depend on the order pages happened to render in). Both only *fail* a publish once a checkout
  channel exists — for a mini-shop they are warnings, because those prices were never authoritative.

- **Payment gateways live in the database, not in this repo.** An instance admin authors a gateway as
  a declarative record — request templates, which response field holds the session id, which webhook
  scheme to use — and an MCP agent holding the new opt-in `payments:provider:write` capability can
  write one too. Stripe, PayPal and Mollie ship as built-in, read-only records that can be **forked**
  and edited, the same model the global snippet library already uses.

  The host keeps everything that can be lied about. A record never holds a credential (it writes
  `${CRED:key}` placeholders the host substitutes), never verifies a signature (it *names* a scheme
  the host implements — a record allowed to verify would simply return true), and never decides where
  a buyer is sent: the admin-approved origin allowlist is a separate field, and the provider's own
  returned checkout URL is re-checked against it, so the author of a gateway is not the approver of
  its destinations.

- **Each project supplies its own keys.** A gateway is defined once instance-wide; every project
  stores its own credentials, encrypted, **keyed by mode** — because a project holds a test key and a
  live key at the same time, and a draft preview is forced to test mode. A gateway cannot take live
  money until a test-mode checkout has actually succeeded against it, and editing a gateway clears
  that proof, since a template change can break a request shape in a way only a real round trip
  reveals.

- **Stock that survives a republish.** `stock=` on an add-to-cart button is the quantity *you*
  declare; the platform owns the count sold. A publish rewrites availability only when you actually
  change that number, so an unrelated republish can never silently restock everything that had sold
  out. Units are held while a buyer is away on the provider's page, so two people cannot both be sold
  the last one, and a hold is given back if the provider never opens a session.

- **A verified webhook is the only thing that resolves a payment.** The buyer's return from the
  provider is a navigation they can forge, so the thank-you page reads its status from the platform
  instead. A replayed webhook changes nothing, a webhook whose amount disagrees with the order is
  refused and flagged rather than believed, and a payment whose webhook never arrives at all is
  recovered by a reconciliation pass that asks the provider directly — the safeguard that makes
  "the webhook is the truth" survivable when a firewall or an outage eats one.

- **Refunds, full or partial.** The gateway records carried refund templates and the status machine
  had `paid → refunded | partially_refunded`, but nothing drove them. An operator can now refund an
  order from the inbox, or `POST /projects/<id>/transactions/<txn>/refund` — session-only, like the
  credential routes, because `content:write` is handed to agents routinely and money leaving a
  merchant's account is not an agent capability at any role. The amount defaults to everything still
  outstanding, and the order settles from the *balance*, so two partials that happen to close it out
  settle as fully refunded without anyone having to notice.

  The claim is taken **before** the provider is called, as a conditional `UPDATE` whose `WHERE`
  carries `refunded_minor + amount <= total_minor`: refund-then-record has a window where a crash
  leaves the customer paid and the platform believing otherwise, so the shop pays twice, while
  claim-then-refund fails the other way and merely refuses a further refund. A failure is rolled back
  only when the provider *definitely* refused (nothing sent, or a 4xx); a timeout or a 5xx may mean
  it happened, so the claim stands and the operator is told to go and look.

  Restocking is an explicit, unticked checkbox: a refund says money went back, not that a sellable
  item did. A `refunded` webhook — a refund issued in the provider's own dashboard — now honours the
  amount it reports, instead of marking an order fully refunded because €5 of €50 came back.

- The orders inbox had its own currency table that knew five zero-decimal currencies and nothing
  about the three-decimal ones, so a KWD order rendered ten times its value. It now uses the shared
  ISO exponent — the same mistake the thank-you page had, which is the argument for one table.

- The cart drawer's disclaimer now matches what its button does. "Prices are indicative — the seller
  confirms availability and final price" is true of a WhatsApp or email cart and false above a Pay
  button that charges a card, so a cart carrying a `checkout` channel uses `cart.checkout_note`
  instead ("You'll see the final total, including any shipping and tax, before you pay").

- Payments are **off by default** on every instance (`paymentsEnabled`), and the endpoints are not
  registered at all without an encryption key.

### Security

- **A gateway dry run can no longer spend another project's credentials.** The verify endpoint took
  the project id from the request *body* and built a `role: 'owner'` context from it, so any caller
  authorised to author gateways could name any tenant's project and have the server decrypt that
  tenant's stored secret and spend it on a real request to their connected provider account — and
  tell them apart by the differentiated refusals. It is now `POST /projects/:projectId/payment/verify`,
  with the project resolved through the ordinary session membership check. Unreleased in 0.57.0, so
  the old path never shipped.

- **Five dependency advisories cleared** — 2 critical, 2 high, 1 moderate, all fixed rather than
  accepted. `proxy-addr` (IP spoofing via IPv4-mapped IPv6, reachable because the platform makes
  trust decisions from client IPs), `shell-quote` (`quote()` command injection — the previous pin had
  been outgrown and our own tree had floated into the new affected range), `@fastify/busboy` (CRLF
  injection via a multipart filename, and every upload goes through it), `sharp` (a librsvg CVE), and
  `source-map-js` (toolchain only, pinned anyway).

- **`payments:provider:write` now requires the key's owner to be an instance admin.** The capability
  alone passed the gate, while an API key is bound to one project and may be minted by that project's
  owner at any role — and the OAuth consent screen pre-checks every capability for a client that
  requests no scope, with this one unflagged. An invited client could acquire platform-wide control
  of every tenant's gateway configuration by approving an ordinary MCP connection. The capability is
  also now excluded from the pre-checked default and marked elevated on the consent page.


## [0.57.0] — 2026-10-02

### Added

- **A social profile's icon can be picked from the library instead of typed.** Corporate Identity →
  Social profiles stored the icon as a bare name (`brand:whatsapp`) in a plain text box: you had to
  know the spelling, and a typo rendered nothing at all while looking like a broken row. Each row now
  carries a swatch that opens the full icon picker (Phosphor at every weight, brand logos, country
  flags) and shows the current icon right next to the field. The field itself stays editable — the
  value is auto-detected from the URL you enter and is often pasted, so replacing it with a
  picker-only control would have taken something away. Nothing picked shows a dashed placeholder,
  because "nothing yet" has to look different from "a name that draws nothing".

- **Every History row now has a "Details" button showing what actually changed.** A row said a page
  was saved; it could not say that the only thing that moved was the meta description — and finding
  that out meant reading two snapshots side by side, which for a page `source` is hopeless. Details
  fetches the revision and the one before it **for that entity** (not the row above, which in a
  filtered, paginated feed is usually something else entirely) and shows the field-level difference:
  scalars as before → after, multi-line text as a line diff with the unchanged stretches elided. A
  first revision says so rather than showing an empty diff, and a save that stored no change says
  that too.

- **Database integrity: a "Fix all issues" button.** Repairing a long report meant clicking through it
  one issue at a time. The button applies every repair that needs no judgement call, then re-scans
  once.
  - **It picks ONE action per issue**, because an issue's actions are *alternatives*, not a list:
    orphaned entries offer "Recreate the dataset", "Move to an existing dataset" and "Delete the
    entries", and running all three would recreate, move and then delete the same rows.
  - **It never deletes and never guesses.** "Move to an existing dataset" needs a target only the
    operator can choose; "Delete the entries" would permanently remove content that "Recreate the
    dataset" could have brought back; "Delete the stranded history" only reclaims space sooner than
    the retention limit would. All three are skipped, **counted, and named in the confirmation**, so
    the button never quietly does less than it says. The button is not offered at all when nothing
    qualifies.
  - One repair failing does not abort the rest — a later one is often the one that would have
    worked — and the result line says how many were applied, how many failed and why, and how many
    were left for the operator.

### Changed

- **The CodeMirror pin and the editor's manifest now agree, and say so.** `pnpm-workspace.yaml` pinned
  `@codemirror/state` to 6.7.1 and `view` to 6.43.7 — the pin that keeps exactly one copy of each in
  the tree — while `apps/editor/package.json` declared `^6.7.4` / `^6.43.11`. An override wins over a
  manifest range, so the manifest had been describing versions that were never installed, and every
  Dependabot bump of those lines installed nothing. The family is bumped as a set to 6.7.6 / 6.43.13 /
  6.12.4, the manifest now states those **exact** versions so the two can be compared at a glance, and
  the override carries the rule plus the one-line lockfile check that decides it.
  - The pin is **not** a historical leftover: measured by removing it, the tree immediately carried
    two copies each of `state` and `view`, which is the mismatched-nominal-types failure it exists to
    prevent.

- **otplib 12 → 13** (the MFA/TOTP library). v13 drops the `authenticator` singleton for a functional
  API, so `generateSecret` / `generateURI` / `verifySync` replace it.
  - ★ **The window changed units.** v12's `{ window: 1 }` meant ±1 **time step** (±30s); v13's
    `epochTolerance` is in **seconds**. Carrying the literal `1` across would have narrowed the skew
    tolerance to ±1s — a working login for anyone whose clock is exact, and an intermittent mystery
    for everyone else. It is now derived from the period so the two cannot drift apart.
  - **Existing enrolments are unaffected, and that is proven rather than assumed:** a new test pins
    the algorithm to RFC 6238's published vectors, so it checks the codes against the standard rather
    than against the library that produced them. A further test asserts a code one step either side
    is accepted and two steps out is refused — the assertion that fails if the units are wrong.
  - Drops three **deprecated** transitive packages (`@otplib/plugin-crypto`,
    `@otplib/plugin-thirty-two`, `@otplib/preset-default`) in favour of the maintained
    `plugin-crypto-noble` / `plugin-base32-scure`.

- **The SVG studio's snippet shelf is now "Animation Examples" — five finished animations you open
  instead of four directive snippets you copy.** A snippet could only ever show one attribute on one
  shape, which is the part of the model the docs already cover; what it could not show is the thing
  people are actually trying to build — a mark or a scene where a dozen elements arrive on one
  choreographed timeline. Each example now ships as a complete SVG (Orbit mark, Crest badge, Network
  scene, Dashboard scene, Sunrise scene), and the affordance is **View**, which imports it into the
  Studio where every element, effect and delay is inspectable, re-timeable and exportable. The markup
  is still one click away in the Studio's own code view. Between 6 and 11 animated elements each,
  covering draw / draw-then-fill / reverse draw / scale-c / zoom-in / expand / reveal / fade and
  along-path, all cascading from one scene stagger, with click-to-replay and auto-loop.

### Removed

- **`POST /projects/:projectId/imagemaps/from-template`** — the route that copied a bundled example
  into a project (images into the media library, config rewritten to point at them, map stored).
  Nothing has called it since 0.14.0, when opening an example became a read-only render; it was the
  one remaining path that would write an example into a project. The editor's
  `api.createImageMapFromTemplate` goes with it. Templates are still served for rendering by
  `GET /authoring/imagemaps` and `GET /authoring/imagemaps/templates/<id>`.
  - This is a **route removal**, i.e. a breaking change under `contract/README.md`; the pre-1.0 rule
    applies and `contract/http-routes.json` is regenerated accordingly (exactly one line).

### Fixed

- **The History filters no longer crowd their own chevron.** A native `<select>` paints its arrow
  inside its box, so the symmetric padding left the longest values ("All content", "Translation")
  touching it. Right padding is now 32px, measured in the browser.

- **System Settings → Global SMTP: the real-mail test is offered only once SMTP is saved.** Both test
  actions run against the STORED settings, so before a save the "Send test message" button could only
  fail — and it failed in a way that reads as "my server details are wrong" rather than "I have not
  saved yet". It and its recipient box now appear once a save has stored SMTP (immediately, without a
  reload), and on load when SMTP was already configured. "Test connection" stays throughout: it sends
  nothing, and "not configured" is a useful answer. The paragraph explaining all of this is gone — the
  control not being there says it better than a sentence under it did.

- **The per-project SMTP panel gets the same treatment**, for the same reason, and withdraws the send
  again when a stored config is deleted.

- **An MCP client could no longer log in after 30 days, and nothing could tell it why.** Connecting
  Claude Code (or a claude.ai / ChatGPT connector) to an instance registers the app once via dynamic
  client registration; the browser login then failed for good with *"Unknown client or redirect
  URI."* The registration had been deleted underneath it.
  - The reaper measured the wrong thing. It dropped any registration older than 30 days with no
    refresh token, authorization code or device code pointing at it — but an agent's refresh chain is
    capped at an **absolute 8h**, and the expired-row sweep then deletes it, so a registration in
    **daily use** is unreferenced for nearly all of its life. The sweep ran hourly and the two steps
    are chained, so past day 30 the first pass that landed between sessions deleted it. Measured on a
    live instance: one registration, 28.1 days old, zero references, in active use, two days from
    deletion.
  - **The client can never find out.** `/oauth/authorize` must not redirect to an unvalidated
    redirect URI (RFC 6749 §4.1.2.1), so there is no `error=invalid_client` to hand back — the host
    just watches its loopback listener time out, keeps the same dead `client_id`, and fails again
    next time. Deleting a registration also revokes nothing: the token endpoint never reads that
    table, so this bought no security.
  - Registrations now record **when they were last used** (`last_used_at`, touched at the
    authorization and token endpoints), and the disk guard is the existing 10,000-row cap with
    **on-demand eviction** — at the cap, `register()` drops the least-recently-used *unreferenced*
    rows, which is exactly the never-used spam, instead of a fuse deleting live clients on a
    schedule. The retention sweep remains as hygiene, now measuring **disuse** over a year.
  - The dead-end page is now a **recovery page**: it says the app could not be identified and names
    the gesture per host — Claude Code's `/mcp` → *Clear authentication*, removing and re-adding a
    claude.ai/ChatGPT connector, or `sitewright login` for the CLI. It deliberately does not say
    which of the two causes it was, so it cannot be used to probe which client ids exist.

- **A native app's loopback callback port no longer has to match the one it registered**
  (RFC 8252 §7.3). A dynamically-registered client's redirect URIs were matched by exact string, but
  a native app binds an **ephemeral** loopback port chosen when the login starts — not knowable at
  registration time — so the registration was valid for exactly one port number and the next login
  on a different one was refused. It reached the same unrecognised-app page as a deleted
  registration, by a different route and with the same inability to tell the client why. The port is
  now the only component that floats: scheme, host, path and query are still pinned, `https`
  registrations get no relaxation at all, and the relaxed branch requires the requested URI to pass
  the same validation registration applies (loopback-only, no fragment, no userinfo).

- **Every tile in the Icons & flags library is now the same size.** Each tile shrink-wrapped its own
  label, so the gallery read as ragged rows rather than a grid — measured in a real browser,
  the icons / brand / flags tabs showed **13 / 30 / 23 distinct tile widths** (51.3px–81.6px); now
  one, 81.6×72, identical across all three tabs. Three separate causes: the grid item is the tooltip
  span (`inline-flex`, so the button never filled its `1fr` cell), the tile had no height while the
  skeleton it replaces was `h-[4.5rem]` (so arriving data shifted the layout too), and a rectangular
  4:3 flag carried its own `h-6` class — 32px wide inside the 24px box meant to hold it. Flags keep
  their proportions; the glyph box is now 24×24 for every shape.

- **Clicking "New map" in the Image Map Studio no longer creates a map.** It wrote the empty map to
  the project the instant you clicked — so merely opening the studio and looking around left an
  untitled, image-less map behind *and* a **"Saved imagemap"** row in the project's History, which
  from the activity feed is indistinguishable from work you actually did. The map is now a draft held
  in the editor until you save it: leaving without saving writes nothing and leaves no phantom entry,
  and the toolbar offers an enabled **Save** rather than a greyed-out "Saved" on a map that has never
  been written. (Opening an *example* already wrote nothing — that was fixed in 0.14.0 — and is now
  pinned by a test that also asserts no content write, not just no template materialisation.)

- **The Examples section no longer promises a write it doesn't make.** Its blurb still read "Opening
  one copies its images into this project's media library", directly contradicting the badge beside
  it ("Example — nothing is added to your project") and describing behaviour removed in 0.14.0. If
  you believed opening an example wrote to your project, this sentence is why.

- **An image map in the History feed is now labelled.** The row read `Saved · imagemap ·
  map-ixlvc4fa`: the kind had no entry in the editor's label map so it rendered raw, and the revision
  label looks at `$.title`/`$.name`/`$.id` — but an image map carries its name at `$.general.name`,
  so it fell through to the id. It now reads `Saved · Image map · Ground floor`, and `imagemap` is
  selectable in the History tab's kind filter (the API already accepted it).

### Security

- **18 dependency advisories cleared** — the audit gate (floor: moderate, fail-closed) was red on
  `main`. Four override ranges had been outgrown the usual way: the pin was the fix when it was
  written, then further advisories landed naming the pinned version itself as affected.
  - **`nodemailer` 9 → 10** (manifest floor `^10.0.12`). The one that matters for a platform sending
    as many different clients is **GHSA-6vj9-mwq6-2f5v**: a process-global DNS cache reused the TLS
    `servername` *across transports*, i.e. cross-tenant SMTP credential disclosure. Also two
    `addressparser` DoS bugs and a malformed envelope recipient. No 9-line backport exists, so the
    floor is a major. `@types/nodemailer` is gone — v10 ships its own types.
  - **`fastify` 5.12.3 → 5.12.5** (GHSA-4mh8-r7rc-xpvc, unhandled exception on HTTP/2 trailers), with
    the manifest floor raised from `^5` so a clean resolve cannot land back on a vulnerable version.
  - **`fast-uri`** now pinned on both major lines the tree carries (`^3.1.8` for ajv → fastify,
    `^4.1.5` for `@fastify/*`) — host confusion via an unclosed bracket, authority injection via an
    unvalidated port, host-case normalization, mailto header injection.
  - **`ip-address` → `^10.7.1`**: `isLinkLocal()` matched `fe80::/64` instead of `fe80::/10`, no
    classifier recognized the NAT64 `64:ff9b:1::/48` range, and `isInSubnet()` compared addresses
    across families — all three are SSRF / trust-boundary bypasses, and this package backs the SSRF
    guard, so they are reachable rather than theoretical.
  - **`brace-expansion` → `^5.0.12`**: two stack-exhaustion DoS bugs and a quadratic expansion.

## [0.56.0] — 2026-09-23

### Added

- **`{{ website.json_data }}` now renders in the preview, before any publish.** The single-page
  preview never fetched `website.jsonDataUrl` at all, so a page built against a remote feed showed a
  hole where its content would be and the author was designing blind until they shipped. It could not
  simply start fetching: that route renders on every keystroke, so a bare fetch would be a round trip
  per character — and against an unreachable host, the full 8s timeout per character.
  - A short-lived per-project snapshot now backs every preview surface. It is **warmed when the URL is
    saved**, serves stale data while revalidating behind it, and **caches failures too** — which is the
    half that protects the editor, since a dead source now costs one attempt per half-minute rather
    than one timeout per render. Measured: 25 consecutive preview renders after one save make **zero**
    further requests.
  - The whole-site draft preview read the source on **every rebuild** — and any content change rebuilds
    the whole site, so a tenant's JSON host was being polled at the author's typing speed. It now
    shares the same snapshot.
  - **Publish is unchanged**: it still fetches fresh and still fails with a 409 on a bad source. A
    published site must never ship a stale snapshot.
  - New `GET /projects/:id/json-data` reports what the previews are actually using — reachable or not,
    and **how many bytes**. A source that 404s and a source that returns `{}` both render as nothing,
    and until now the first signal either way was a failed publish. The Settings → Website field says
    so inline.

### Fixed

- **The E2E suites no longer break the day a release is cut.** A test slot is built from the working
  tree, so the moment a version is tagged the instance reports an older version than the published one
  and the editor renders its "a new release is available" banner — a strip of chrome above the whole
  app that shifts every coordinate below it. It silently broke a drag-reorder spec in a tree that had
  nothing to do with it. Slots now run with `SW_DISABLE_UPDATE_CHECK=true`, which also stops every
  editor load in a test from calling `api.github.com`.
- **Two E2E specs were asserting things they did not mean**, and both failed intermittently on `main`:
  - The file-manager search spec matched `getByText('photo-0000.png')`, which resolves to the tile
    label **and** the daisyUI tooltip carrying the same text — a strict-mode violation that depended on
    where the previous action happened to leave the pointer. Scoped to the virtual row.
  - The long-list reorder drove native HTML5 drag-and-drop as `hover → down → hover → up`. That jumps
    the pointer in one move, and native DnD only fires `dragstart` once the pointer travels with the
    button held — so under full-suite load it dragged **nothing**, and the spec then waited 20s for an
    order change that was never coming. It now moves in steps and waits on two new stable attributes,
    `data-dragging` and `data-drop-indicator`, so a real regression reports which half broke instead of
    timing out.

## [0.55.0] — 2026-09-21

### Added

- **The page audit now reports oversized images** — the one image defect Lighthouse structurally
  cannot see. Its image audits read `<img>`/`<picture>` element boxes, so a CSS `background-image`
  is invisible to them however oversized it is. Measured on a real page whose six backgrounds were
  delivered at 2400px to paint 550px cards: Lighthouse scored image delivery a **perfect 1 with an
  empty item list** and performance 90, while the page dropped nine frames on the first scroll.
  - Flags only the largest rung reached through a path that cannot adapt — a CSS background, or an
    `<img>` with no `srcset`. That rung is what a url with no `?size=` resolves to, so it reports the
    **default nobody chose**; a smaller rung or a real `srcset` is left alone, so a page that did the
    work is never nagged.
  - It never claims a waste ratio: without a browser it cannot know the painted box, and the server
    clamps a rung to the source width (an 800px logo asked for at `xl` is delivered at 800px). It
    reports "up to", and orders findings by the **real transfer bytes** read from the build.
  - Shown in the editor's Page audit panel, in the `pagespeed_audit` MCP output, and on the route.

### Changed

- **A `draft` page is no longer part of the live preview.** `/preview-site/` browses a project as a
  real, navigable site with no publish required — and it used to render draft pages too, from a single
  unfiltered page list that did two different jobs at once: the route set *and* "which pages exist". A
  draft therefore got a route (the intent) but also leaked into every surface built from that list, so
  the preview quietly disagreed with the site it is a preview **of**.
  - Eight surfaces were affected: the auto-nav (header/footer/mobile/custom, per locale), `page.children`,
    `page.parent`, `{{pages.*}}`, hreflang alternates, dataset `page` references, `sitemap.xml` — whose
    entries are absolute URLs at the **production** host — and the site-search index. Several of these
    carried comments asserting the drafts were already filtered; they were not.
  - The draft build now renders exactly the pages a publish would. A share link handed to a client
    cannot show a menu entry, a search result or a sitemap line for a page that will not be there.
  - **To look at a draft, use the per-page render** — the editor's *Preview* / *Live preview*, or the
    `preview_page` MCP tool. Both take any page by id whatever its status, and neither changed.
  - Browsing to a draft's old preview URL now answers with a short notice naming the page and saying
    where to see it, instead of the blank 404 a missing file gets — a blank there is indistinguishable
    from a broken build. A path no page owns still answers with the blank 404.
  - `previewUrl` is now absent on a draft page in `get_page` / `list_pages` and in the content API, and
    `preview-locate` returns `null` for one, for the same reason a `kind:"link"` placeholder does: the
    URL would be a confidently-wrong address. Draft dataset **entries** are unchanged — they still show
    in the preview, since an entry has no route of its own to advertise.

### Fixed

- **Agents are now told to audit a page before calling it done.** `pagespeed_audit` has been callable
  and documented since it shipped, and nothing in the instructions ever asked an agent to run it — so
  a page went out with every background at the largest rung having passed a preview screenshot, a
  human review and Lighthouse's own image audit. The core's typical flow now names it as a finishing
  step: a screenshot cannot show weight.

### Fixed

- **Agent-authored pages no longer ship every image at 2400px.** A media url with no `?size=` serves
  the largest rung, and the agent instructions never said so: the images guide led with a
  hand-written `<img src>` as "simplest", never mentioned the `{{sw-image}}` helper at all, and gave
  `data-bg` with no sizing. An agent following it faithfully produced a page with nine raw `<img>`
  tags and ten unsized backgrounds — six of them 2400px wide painted into 550px cards.
  - The symptom is not a slow load. It is the page **stuttering as each section scrolls in**, because
    the first-time image decode lands in the same frame as the scroll-reveal animation — so it reads
    as "the animation is janky" — and it disappears on a second pass once the decode cache is warm.
    Measured on the real page: 257 ms of decode and nine dropped frames (worst 116 ms); the same page
    with those backgrounds at `md` decoded in 33 ms and dropped **none** (worst 31 ms).
  - The guide now leads with `{{sw-image}}` for project assets (it emits the responsive `srcset`,
    `width`/`height`, `decoding="async"` and the blur-up placeholder that a hand-written tag does not),
    states the rung table and the implicit `xl` default, and tells agents to append `?size=` to
    background urls themselves — `{{sw-image}}` cannot help there. The split-hero skeleton in the
    design guide and the lightbox example in the components guide were emitting unsized markup for
    agents to copy; both now demonstrate the sized form.
  - Drift guards: the rung widths quoted in the guide are pinned against `@sitewright/image-pipeline`,
    so changing a rung or the default can no longer leave the guide confidently stating a stale number.

## [0.54.0] — 2026-09-16

### Added

- **A page's Menu label can carry an icon.** `nav.title` now accepts inline HTML plus
  `{{sw-icon "name"}}` / `{{sw-flag "de"}}` — the same rich labels a menu-item placeholder's name has
  always supported — so a menu entry can be an icon and a word without replacing the page with a
  placeholder that links to it. Render it with `{{sw-label}}`.
  - **The opt-in is the content, not a setting**: a label counts as rich only when it actually
    contains `<` or `{{`. A plain label takes the same escaped path it always did, byte for byte.
  - **The page's own `title` is never treated as markup.** It is the `<title>` / og / sitemap text,
    where markup would be a bug rather than an intent — which is exactly why the Menu label is a
    separate field. A rich label also arrives as plain TEXT in
    `{{#each page.children}}{{navTitle}}`, so a listing can never print raw markup.
  - The label's own Tailwind utilities now compile into the published stylesheet. They live in the
    content database, so no source scan saw them — the label would have been styled in the editor
    preview (which scans rendered HTML) and unstyled once published.

### Fixed

- **A menu click is no longer a redirect.** Pages are now linked in their canonical directory form
  (`/about/`), so `{{page.path}}`, nav items, `page.children`, language switchers, breadcrumbs, the
  canonical tag and hand-written `href="/contact"` links all address the page directly. A page builds
  to `<slug>/index.html`, so every host — ours, Apache, nginx — answered the slash-less form with a
  301; measured against a host behaving like nginx, a menu click went from one redirect to none.
  - The site had been **disagreeing with itself**: canonical, `og:url`, `hreflang`, `sitemap.xml` and
    the search index already used the directory form; only the links did not.
  - **The editor preview is the biggest win.** Its per-page preview URL was slash-less, and the
    preview handler answers that redirect only *after* rebuilding the draft site — so the iframe's
    first request paid a whole site rebuild and threw it away in an empty 301.
  - Nothing that *compares* a route changed: `{{sw-active}}` already ignored trailing slashes, and
    output filenames, routes and duplicate-route detection all normalize. A doubled slash is
    collapsed, so a template that worked around this with `{{page.path}}/` cannot emit `about//`, and
    a fragment or query keeps its place (`/about#team` → `/about/#team`).
  - Files are untouched: the page-versus-file test is the last path segment carrying no `.`, which is
    exact — a page slug can never contain one — and is the same test the server applies before
    redirecting.

## [0.53.0] — 2026-09-15

### Fixed

- **A tooltip inside a panel is no longer cut off at the panel's edge.** Every editor panel is a
  scroll container and a DaisyUI `data-tip` bubble is a `:before` pseudo-element, so it was clipped
  by the ancestor's `overflow` — the hint was cut off exactly where it was most needed. The bubble
  now renders in a `document.body` portal, which is the only thing that escapes both clipping and
  the containing block.
  - **A `position:fixed` pseudo-element would NOT have been enough**, which is worth stating because
    it looks like it should be: `backdrop-filter` establishes a containing block for fixed
    descendants, and every editor surface is a glass panel. Measured in a browser — a fixed child of
    a plain `overflow:auto` panel lands at the viewport origin; the same child inside a
    `backdrop-filter` panel lands at the PANEL's origin.
  - `HoverTip` already did this and was used at ONE call site; `Tooltip` now uses that mechanism for
    all 132, and `HoverTip` is a thin alias so the two cannot drift. `data-tip` stays on the host as
    the query hook the test helpers use, and the CSS bubble is suppressed by a marker attribute
    rather than removed — the Image Map vertex handles set `data-tip` directly and cannot take a
    wrapper at all, being absolutely positioned against a parent `.tooltip` would hijack.
  - A tooltip also no longer opens while a mouse button is held: the pages list wraps its drag handle
    in one, and a hint appearing under the cursor mid-drag is wrong on its own terms.

### Changed

- **The compiled stylesheet moved out of the site root** into `_assets/_sw/styles.css`, beside the
  component runtimes. Those runtimes left the root in 0.32.0 because a deploy to `/` dropped loose
  generated files straight into the customer's web root — `styles.css` is the same kind of file and
  was simply left behind by that move. It was the last generated asset at the root; what remains
  there is only what belongs there (`index.html`, `robots.txt`, `sitemap.xml`, `site.webmanifest`).
  - The serving rule that lets platform files live under `_assets/` is widened from `.js` to `.css`,
    and stays ANCHORED to the reserved `_sw/` prefix. That anchor is the whole safety argument: a
    cloned site's own stylesheet is a real thing in this tree — imported `stylesheet`/`script` assets
    are flattened to `_assets/<alias>-<name>` — so matching `.css` anywhere under `_assets/` would
    start serving foreign CSS through a route meant for platform output.
  - Nothing to do on an existing site: the stale root-level `styles.css` is pruned by the same
    manifest diff (SFTP/FTP) or `--delete` (rsync) that removes any other file a build no longer
    contains.
- **The deploy menu's "+ Add a target…" is now "Manage Deploy Targets"** — it opens the full target
  manager, not an add-only form.
- **Glass surfaces are less transparent and more diffuse**: `backdrop-blur-xl` → `backdrop-blur-3xl`,
  `bg-white/60` → `bg-white/80`, `dark:bg-slate-900/60` → `dark:bg-slate-900/80` across the editor UI
  (54 occurrences in 30 files). The seeded example project's own markup is deliberately untouched —
  it is a demo site's content, not editor chrome.

## [0.52.1] — 2026-09-15

### Fixed

- **"Download .zip" now always works** — no deploy target, no Local Hosting, and no publish required.
  The route already built a fresh archive when no build was retained (a zip is the manual deployment
  path, so it deliberately does not depend on a target), but it still answered **409 until the project
  had published at least once**, and the menu item was greyed out with "publish the site first". That
  left the one author who has no other way to get their site out — never published, no target — with a
  disabled control and no route forward. The archive now renders the current content when there is no
  published build, exactly as a remote deploy does.
  - A project that HAS published still gets its published build, which is already on disk and free;
    the dirty indicator beside the menu is what says unpublished changes exist.
  - The size (413) and disk-space (507) guards are unchanged, as is member-readability — the archive
    is the same output already served unauthenticated at `/sites/<slug>/`.

- **The boot sweep now reaps export artifacts, not just deploy payloads.** Every path already removes
  its own temp tree in a `finally`, and that is measured rather than assumed — a test counts
  `sw-deploy-*` / `sw-site-archive-*` directories across a download and fails naming any that leak.
  What a `finally` cannot survive is a SIGKILL or an OOM kill mid-request, which is why
  `sweepOrphanedDeployDirs` exists at boot — but it only matched `sw-deploy-`. Now that the zip
  renders on demand for any never-published project, an orphaned `sw-site-archive-`/`sw-export-` tree
  stops being a curiosity, so both are swept, under the same conservative rules: our own prefixes
  only, directly inside the OS temp dir, and only when older than 6h so an in-flight download is
  never deleted out from under the client.

- **`apps/api`'s test timeout is raised to 20s**, matching what `apps/editor` already does for the
  same reason. Under the full parallel `turbo run test` load the packages' workers oversubscribe the
  CPU, and `runtime-parity` — which builds a publish AND a preview — was starved past vitest's 5s
  default: it failed a forced full run and passed alone seconds later. That is a scheduling artefact
  reported as a broken build. Pre-existing; found while verifying the change above.

## [0.52.0] — 2026-09-14

### Added

- **Pixabay joins the stock-image picker**, alongside Openverse, Unsplash and Pexels. Add an instance
  API key under *System settings → Stock image providers* and it appears in the picker's provider list
  and in the `all` fan-out; `search_stock_images` / `import_stock_image` reach it with no MCP change.
  Imports are downloaded, optimized and self-hosted with attribution exactly like the others.
  - **Two things are specific to this provider.** Pixabay authenticates with the key as a *query
    parameter*, not a header, so the request URL is itself a secret — only the HTTP status is ever
    carried out of a failed call, never the URL or the response body. And the resolution an import can
    reach depends on the account: `imageURL` (the original) and `fullHDURL` (1920px) exist only for
    keys Pixabay has approved for **full API access**, so a standard key tops out at 1280px. The
    resolver prefers the largest available, so an approved key imports at full resolution with no
    change here.
  - Searches ask for `image_type=photo` (Pixabay's vector hits resolve to SVG, which the image store
    refuses outright) with `safesearch=true`, and clamp the query to Pixabay's documented 100-character
    limit so the one provider with the shorter limit does not report a failure for a query the other
    three answered.

### Changed

- **A stock provider's "Test" button now says when the KEY was refused** rather than reporting every
  failure as an outage. An auth-shaped status (Unsplash and Pexels answer a bad key with 401, Pixabay
  with 400) is reported as *"… rejected this key (HTTP n) — check it was copied in full"*; anything
  else keeps the raw message, because retrying is the right advice for a provider that is merely down.
- The three provider key fields in system settings are now generated from one list rather than
  hand-copied, so a future provider gets its field, its save payload and its stored-key placeholder
  together instead of in two places out of three.

- **Dependency refresh** — the five open Dependabot PRs, merged onto current main. Production
  (#1021): `@libsql/client` 0.17 → 0.18, `fastify`, `daisyui`, `openid-client`, `basic-ftp`,
  `playwright-core`, `@codemirror/state`/`view`, `lucide-react`. Development (#1016, #1017, #1018):
  `typescript-eslint`, `@types/node`, `@playwright/test` 1.62 → 1.63, `jose`, `simple-icons`,
  `lucide-static`, `vanilla-calendar-pro`, `@testing-library/*`, `@eslint/js`.
  - Two of them could not pass on their own. A `vanilla-calendar-pro` bump fails `gen:vendor:check`
    until the bundled runtime is regenerated, which Dependabot cannot do — expect that on every bump
    of a vendored package. And the production group had to be re-raised entirely: Dependabot
    **rebuilds its branch whenever main moves**, so it closed its own PR mid-review and opened a
    replacement.

- **jsdom 25 → 30** (#1022), with the 17 test changes it needs — and every one of them was a test
  asserting an implementation detail rather than behaviour.
  - 14 of them turned on one measured fact: jsdom 25 reported every element's computed `display` as
    the empty string, and `dom-accessibility-api` (what `getByRole({ name })` uses) only puts a space
    between a control's child texts when the child is **not inline**. So under 25 nothing was ever
    inline and every composed name came out spaced — `"hero.png in Assets"`, `"Home /"`. jsdom 30
    reports the real value and they run together. The browser *does* space them, because the real CSS
    makes those wrappers flex; jsdom loads no stylesheets in either version, so it was never modelling
    this. The queries keep the whole name and stay exact, and only the gap is optional.
  - The other 3 pinned an exact CSSOM spelling for a value that did not change: `min-width: 0` reads
    back as `0px`, `inset(a b c d)` gains an explicit `round 0 0 0 0`, and `min(a, b)` folds to
    `calc(…)`. The string we *set* is what ships to the browser; how the current CSSOM spells it back
    is not the thing under test.

- **The Node floor is now truthful, and checked** (#1023). `engines.node` said `>=22.13` while
  `lighthouse` — a production dependency — has required `>=22.19` for a while, and jsdom 30 pushed the
  real floor to `^22.22.2`. Nobody noticed, because nothing was checking: pnpm only *warns* about
  `engines` and exits 0, with `engine-strict=true` as well as without. The field is now
  `^22.22.2 || ^24.15.0 || >=26` (the intersection of what the dependencies demand), and a
  `Node version` gate runs first in `pnpm verify` — the cost of not checking was never the missing
  version, it was that an older Node installs cleanly and then fails several steps from the cause.
  `.nvmrc` deliberately stays on the major: CI resolves it with `node-version-file`, so pinning the
  patch would freeze CI on one release and stop it picking up Node's own security updates.

## [0.51.1] — 2026-09-10

### Changed

- **The agent guides now require code to be saved pretty-printed.** A page `source`, a template or
  snippet body, `website.criticalCss` and the chrome slots are stored verbatim and are exactly what the
  owner opens in the editor — a minified blob there is unreadable, undiffable in a revision, and forces
  the next edit to re-derive the whole file to change one line. Stated in the `design` guide (page
  source), the `templates` guide (the SHARED surfaces, which are the worst to minify because every page
  depends on them), and most emphatically in the `import` guide, where the scaffold being replaced is
  foreign HTML captured from a live page and very often arrives minified. Nothing is lost at delivery:
  compaction happens at build time via a target's `minifyHtml` option.
  - The rule itself is one line in the ALWAYS-LOADED core instructions, because an agent that never
    calls `get_guide` still writes code — and a minified blob fails nothing at write time, so it stays
    invisible until someone tries to change one line. The core's size budget moved 21,000 → 21,200 to
    fit it, logged with its reason in `agent.test.ts` alongside the previous bumps.

### Fixed

- **An SFTP target with rsync enabled could not be connection-tested at all.** The test assembled its
  config through the deploy schema, which refuses rsync + pruning + a ROOT remote directory without an
  explicit acknowledgement — so the DEFAULT shape of a new rsync target (remote directory `/`, pruning
  on, acknowledgement not yet ticked) was rejected before a packet moved, with an error about deleting
  every remote file. That guard protects a *deploy*; a test transfers nothing and prunes nothing, so it
  had no business applying. Pruning is now forced off for the test, and the rsync probe runs under
  three independent guarantees that it cannot touch the target: an empty source, no `--delete`, and
  `--dry-run`. (`buildRsyncArgs`/`deployRsync` gained an opt-in `dryRun`; it is never set on a deploy.)
  - The one thing this costs: a green test no longer proves the target will SAVE, because root +
    pruning still needs its acknowledgement. The form asks for that where the choice is made, and the
    save re-validates.

## [0.51.0] — 2026-09-09

### Added

- **A "Test connection" button on FTP, FTPS, SFTP and git deploy targets** (`POST
  /projects/:projectId/deploy-targets/test`). It walks the same code path a deploy uses — connect,
  secure, sign in, reach the remote directory, write and remove one small file — and reports each
  step separately, because *which* step fails is most of the diagnosis. It works on a target that has
  not been saved yet (configuration goes wrong most often on the first attempt) and on one being
  edited, where an `id` fills in the credential fields the form deliberately leaves blank. An SFTP
  target with rsync enabled additionally runs a real, no-op rsync, since rsync fails for its own
  reasons and calling it proven from an SFTP handshake would be a lie.
  - **A git target's test answers the question git targets actually fail on: may this credential
    PUSH?** A token scoped to read, or a deploy key added without "Allow write access", clones
    perfectly and then fails at the last step of a deploy — after a full site build. The probe asks
    for `git-receive-pack` rather than `git-upload-pack` (HTTPS) or runs a real `git push --dry-run`
    (SSH), so push permission is confirmed without writing anything. It also reports whether the
    target branch exists yet: a missing `gh-pages` is normal on a first deploy, so it is reported as
    information, never as a failure. An un-pinned SSH remote reports the host key line it learned, so
    it can be pinned.
- **Implicit FTPS (TLS from the first byte, usually port 990)** is now selectable. It was previously
  unreachable: such a target spoke plaintext FTP at a socket expecting a TLS ClientHello and hung
  until the timeout.
- **Plain `ftp` targets now upgrade opportunistically** when the server advertises `AUTH TLS`,
  instead of always sending credentials in the clear. Best-effort by definition — the certificate is
  not verified, and every failure path falls back to plaintext so a working target cannot break.
- **FTPS certificate pinning.** Verification stays strict, but a certificate that fails it is now
  reported (issuer, subject, validity, SAN list, SHA-256) instead of silently refused, and can be
  pinned for that one target. This makes FTPS usable on shared hosting, where the control connection
  presents the *hoster's* certificate rather than one for the customer's domain. A pin is checked
  before the password is sent, and fails closed if the certificate later changes — reporting the new
  one for review from either the test panel or a failed deploy.
- **Deploys now report whether the transfer was actually encrypted** (`NOT encrypted` / `TLS (AUTH
  TLS)` / `TLS (implicit)` / `TLS (unverified)` / `SSH`) in the progress and result lines. The
  protocol name was never the answer to that question.

### Fixed

- **A failed deploy says what went wrong.** Every failure previously reached the UI as one constant
  sentence — "deploy failed: could not connect or transfer to the target" — with the real cause going
  only to the server log, where an operator of a hosted instance cannot read it. A wrong password, a
  banned IP, a full disk, an unreachable host and a rejected certificate were indistinguishable. The
  cause is now named, with what to do about it, the underlying error verbatim, and (for FTP/FTPS) the
  tail of the control-channel conversation with passwords redacted — which is where the reason
  actually lives, since an FTP server refuses with a reply LINE (`421 Too many connections from this
  IP`, `530 Login incorrect`, `552 Quota exceeded`) that no other layer preserved.

### Security

- **Re-pinned `hono` (→ ≥4.13.5) and `js-yaml` (→ ≥4.3.2).** Both already had advisory overrides; both
  advisories then had their affected ranges WIDENED, so pins that were correct when written began
  failing the audit gate with no change on our side — the same pattern already documented for
  `fast-uri` and `nanoid`. `hono` is in the runtime tree (via `@modelcontextprotocol/sdk` →
  `@hono/node-server`), so this one ships in the image; `js-yaml` is dev-only, via eslint.

## [0.50.1] — 2026-09-07

### Fixed

- **A locally-hosted site no longer shows "changes to deploy" forever.** `lastDeployedAt` was written
  in exactly one place — the REMOTE deploy path. For a Local Hosting target `POST /publish` **is** the
  deploy (there is no separate upload step), so nothing ever stamped it and the field stayed null for
  the life of the target. The editor reads null as "never deployed anywhere → there is certainly
  something to send", so every locally-hosted project showed the dot permanently, seconds after a
  successful publish. Publishing now records itself on the project's local target.
  - This is the last of the three faults behind one report. 0.50.0 fixed the two that were visible on
    a project with no target (the client never re-read the state each event invalidated) and on any
    project (a delete could not move a MAX(updated_at) signal). This one only appears when a LOCAL
    target exists, which is why it survived: every throwaway project used to reproduce the others had
    no deploy target at all. It was found by exercising the fix on a real instance, where all four
    client sites are locally hosted.

## [0.50.0] — 2026-09-07

### Fixed

- **The Deploy button's "changes to deploy" dot is honest again — it was wrong in BOTH directions.**
  The button asks a per-DESTINATION question: it compares the newest content timestamp against that
  target's `lastDeployedAt`. Neither side was refreshed by the event that invalidates it.
  - *A save showed nothing.* The content event only set the project-wide `dirty` flag, which the
    button consults ONLY when no deploy target exists. With a target configured the content timestamp
    stayed at its page-load value, so the comparison kept answering "clean". The status is now
    re-read when content changes (debounced, which also coalesces a burst of writes and lets the read
    land after the write it is reacting to — the event is emitted while the write is still in flight).
  - *A deploy left the dot lit.* A successful deploy moves `lastDeployedAt` on the SERVER, but the
    client never re-read its deploy targets, so it went on believing the target was behind. Both a
    local publish and a remote deploy now re-read status and targets.

- **Deleting a page now marks the site as having changes to deploy.** The publish signal was
  `max(content.updated_at) > publishedAt`, and a delete REMOVES the row rather than touching it — so
  the maximum never moved and the site read clean while the deleted page was still being served
  (measured on a live instance). `previewContentVersion` already counted rows for exactly this
  reason; the publish signal compares against a stored publish TIME instead, so deletions of
  publishable content are now recorded and folded into that maximum. Deleting a credential (a deploy
  target, SMTP or captcha config) still leaves the site clean — nothing a visitor can see changed.

- **The pages list and the schema-field list no longer refuse a drop released between two rows.** Both
  carried the same defect the dataset entries list had in 0.49.0: HTML5 drag and drop permits a drop
  only where the last `dragover` called `preventDefault()`, and only the ROWS did — so the gap between
  rows, the virtualiser's padding spacers and the space past the last row were dead zones that fired no
  `drop` at all and let the browser snap the row back, silently. Each list owns the handlers now and
  resolves the pointer to the nearest row. For pages that means the nearest LEGAL row: a target the
  move would be refused for (Home, another locale's subtree, the page's own descendant) is excluded
  from resolution rather than merely rejected on drop.

### Changed

- **Dependency refresh** — batches the three green Dependabot PRs (#1000, #1001, #1002) onto current
  main with a regenerated lockfile, since their branches conflicted with each other: production
  `@simplewebauthn/server`, `nodemailer`, `terser`, `zod`, `lucide-react`, `sharp`; development
  `@testing-library/react`, `simple-icons`; and `@types/node` 22 → 26.

- **vite 6 → 8 and @vitejs/plugin-react 4 → 6, together.** Dependabot raised these as two PRs (#1003,
  #1004) and neither could ever pass alone: `@vitejs/plugin-react@6` requires peer `vite: ^8`, while
  `@vitejs/plugin-react@4.7` supports only `^4 || ^5 || ^6 || ^7`. Each PR therefore broke the peer the
  other satisfies. Bumped together they are clean — `vitest@4.1.11` already declares
  `vite: ^6 || ^7 || ^8`, plugin-react 6's three new peers are all optional, and vite 8's Node floor
  (`^20.19 || >=22.12`) is below the repo's own `>=22.13`. The editor bundles on Rolldown now (2796
  modules in ~3.5s).
  - One test needed loosening, not the code: `clone-audit.test.ts` asserts on `CLIP_PROBE.toString()` —
    the function's SOURCE — because the probe is pure layout geometry that jsdom cannot exercise. The
    transform decides how literals are printed, and oxc differs from esbuild: `'…"container"…'` becomes
    `"…\"container\"…"`, and `0.95`/`0.1` become `.95`/`.1`. The assertions now normalise escaped
    quotes and accept an optional leading zero, so they test the exemptions and thresholds rather than
    the bundler's spelling.

## [0.49.0] — 2026-09-07

### Fixed

- **Dragging a dataset entry to a new position no longer fails at random.** HTML5 drag and drop only
  permits a drop where the last `dragover` called `preventDefault()`, and only the rows did — so the
  `gap-1` between rows, the virtualiser's padding spacers and the empty space past the last row were
  all dead zones. Releasing there fired no `drop` event at all: the browser played its snap-back
  animation and the entry returned to where it started, with nothing logged and no error shown. The
  LIST is now the drop surface and the pointer is resolved to a row (`dropTargetAt`), so a release
  anywhere over it lands somewhere sensible, and the target is computed from the drop event's own
  coordinates rather than the last hover state.
- **A reorder that succeeded no longer looks like one that failed.** The new order was only painted
  after the write AND a full refetch — seconds, on a large collection — so the row sat back in its
  original position throughout. The move is now applied optimistically and rolled back (with the
  reason) only if the write is refused.
- **A second drag while the first is still saving is queued instead of silently discarded.** Writes
  still serialize, so two PUTs cannot race each other's `If-Match` version.
- **The Delete project dialog no longer sets its content flush against the panel edge** (`p-1` → `p-5`,
  matching every other dialog body).

### Changed

- **"Placeholder" is now "Menu Item" throughout.** The `kind:"link"` page — a menu entry with no page
  of its own — was named after its implementation rather than what it is. Renamed across the Pages
  list, its dialogs and row chip, and in the agent instructions and authoring reference (`get_guide`,
  the component catalog). The stored shape is unchanged: it is still `kind:"link"`, so existing pages,
  templates and API calls keep working.
- **Hover hints are DaisyUI tooltips rather than the browser's native `title` bubble**, across ~100
  controls in the editor. `title` is kept where it is an accessible NAME rather than a hint — every
  `<iframe title>` — and an icon-only control that had only `title` gained an explicit `aria-label`.
  Three controls take the tooltip classes directly instead of a wrapper because a wrapper would become
  their containing block (the Image Map vertex handles) or shrink a stretched link's hit area (the
  preview share links).
- **Hover hints no longer bleed into a control's accessible name.** DaisyUI renders `data-tip` as CSS
  generated content, which the browser folds into the accessible NAME of the element containing it —
  a pages-list row announced as "Home page Home /". The seven hints that sit INSIDE an interactive
  control keep a native `title`, which a descendant may carry without affecting its ancestor's name.
- **The File Manager windows its rows again, and the phone layout no longer scrolls sideways.** The
  DaisyUI tooltip bubble is laid out at all times (it only fades in), is absolutely positioned and
  `width: max-content` — and an absolutely-positioned descendant contributes to its scroll container's
  overflow. That gave the asset table's `overflow-x-auto` wrapper a horizontal scrollbar, which shrank
  its `clientHeight` below its `scrollHeight`, so the virtualiser mistook it for the vertical scroll
  host and sized the window by the whole table: 900 rows mounted instead of ~30. The bubble is now out
  of layout until hover/focus.


## [0.48.0] — 2026-09-07

### Fixed

- **Critical CSS no longer disappears when you then edit skeleton code or button effects.** All of
  those live in the same settings singleton, but the Critical CSS shortcut writes it through
  `?merge=1` while the Website Settings form does a FULL REPLACE. The 0.46.0 guard tracked versions in
  ONE tab-wide store, so the shortcut's write re-pointed it — and the Settings form, still holding the
  previous state, both missed the "this changed" notification (it looked like its own write) and then
  passed the `If-Match` check with a token describing something it had never held. The guard
  rubber-stamped the very clobber it exists to stop.
  - A `?merge=1` write no longer re-arms the shared store: its author never held the whole entity, so
    the version it produces describes no full-replace buffer.
  - A view that holds a form now carries the version IT loaded and sends that on its own save, and
    asks "does this event describe a state I already have?" instead of consulting the shared store.
    Wired through Website Settings, the page editor and the dataset entry editor; the shared store
    remains a fallback for views that hold no buffer.
  - A save no longer fails outright if a response carries no `version` — an absent token just means
    the next write is unguarded.

  Covered by a browser regression test that drives BOTH surfaces in one session, which is the only way
  the bug appears: the API alone is innocent, and each surface alone is fine.

## [0.47.0] — 2026-09-06

### Added

- **Agent writes are guarded too — the other half of 0.46.0.** The MCP client now remembers the
  `version` every content read and write reports and sends it back as `If-Match`, so an agent writing
  from a copy it read before an operator edited the entity is refused with a 409 instead of silently
  reverting them. `put_content` / `put_page` (full replaces) are guarded; `patch_page` and any
  `merge:true` write are exempt, being deep-merged onto whatever is current. Carried through the
  401 token-refresh retry, and scoped per entity — an entry by its dataset, since a row id is only
  unique within one.
  - On a conflict the remembered version is deliberately KEPT, so a blind retry is refused the same
    way rather than falling through unguarded and clobbering. Re-reading is what clears it, and the
    error names the tool to call.
  - `put_content` / `put_page` descriptions now state the refusal and the recovery, so an agent that
    hits one re-reads and re-applies instead of retrying blindly.

## [0.46.0] — 2026-09-06

### Added

- **A stale editor tab can no longer overwrite an agent's work.** Content writes were last-write-wins
  with no conflict check, and both the editor and the MCP tools do FULL REPLACES — so an operator who
  left the editor open while an agent edited the same project silently reverted it on their next save.
  No error, no diff; the only recovery was revision history.
  - Every content read now returns a `version` (and an `etag`); a write may send it back as `If-Match`,
    and the server refuses with `409 { code: "version_conflict" }` rather than losing the earlier write.
    Enforced at the single write chokepoint, so any channel that sends a token is covered by the same
    code. The editor sends it on every full replace; internal writers (seeding, imports, revision
    restore) pass none and are unaffected.
  - NOT sent on a `?merge=1` patch: a merge is applied to whatever is current server-side, so it is
    already concurrency-safe and guarding it would only produce conflicts that lose nothing.
  - The compare and the write are serialized per entity. A DB transaction cannot do this job here —
    libsql runs the local file over one connection, so a second concurrent `BEGIN IMMEDIATE` fails
    with `SQLITE_BUSY` instead of waiting, which turned genuine losers into opaque 500s.
- **The editor reacts to the change stream instead of finding out at save time.** The page editor had
  explicitly dropped page events on the floor; website settings (the worst blast radius — one stale
  save reverts nav, footer, skeleton slots, translations and criticalCss together), the snippet /
  template rail and the dataset entry editor never subscribed at all. A clean buffer refreshes
  silently; a dirty one raises a banner rather than discarding either side's work.
  - Change events now carry the post-write `version` and an entry's dataset `scope`, so a client can
    ignore the echo of its own save and tell `products/row_1` from `team/row_1`.

### Changed

- The rich-text toolbar stays pinned while a long value is scrolled, in both the inline dataset field
  and the expanded editor.
- The snippet and template rails list the project's own records ABOVE the global library — the shared
  library is longer reference material and pushed what authors came for below the fold.

### Fixed

- **A snippet named after a built-in Widget is refused at save.** Widget bodies are spread last into
  the partials map in every render path, so such a snippet stored fine, previewed its new source in
  the snippet editor, and never rendered on any page — an edit that saved and changed nothing, with no
  error anywhere. The built-in global `logo-marquee` snippet, unreachable since the widget of that name
  shipped, is renamed to `logo-marquee-snippet` (migration `0027` renames the stored row on container
  update). The WIDGET keeps `logo-marquee`, so every existing `{{> logo-marquee}}` renders exactly what
  it already rendered.
- An `imagemap` is sanitized at rest, so the version reported for one described the submitted bytes
  rather than the stored ones — its next `If-Match` save would have conflicted with itself.

## [0.45.0] — 2026-09-02

### Added

- **Tables are editable, not just insertable.** Both rich-text surfaces — the dataset `richtext` field
  and the on-page `data-sw-html` toolbar — now light the table button up when the caret is inside a
  table and open a row/column menu there instead of inserting a second one: insert row above/below,
  insert column left/right, delete row/column, toggle the header row, merge and split cells, reset
  sizes, delete table. Every op addresses a GRID model rather than the raw `tr`/`td` tree, so a
  `colspan`/`rowspan` is stretched or narrowed rather than torn in half. The ordered menu itself lives
  in `@sitewright/blocks` (`RICH_TABLE_OPS`), so the two toolbars cannot drift apart.
  - The caret stays in the table across an op, so a second command is one click away. Deleting the row
    or column you were standing in left the caret on detached nodes, which quietly reverted the button
    to "insert a table" — and clicking the same cell did not recover it, because the selection never
    CHANGED and so nothing recomputed. A caret that survived the op is left exactly where it was.
- **Columns, rows and whole tables can be dragged to size.** Hovering a column boundary, a row
  boundary or the table's right edge arms a grip; dragging writes an inline `width`/`height`. Dragging
  a column pins the other columns' measured widths first, so one drag changes one column instead of
  silently reflowing the rest. `sanitize-rich` now allows `width`/`height`/`table-layout` on table
  elements ONLY, gated to a bounded px/% literal — an arbitrary dragged number is the one thing the
  toolbars cannot express as a utility class, and scoping it per-tag keeps authored HTML from resizing
  arbitrary page elements.
- **A paste from Word, Google Docs or Pages offers to clean itself up.** Those editors put a private
  dialect on the clipboard (`class="MsoNormal"`, `<o:p>`, a font stack on every run) that renders
  "right" in the editor and then fights the site's typography forever after. A paste carrying that
  dialect now asks; cleaning keeps the text, links, lists, tables and images and snaps the rest onto
  the platform's own primitives — foreign classes and ids dropped, an inline `font-weight`/`font-style`
  turned into the `<strong>`/`<em>` the toolbar emits, colours and alignment snapped to the nearest
  palette class (the project's brand colours included), and Word's `&nbsp;` spacer paragraphs turned
  into the platform's own empty line. An ordinary paste — including a copy from this editor — is
  untouched. The cleaner lives in `@sitewright/blocks`; the sandboxed preview bridge round-trips its
  clipboard HTML through the editor rather than carrying a second implementation.
- **A dataset `richtext` field can be expanded into a large modal.** It is the same editor re-parented,
  not a copy, so what is typed in the modal is already in the field behind it on close.
- **"Edit page data" on the Pages tab.** The page-data store was reachable only from inside the page
  editor; it is now a right-click action on any page row, opening the same tree/JSON editor. The page
  is re-read before the write, because `putPage` replaces the whole entity and a list row carries no
  source.

### Changed

- **The page/site data editor reads as a tree instead of a form.** Each node puts its name (or index)
  and type on one row (`my_array [array] ✕`), branches collapse and start collapsed with a count of
  what they hold, and every key and array item can be reordered by drag (with a drop indicator) or by
  the keyboard. The top-level rail and its indent are gone — the panel IS the object — top-level rows
  are tinted apart from each other, and a nested rail turns brand-coloured on hover so it is obvious
  how far a group reaches.
- **Dataset entry fields are boxed.** Every label+input pair now sits in its own 10px-radius, 10px-padded
  box tinted a step off the surface behind it, so a long form reads as rows rather than a stack of
  loose controls. The Key field is deliberately left unboxed: it is the entry's identity, not one of
  its fields.

### Fixed

- **`pnpm verify` passes again.** It had been failing at its FIRST gate — which short-circuits every
  gate after it, so a red audit said nothing about the code under test. `fast-uri` is re-pinned to
  3.1.6 (its advisory range widened after we pinned 3.1.5, the same way `nanoid`'s did — four further
  host-confusion/SSRF advisories landed with 3.1.6 as the fix) and `qs` is pinned to 6.16.0 for an
  array-limit bypass and a DoS. `fast-uri` is in the runtime tree, via ajv → fastify.

## [0.44.0] — 2026-08-30

### Changed

- **A page audit now measures BOTH devices in one run.** The expensive half is not Lighthouse — it is
  building and serving a deploy-equivalent copy of the site — and the panel used to re-run all of it
  when the author switched device: a second build, a second ephemeral server and a second browser, for
  numbers the first run could have produced. The route now builds and serves once and drives Lighthouse
  per device against it, returning both keyed by device, and the toggle became a view change. The two
  passes run sequentially on purpose: two concurrent Chrome instances is the shape that pushes a 1 GiB
  instance into shedding work. `?formFactor=` still returns a single unwrapped result, so existing
  callers are unaffected; `pagespeed_audit` now tells agents to omit it rather than call the tool twice.

### Added

- **Work that is shed for lack of memory now says so, instead of reading as a broken feature.** The
  server already refused correctly — a retryable 503, a `Retry-After`, and it stops calling itself
  transient once refusals persist — but the editor rendered that in the same red "it failed" alert as a
  genuine error, hiding the one useful fact: come back in a moment. The refusal now carries
  `code: 'capacity'`, and a shared notice distinguishes three cases: momentarily busy (with the real
  retry interval and a Try again button), sustained pressure (which says plainly that retrying will not
  help, rather than offering a button that would lie), and everything else as an ordinary failure.
  - That last distinction is why the server change was needed: the SAME 503 is returned when a feature
    is genuinely unavailable (no headless browser for an audit), and presenting that as "busy, try
    again" would be wrong.


## [0.43.0] — 2026-08-30

### Fixed

- **Memory comes back sooner after a burst of work.** jemalloc holds freed pages for 10 seconds by
  default before returning them to the OS; on an instance whose work arrives in bursts seconds long and
  minutes apart, that leaves the resting floor well above where it started. MEASURED on a 1 GiB
  container running the real mix (six complex page renders, 16 image encodes, screenshots, two
  Lighthouse audits, an export): the idle floor settled 89 MB above baseline before, 62 MB after — a
  ~30% reduction, with the audit path unaffected.
  - ⚠️ `background_thread:true`, the obvious way to make purging happen while *fully* idle, is
    deliberately NOT used and the entrypoint says why. jemalloc's background thread and `fork()`
    interact badly, and this process forks constantly — render workers, and Chrome for screenshots and
    Lighthouse. With it enabled, the pagespeed audit failed 3/3 on an idle instance with
    `could not launch a headless browser: connect ECONNREFUSED` after a 25s launch timeout; the same
    image without it passed 3/3 in 6s. Chrome launched fine by hand under the identical setting — only
    a fork from the API process broke — so this is easy to "fix" back in and must not be.

### Added

- **`SW_HEAPSNAPSHOT=1`** arms `--heapsnapshot-signal=SIGUSR2`, so `docker kill -s SIGUSR2 <container>`
  writes a heap snapshot for Chrome DevTools. This is how you tell a real leak (reachable JS objects)
  from allocator retention (freed memory the allocator has not returned) — from outside they look
  identical, which is what made "memory never returns to baseline" hard to attribute. Off by default:
  writing one pauses the process and costs a heap-sized file. Deliberately not `--inspect`, which would
  open a remote-code-execution surface on a running instance.
- First tests for `docker-entrypoint.sh`, which had none — it decides the allocator, the heap ceiling
  and the diagnostics, and its last two defects were both settings that looked active and were inert.

## [0.42.0] — 2026-08-29

### Changed

- **File Manager toolbar and drop zone.** The native `<input type=file>` was the one control a browser
  will not let us style, so its "Choose files" button was the only unbranded chrome in the manager. It
  is now hidden — still the accessible control, still what drives an upload — behind a branded button
  (brand gradient + ripple), and Upload files / Search stock images / Search for unused files / Recycle
  Bin sit on one row instead of a column beside three strays.
- **Dragging files anywhere over the File Manager now shows a dashed outline.** The pane was already a
  drop target for the open folder; nothing said so until the drop landed. The outline appears only for a
  DESKTOP-FILE drag (`dataTransfer.types` contains `Files`) — an internal asset/folder move keeps its
  per-row highlight, because outlining the whole manager would say "drop anywhere" when a move needs a
  specific target folder. Enter/leave are depth-counted so crossing a child row does not flicker it off.

### Added

- **An upload progress modal.** A batch can run for minutes (`uploadBatch` waits out 429s) and the only
  signal was one line of small print in the toolbar, which scrolled out of view. The modal shows a
  determinate bar for a batch, an indeterminate stripe for a single file (which finishes before a
  percentage could be read), and says WHY it paused when the server asks it to wait. It auto-closes on
  success, so a clean run costs no click, and is held open only when files failed — the one case with
  something to read: the names of what did not land.

## [0.41.0] — 2026-08-29

### Added

- **Replace a media file in place, keeping its id and URL.** "Swap this logo for the new one" had no
  answer: every upload path mints a NEW asset id, so changing what a URL served meant uploading, then
  finding and repointing every reference — page `source`, page `data` (a `card_image` rendered by the
  PARENT), dataset entries, and the `website.mainNav`/`footer`/`bottom` chrome slots, which is why an
  asset can appear on pages that never mention it — and then deleting the old asset. That is a
  site-wide migration for what an author experiences as replacing a file, and one missed reference
  leaves a page silently showing the old picture.
  - Operators: a **Replace file** action on every row of the File Manager, and in the image preview.
    Deliberately named apart from the page editor's existing "Replace image" picker, which repoints one
    `<img>` at a DIFFERENT asset and leaves the file alone.
  - Agents: `replace_media` (inline base64, small files) and `create_media_replace` (a one-shot ticket
    for large ones), mirroring the `upload_media` / `create_media_upload` split. Over HTTP:
    `PUT /projects/:projectId/media/:id/content`.
  - The **extension cannot change** — it is part of every URL referencing the asset — so a `.jpg` cannot
    become a `.png`, and on a project with an image cap an oversized photo (which would be re-encoded to
    WebP) is refused rather than silently breaking every reference. A **font** cannot be replaced: a
    family is many files, so "replace the file" has no single meaning.
  - The outgoing bytes are **snapshotted to the Recycle Bin**, so a replace is undoable through the
    flow operators already know — media is deliberately outside `REVISIONED_KINDS`, so this was
    otherwise the one destructive write with no way back.
  - The receipt carries `previous` (the old bytes/width/height). A replacement with a different aspect
    ratio reflows every page using the asset, and a same-URL swap gives no other signal; the editor
    raises a notice, and the agent tools tell the model to read it.

### Changed

- **A new project now starts with an image upload cap of 2400px** (`website.imageUploadCap`), the width
  of the `xl` delivery variant. Uncapped, the retained original of a phone photograph is a 4000px+ file
  that nothing ever serves — delivery tops out at `xl`, so every pixel past that is disk footprint and
  publish-time decode cost with no visible benefit. Capping at exactly `xl` is the widest value that
  costs a delivered image nothing: the largest variant the site can produce still comes from a
  same-width original. The value is derived from `THUMB_SIZES` rather than written as a literal, so
  raising `xl` cannot silently leave the cap behind.
  - **New projects only.** This is seeded state, not a schema default, so every existing project is
    untouched — an upgrade never starts downscaling originals for a project that predates it. An owner
    can raise, lower or clear it in Settings → Website; clearing restores full-resolution originals for
    later uploads.
  - Where a cap already applied (the site importer's 2400, `STOCK_IMPORT_CAP`) the smaller of the two
    still wins, so those paths are unchanged.
  - Note the interaction with replace: when the cap bites, the original is re-encoded to WebP, and a
    replacement whose result would change the stored extension is refused. On a capped project, resize
    an oversized photo before replacing a `.jpg`, or upload it as a new asset.

### Fixed

- **An in-place image edit is no longer invisible for up to a year.** Media delivery promised
  `max-age=31536000, immutable` on the strength of "a new upload = a new asset id" — an invariant three
  features had already broken: the SVG Studio's save-to-the-same-file, `transform_image`'s rotate/crop,
  and now replace. All three keep the asset id, so the URL is mutable and the browser was entitled to
  keep the pre-edit bytes. The SVG branch had been fixed alone; the raster case was papered over in the
  editor with a client-side nonce that only ever fixed its own modal, leaving the preview iframe and
  every live `<img>` stale. Anything replaceable now revalidates with a content ETag (304 while
  unchanged, a fresh 200 the moment it is not). A **font** keeps the long cache — it is the one kind
  replace refuses, so its bytes genuinely cannot change. Published sites are unaffected and keep their
  year: they serve from the flat `_assets/` bundle behind a per-publish `?v=` token, not this route.

## [0.40.1] — 2026-08-28

### Fixed

- **A memory-limited container no longer over-subscribes itself into an OOM kill.** The main process's
  heap ceiling (`docker-entrypoint.sh`, 65% of the limit) and the render-pool size (`server.ts`) were
  derived from the container limit INDEPENDENTLY, each as though it were the only consumer of the
  cgroup. The render workers are separate processes in the SAME cgroup, so the ceilings SUM to more
  than the limit — and the kernel enforces the sum. Measured on a 512 MB container at the moment it was
  SIGKILLed running the API E2E suite: cgroup anon 416 MB, main process 407 MB (a 332 MB heap ceiling
  plus ~75 MB native), render worker 126 MB. 332 + 126 = 458 MB of ceilings promised inside a 512 MB
  budget, before native allocation or page cache.
  - This is also why the admission ledger appeared to shed for no reason. It was working correctly —
    it refused a 12 MB image optimize with `availableMB: 1`, because there genuinely was no room — but
    nothing it refuses can shrink a heap ceiling that was already promised at boot, so the refusals
    produced 503s without preventing the kill.
  - Both halves now read one `processSizing()` module, so they cannot be sized in ignorance of each
    other again: the main heap is what remains after the workers' worst case and the main process's own
    native allocation, capped at the previous 65% so this can only ever TIGHTEN the old figure
    (512 MB: 332 → 248; 1 GB: 665 → 576; 2 GB and above unchanged). The entrypoint keeps its old
    arithmetic as a fallback for a derived image with no `dist/`, and an uncapped container is
    untouched — V8 keeps its own default, as before.
  - Result at 512 MB, where both 0.39.1 and 0.40.0 were SIGKILLed on the second consecutive suite run:
    three consecutive runs, 37 passed each, container alive throughout, 354–381 MB used instead of
    405–410 MB. The spurious 503s are gone because the headroom is real.
  - The boot line now reports the whole division (`render workers max N × M MB, warm W · main heap
    H MB`), so an over-subscribed container is visible at boot rather than at the OOM kill — and the
    heap figure is omitted when no limit is enforced, since nothing sets one in that case.

## [0.40.0] — 2026-08-28

### Fixed

- **The preview store no longer holds every rendered document in memory.** The editor mints a preview
  token per render and the store kept the whole document for 15 minutes, capped only by a COUNT (512)
  and swept only when written to. So an instance released nothing while idle, and the cap bounded
  nothing in the unit that actually runs out: measured on a live instance, the API process grew ~1.1 MB
  per preview, linearly, 331 MB → 607 MB over 252 renders, with a full Mark-Compact unable to reclaim
  any of it. A heap snapshot found exactly one retained document per render, held by this store's Map.
  Three guards close it, each covering a different half of the failure:
  - a **byte budget** (64 MB default) alongside the entry cap — the same lesson `memory-budget.ts`
    already records ("every guard counts REQUESTS, never bytes"), applied to the last place still
    counting the wrong unit. Eviction keeps one entry even when it exceeds the whole budget, so a very
    large document does not evict itself and 404 the token just minted;
  - a **timed sweep** on an unref'd interval, so an idle instance actually releases instead of waiting
    for the next render to trigger a sweep;
  - **spill to disk** (`<previewRoot>/_tokens/`), so the resident cost is metadata regardless of
    document size. A write failure falls back to memory rather than breaking previews, and a
    reconciling pass on the sweep timer deletes any spilled file the store has no live entry for — a
    unlink that failed and was forgotten, a file whose process died before it could be served, or the
    previous run's generation after a restart. Reaping therefore never depends on traffic arriving.
  Verified in a container: the post-idle floor is flat at 299 MB across 126 renders (previously +45 MB
  per 42 renders, never returned), and the byte cap binds at exactly 64 MB with no orphaned files.
- `/health` now reports `previews: { count, retainedMB }`, so what the store holds is observable from
  outside the process.

### Added

- **A nav link takes its `.active` highlight the moment it is clicked**, instead of waiting for the next
  document to load and render its server-side `{{sw-active}}` state. On a slow connection that gap was
  the whole perceived latency of the click: the visitor taps "Services" and nothing in the nav
  acknowledges it. The server render still owns the final state — this only fills the interval.
  - Scoped to links inside a `.menu`, so the brand mark and the header CTA (which live in the nav
    landmark but are not menu items) are never lit as if they were routes.
  - Only for clicks that actually LEAVE the page, using the same predicate as the preloader's
    internal-link bridge: primary button, no modifier keys, no `download`/`target`/`rel="external"`,
    same origin, different path. In-page `#section` links are excluded — their highlight belongs to
    scrollspy, which tracks the section actually in view.
  - Moves the `.active` CLASS only. `aria-current` is left alone: it states which page the visitor is
    ON, and mid-click they are still on the old one. A bfcache Back undoes the swap, so returning to a
    page never shows the nav pointing at the page you just left.

### Changed

- **The site-wide chrome runtimes ship as one `core.js` instead of four to six separate fetches.**
  Chrome is on every page by definition — `sticky-header` is unconditional, back-to-top defaults on,
  `button-effects` follows it (the FAB is a `.btn`), and `nav-active` follows any nav — so four small
  `<script defer>` files landed on essentially every page of every site, each one small enough that
  per-file compression overhead was a real fraction of it. Concatenating the site-wide ones saves 22–32%
  of their compressed bytes and 3–5 requests on the measured cases. It costs nothing in cache
  granularity, because the `?v=` token was already a single digest over every runtime source: changing
  any one of them already busted all of their URLs.
  - A runtime only SOME pages need (a page-local `<dialog>`, a one-off nav-effect class on a page's own
    `<ul>`) keeps its own file and its own per-page gate, so only-used-ships survives where it means
    something. Slot-authored markers now count as site-wide, since a chrome slot renders on every page.
  - `theme.js` stays a separate synchronous head script — bundling or deferring it would reintroduce
    the flash it exists to prevent.
  - The eight chrome runtimes now come from a shared registry (`chrome-runtimes.ts`), read by both the
    publish path and the editor preview, the same way `effect-runtimes.ts` already governs the body
    effects. They were previously hand-wired in both places, which is the setup that let the body
    effects drift before that registry existed. The `?v=` digest derives from the registry too, so a
    new runtime cannot be left out of it.

## [0.39.1] — 2026-08-26

### Changed

- **The header's left column is a fixed 285px**, so the project tablist starts at the same place on
  every project instead of sliding with the length of the project's name. It is a flex child with
  `min-w-0`, so 285px is the preferred size and it still gives way on a narrow screen.
- **"View live" moved into the Deploy dropdown.** It belongs to the same family as the rest of that
  menu — what happened to the published site — and it only exists once there IS a served release with
  nothing pending, so as a top-level button it appeared and vanished as you edited, shifting every
  control beside it.

## [0.39.0] — 2026-08-26

### Changed

- **Iframes now defer via the platform lazy runtime (`data-src`) everywhere the platform authors them.**
  Online pagespeed testing showed native `loading="lazy"` on iframes still fetches the third party's
  whole payload at page load (its distance threshold covers a typical page), while the `data-src`
  runtime reliably defers until scroll-in. The agent instructions' one remaining `loading="lazy"`
  iframe example (the footer map) now prescribes `data-src`, and all three importer emit-sites follow
  suit: the starter footer map, the self-hosted PDF modal embed, and allowlisted third-party embeds
  (which previously promoted a source site's own `data-src` to an eager `src` + `loading="lazy"`).
  Native `loading="lazy"` remains acceptable for self-hosted images only.
- **The editor is usable on a phone**, by deciding what a phone is FOR rather than shrinking the
  desktop UI into it. A phone-sized viewport now mounts a deliberately smaller app — not a hidden one:
  what goes is not rendered at all, so mobile stops paying for it.
  - **Two edge rails survive, in the two bottom corners**: Datasets (bottom-left) because editing site
    copy through a form is the commonest thing anyone does from a phone, and the File Manager
    (bottom-right) because the phone is the camera. The System Library, Snippets, Templates and
    Widgets rails all feed the code editor a phone cannot open, so they would be tabs leading nowhere.
    Clearing both screen SIDES is what gives modals and the page body the full viewport width — a
    modal on a 375px screen went from 263px of content to ~359px.
  - **The page editor is the Content Editor, and nothing else.** No mode switcher (the mode is pinned,
    not just hidden, so CodeMirror is never constructed), no page-data tree, no responsive device
    toggles — simulating a 390px phone inside a 390px phone. The whole preview rail goes with them:
    keeping it alive for its one remaining button meant parking that button on top of the page being
    edited, so "open in a new tab" leads the header's overflow menu instead, with Revision history and
    Reload. The page title gives its width to the controls and survives as the dialog's accessible name. The **Regions rail stays**, docked to the bottom — a list of labelled rows is the
    touch-friendly way to reach an editable region, where the alternative is precision-tapping body
    text inside a live preview.
  - **Page rows drop their seven-button action toolbar** in favour of the long-press menu they already
    carried, which offers every one of those actions and adds "Move to" on top.
  - **The project tabs get their own row, and it scrolls rather than wraps.** Five tabs cannot share a
    412px row with the brand, the project pill, Publish and two menus. Wrapping — the previous
    behaviour — made the header silently one row or two depending on how long the current labels
    happened to be, so every control beneath it moved when you opened a project or switched language.
    A strip that scrolls keeps the header one fixed height and lets the tabs run off the edge, which is
    the honest thing for a list that does not fit; snap points stop a flick leaving a tab half-cut.
  - **Every modal arrives as a bottom sheet**: full-bleed, anchored to the bottom edge, square-cornered
    where it meets the screen, and rising into view rather than dropping from above. The `size` key is
    dropped rather than reinterpreted — it answers "how wide on a big screen", and on a phone there is
    one answer. Sheets stop just above the rail tabs so those stay reachable over an open modal.
  - **Controls meet a 44px touch floor**, and hover-reveal actions simply appear where there is no
    hover — "Duplicate dataset" and the File Manager's "Copy" were invisible AND undiscoverable on
    touch, since you cannot hover to learn they are there.
  - **The publish bar goes icon-only**, keeping Preview and Deploy and dropping the labels, the two
    split-button carets, "View live" and the "Connect an agent" nudge. It measured 447px inside a
    412px viewport — wider than the screen on its own — and an overflowing header is not merely ugly:
    mobile Chrome WIDENS THE LAYOUT VIEWPORT to fit overflowing content, and `position: fixed` resolves
    against that viewport, so the bottom rail tabs were laid out below the bottom of the screen and no
    tap could reach them. Everything behind the carets (share links, choosing a target, Download .zip)
    stays reachable from the gear menu's Publish & Deploy Options, and every button keeps its label for
    a screen reader.
- **The draft preview lost its "Copy preview link" button** on every viewport. It floated a
  low-contrast pill over the customer's own page to duplicate something the editor already does
  properly — preview share links are minted and managed in Settings → Preview share links, the only
  place that can issue a link outliving the member-minted, time-bucketed default. On a phone the AI
  assistant button now steps aside while the chat drawer is open, since the drawer covers the corner it
  sits in; the drawer's own header already shows the same live turn status.

### Fixed

- **A side panel no longer hangs off a narrow screen.** The left/right rails were a flat `26rem` —
  wider than the phone they slid over, which put their close button out of reach. The desktop size is
  unchanged.
- **Tapping a field no longer zooms the page in and leaves it there.** iOS Safari magnifies the whole
  page when a form control under 16px takes focus, and does not undo it on blur — and the editor's
  fields are 14px. Controls are floored to 16px on a coarse pointer; nothing changes for a mouse.
- **Full-height surfaces stop hiding under the mobile browser chrome.** Every viewport height in the
  platform UI moved from `vh` (which measures the viewport with the URL bar collapsed) to `dvh`, so
  the sign-in screen, the previews, and every modal fit what is actually visible.
- **Sixteen two-column form layouts collapse to one column on a phone**, where each column was ~170px
  — Host/Port, Legal name/Short name, the address block, the deploy target forms and the SMTP, stock
  and AI provider settings. Genuinely paired short values (latitude/longitude, duration/delay) and the
  label/value tables keep their two columns, because stacking those helps nobody.

## [0.38.0] — 2026-08-24

### Added

- **Approve a pending member without the invite link.** The link flow assumes the invitee can receive
  and act on it — exactly what fails with no mail server configured, or when a client simply never
  clicks. "Approve now" completes the decision the admin already made: the grant is applied, an account
  is created if there is none (with a password shown once), and the outstanding link is burned so the
  same grant cannot also be redeemed from an old email later. An account that already exists is only
  granted — its password is untouched, because approval is a grant and not a credential change.
- **Admins can create admins.** The API already accepted a staff invite with `role: "admin"`; the
  Administrators panel never offered it, so the only admin was whoever ran the first boot. The role is
  now picked when inviting, shown on each pending invite, and grantable by direct approval as well as
  by link. Developer accounts follow the same path.
- **Issue a replacement password** for a member or staff account that cannot sign in. Shown once —
  only the hash is stored. A project owner may do this only for accounts whose access is limited to
  that project; a member who also holds staff rights or belongs to another project takes a platform
  admin. Nobody resets their own password this way: Account settings re-authenticates first.
- **An entry opened from a page names its dataset**, with a link that closes the entry and selects
  that dataset in the Data rail. Clicking a rendered row used to open a form whose shape had no
  explanation unless you already knew which dataset to look for.

### Changed

- **Single sign-on moved from Ops to Integrations**, and each provider now shows the exact redirect
  URL to register with the identity provider, with a copy button. It previously existed only as an
  `<id>`-shaped template in a tooltip, to be assembled by hand — and a mistyped or stale value fails at
  the END of the flow, after the consent screen, which is the least debuggable moment for it to
  surface.
- **A project member can see the agents attached to their project** and disconnect their own. They
  could already attach one — the consent flow grants their own role — but the connections list was
  owner-only, so the person who connected an agent could watch it edit the project and still be told
  only the owner may look. Creating and revoking access keys remains owner-only.
- **A rate-limited MCP tool call says how long to wait.** The 429 previously pointed at the
  `retry-after` HEADER, which a model driving these tools cannot read — it sees the JSON-RPC body and
  nothing else, so the throttle read as an unexplained failure and it retried immediately. The wait is
  now in the message and in `error.data.retryAfterSeconds`, and the text says the throttle is temporary.

### Fixed

- **An OIDC sign-in failure now names what the provider rejected.** A token-endpoint rejection arrives
  as a generic "server responded with an error in the response body" — the same sentence for a wrong
  client secret, a replayed code and a mismatched redirect URI. The OAuth error code and description
  were being discarded; the log now reads `invalid_client: The OAuth client was not found. (HTTP 401)`.
- **The PKCE help implied it replaces the client secret.** It read "disabling it needs a client
  secret", which invites the reading that enabling PKCE means you do not need one. PKCE protects the
  authorization code; the secret authenticates the client at the token endpoint, and a confidential
  client (a Google "Web application") needs both. Because the authorize step carries only the client
  id, a missing secret reaches a working consent screen and fails only at the exchange.
- **`scripts/backfill-page-parents.mjs` can run from a checkout.** pnpm links dependencies per package
  and the repo root declares none, so `scripts/` could not resolve `@sitewright/core` — it only ever
  worked inside a container that happened to have it. The resolution is inlined, with a parity test
  asserting it agrees with the real resolver so the copy cannot drift.
- **The agent-facing icon docs described a fallback that no longer exists** ("a name with no Phosphor
  match falls back to a Lucide OUTLINE"), and `search_icons` never mentioned it also returns
  `brand:` logos and `flag:` country flags.

## [0.37.0] — 2026-08-24

### Fixed

- **A page could be written with no parent, and then behaved like a second site root.** `page.path` is a
  single slug segment; the full route comes from the parent chain. A page whose `parent` was never set
  sat flush in the pages list, formed its own drag group, and could never fold into a parent's nav
  dropdown. Nothing prevented it, and three writers produced them: a bundle import, an MCP `put_page`
  that omitted the field, and the editor's own page-settings modal, which DISPLAYED a parent it had not
  stored. The invariant — every page except the site's root home hangs off a home page — is now enforced
  in `ContentRepository`, which is the one place all four writers (editor, REST, MCP, import) meet. A
  page in the default locale takes the root home; a page in another language takes that language's home,
  so it lands in its own subtree. Existing projects are repaired by `scripts/backfill-page-parents.mjs`,
  which runs over the admin API and reports every URL its changes would move.
- **A full `put_page` replace no longer yanks a sub-page to the site root.** The documented semantic is
  that an omitted field is deleted, so a routine metadata write that did not resend `parent` moved
  `/services/web-design` to `/web-design` — a live URL change on a published site. A replace now carries
  the stored parent (as it already carried `data.swImport`). Clearing a parent deliberately still works
  through `patch_page({id, parent: null})`, which returns the page to the home of its language rather
  than leaving it rootless. The `put_page` and `patch_page` tool descriptions said otherwise and have
  been corrected.

## [0.36.0] — 2026-08-23

### Added

- **The draft preview counts images while it processes them** — "Processing images… 7 of 30".
  Re-encoding a cold project's images is the longest step of a preview and was the least legible:
  the pill sat on a motionless "Processing images…" while every referenced size of every referenced
  asset was generated. `materializeImageThumbs` now reports the count finished before each image, at
  the top of the loop — the pattern the pages phase already used, and the one that stays correct
  through the early exits for a fully-cached asset or a missing original.

### Fixed

- **The deploy UI named a URL locally-hosted sites do not serve at.** Three static strings advertised
  `/sites/…`, but with `SW_SITES_DOMAIN` configured the canonical origin is `<slug>.<sitesDomain>`
  and `/sites/<slug>/` only 301-redirects there — so the wizard card, the publish-bar label and the
  target form all pointed authors at an address they never see in the bar. `/me` now carries
  `sitesDomain` (only when subdomain routing is on) and the labels mirror the API's `servedSiteUrl`:
  the subdomain when configured, the path form otherwise — still correct, because without a sites
  domain the path form is the real address rather than a redirect. Neither form was removed; they are
  different trust boundaries (a subdomain site runs author JS on an isolated origin, the path form
  shares the cookie-bearing app origin).

- **A wrong total on the media build phase.** The step reported `total: media.length` before copying
  assets, but that copy SKIPS images — they are materialized as thumbnails separately — so a
  33-asset project with 30 images would have counted against a total it could never reach. Copying
  non-image assets is one indivisible step and now reports the phase alone.


## [0.35.0] — 2026-08-23

### Added

- **`?merge=1` now works for dataset entries.** A row is editor-owned but also machine-written: a
  catalogue sync that only wants to move a price had to read the row, splice one number in and write
  the whole thing back — silently reverting every field an operator had edited in between. A merge
  patches just the fields you send. The fragment may be flat (`{dataset, price: 149}`) or nested
  (`{dataset, values: {price: 149}}`); either way it is folded into `values` **before** the merge,
  because the fold resolves collisions in favour of the existing value and would otherwise discard
  the new one and report success. A merge into a row that does not exist 404s with the dataset named,
  rather than quietly creating a half-populated row.

### Removed

- **Dataset-driven collection pages (`page.collection` + `[param]` paths).** A page with
  `collection: { dataset, param }` on a `[slug]` path expanded to one route per published entry —
  and that was all it did. `Route.entry` was populated by `allRoutes()` and read by nothing: the
  publish render context carried `company / website / page / dataset / nav / media / …` and no
  `entry`, so all N generated routes rendered the same page with every entry field empty.

  The feature predates the block→Handlebars pivot and nothing in the current era could have used
  it: no editor UI creates one (the page-settings modal only *excludes* them from parent pickers),
  the agent guide never mentioned it, and its integration suite asserted `statusCode` and route
  counts while binding the entry through `root: { type:'Heading', props:{ textField } }` — a
  block-tree prop from an authoring model removed in #84, and `page.root` is not referenced by the
  renderer at all. Across three live instances, 0 of 2,700 pages used it, and 0 had a bracketed
  path.

  Wiring `entry` in was never the small part. `renderDocument` takes the PAGE, so `<title>`,
  description, `og:image`, canonical and hreflang would be identical on every generated route, and
  the search index is built from `page.title` — per-entry head fields are a design decision, not a
  patch. Two further defects sat on the same path: locale variants could never resolve
  (`routes.ts` hand-rolled `<dataset>-<locale>` with a HYPHEN while `localizedDatasetName()` uses an
  underscore and `DatasetSlugSchema` rejects hyphens), and `collection.dataset` was `SlugSchema`
  (hyphens) against dataset slugs' `DatasetSlugSchema` (underscores), so only single-token slugs
  could ever bind.

  **Upgrade note.** The field is still *declared*, as `z.never()`, so a write that carries it is
  refused with advice rather than silently stripped and then failing on `path` with an opaque
  slug-format error — the schema accepting it was the actual bug, since an agent guessing at the
  feature got HTTP 200 and N blank pages. `[param]` page slugs are likewise rejected. Give anything
  that owns a URL its own page with a shared `template:` ref: that is the only model with per-item
  SEO, nav placement, revisions and a correct search-index row. Content with no URL of its own
  stays a dataset, looped with `{{#each dataset.<slug>}}` on one page.

  Also gone with it: the `collection_datasets` / `missing_collection_dataset` database-integrity
  check and the `unknown_collection_dataset` bundle-validation code.

### Changed

- **The runtime image no longer sets `SW_DATA_DIR` or `EDITOR_DIST`.** Both restated a value the app
  already derives: `SW_DATA_DIR=/app/data` duplicated `resolve('./data')` against `WORKDIR=/app`, and
  the editor bundle sits next to the compiled server, so `../editor` is computable from
  `import.meta.url` — the pattern the drizzle migrations, imagemap assets and worker entrypoints
  already used. `EDITOR_DIST` remains an optional override for a non-standard layout. The image's
  baked environment drops from 9 entries to 7, three of which come from the `node:22` base image.

  `NODE_ENV=production` was reviewed alongside them and deliberately **kept**: seven production
  dependencies read it directly, and `finalhandler`/`express` fall back to `development` when it is
  unset, which sends error stack traces in HTTP responses. The Dockerfile now records why.

### Fixed

- **Sibling worktrees no longer fail the local lint gate.** eslint skipped `.wt/**` for this reason
  already, but agent task worktrees land at `.claude/worktrees/<name>`, which that pattern did not
  cover — linting a primary checkout reported 1398 errors, 1389 of them belonging to another branch's
  worktree. CI was never affected (the directory is git-excluded, so a fresh clone has none of it).

## [0.34.0] — 2026-08-20

### Fixed

- **The Deploy button never stopped saying "changes to deploy".** Its dot came from a project-wide
  `dirty` flag derived from the LOCAL release record — but a remote deploy builds into a temp
  directory and uploads, and never writes one. So a project deployed only over SFTP/FTP/rsync/git had
  no release, ever: seconds after a successful 255-file upload the API still reported
  `status: "unpublished", dirty: true`, and the button stayed green.

  "Are there changes to deploy?" only has an answer relative to a DESTINATION — publishing to Local
  Hosting says nothing about whether the customer's SFTP server is current. Each target now records
  `lastDeployedAt` on a successful deploy, the split button reflects the target it would actually
  deploy to, and each row in the dropdown shows its own state. Recording is best-effort: a bookkeeping
  failure can never turn a successful deploy into a reported failure.

### Changed

- **The page editor's preview has no gutter.** The frameless variant still carried a 1-unit pad, which
  read as a grey ring drawn around the site rather than as chrome — there the preview IS the working
  surface. Measured after the change: the iframe's inset inside its pane is 0 on every side, a click at
  the centre resolves to a real element, and 4px into the corner — the strip the gutter used to eat —
  resolves to an element rather than the body. The framed variant (slot editor, live-preview panel)
  keeps its card gutter, and a test now pins both shapes.

## [0.33.0] — 2026-08-20

### Changed

- **Runtime scripts moved out of the site root into `_assets/_sw/`.** A 254-file site put **21 loose
  `.js` files** beside `index.html`, and a deploy to `/` dropped them straight into the customer's web
  root. They now live under the bundled asset tree, where generated output belongs.

  Three things had to move with them, none of them obvious:

  - **Serving.** A `.js` under `_assets/` is deliberately served DOWNLOAD-ONLY on the cookie-bearing
    app origin, because that tree also holds scripts imported from a cloned site. The platform's own
    runtimes are not that, and they were already served executable from the site root — so they get a
    reserved `_sw/` prefix that imported media (flattened to `_assets/<alias>-<name>`) and textures
    (`_assets/_textures/`) can never reach. Without it every component was a 200 that downloaded
    instead of running: silently dead interactivity, on both published sites and draft previews.
  - **Site search.** The runtime resolves the index against its own `<script src>`, so the move asked
    for `_assets/_sw/search-index.json` and 404'd — the same silent-inert failure this feature already
    shipped with once. It now climbs out of the reserved directory.
  - **Stored visitor data.** The consent and cart runtimes key their `localStorage` on the script's
    own directory. Left alone, the first deploy on the new layout would have re-asked every returning
    visitor for consent and orphaned every saved basket. Both now key on the SITE ROOT, which is
    byte-identical to what older builds wrote.

  Nothing to do on an existing site: the stale root-level scripts are pruned by the same manifest diff
  (SFTP/FTP) or `--delete` (rsync) that removes any other file a build no longer contains.

## [0.32.1] — 2026-08-20

### Fixed

- **The first deploy into an EMPTY remote directory failed; the second succeeded.** A regression from
  0.32.0's parallel directory pass. Firing RECURSIVE `mkdir` at leaf paths concurrently races on the
  shared missing parent — and the losers do not quietly no-op, the library aborts the whole call, so
  the leaf is never created. Measured against a real SFTP server: **8 concurrent recursive mkdirs of
  siblings under one missing parent left 1 of 8 directories in place**, reporting "permission denied"
  rather than anything resembling a race.

  The deploy then died much later on an unrelated-looking `fastPut … no such file or directory`,
  because the failures were swallowed by a bare `.catch(() => {})`. A retry appeared to "fix" it only
  because each attempt created a few more directories.

  Directories are now created SHALLOWEST FIRST, one depth level at a time: within a level every parent
  already exists and no two concurrent calls target the same path, so the pass keeps the parallelism
  and loses the race. A `mkdir` that fails is no longer assumed benign — it is re-checked, retried
  once, and then raised naming the directory, instead of surfacing minutes later as an upload error.

  Verified against the reported target with a genuinely empty remote directory: 255/255 files,
  16.2 MB, 43s, zero errors.

## [0.32.0] — 2026-08-20

### Fixed

- **An SFTP deploy looked hung, then never reported success.** Two causes, both measured against a
  real target:

  1. **The remote directory tree was created in silence.** Every leaf directory is made before the
     first file moves, and that pass emitted no progress at all — so the UI sat on "Uploading 0/254"
     for the whole of it. On a target where one round trip costs ~1s (measured: 3.3s to connect, 2.0s
     to read one manifest file), a 106-directory site froze for well over a minute. The pass now runs
     through the same bounded pool the uploads use and reports `preparing` with its own counter, so
     the bar advances through it.
  2. **A silent stream got reaped.** A reverse proxy drops an idle connection (nginx's
     `proxy_read_timeout` defaults to 60s) and **the server never notices** — the deploy runs to
     completion, the files land, the manifest is written, and the browser sits on the last frame it
     saw. That is why the deploy "never finished" while the site was in fact up to date: the remote
     manifest already matched 253 of 254 files. The stream now emits a keepalive comment every 15s
     while idle.

  Verified end to end with a full deploy (nothing skipped) to a throwaway SFTP server: 60 `preparing`
  frames counting 0→59/59, 66 per-file frames, a `done` frame, longest silence 0.3s.

### Added

- **rsync: a "Delete remote files not in the build" toggle**, on by default. Pruning is most of what
  makes a mirror a mirror — without it a renamed page leaves its old URL live forever — but it is
  wrong when the remote directory also holds files SiteWright does not manage. `.well-known/` stays
  protected either way.
- **rsync accepts a root (`/`) remote directory.** It was refused outright, which made rsync unusable
  for every account already chrooted to its own web root — the common shared-hosting shape, where `/`
  IS the site, and where the SFTP transport has always been happy. The hazard was never the path but
  the COMBINATION with pruning, so that is what the guard now names: root + prune needs an explicit
  acknowledgement, and the target form warns where the choice is made instead of failing the save.

## [0.31.1] — 2026-08-20

### Fixed

- **"Download .zip" was unreachable without a deploy target** — the one case it exists for. The
  Deploy control collapsed to a single button when a project had no targets, and the ▾ menu is the
  only route to the download, so the manual deployment path was hidden from exactly the projects that
  have no automated one. Both the route and this component's own docstring already said the opposite:
  the route builds a fresh archive precisely when there is no retained build, and the component
  documents "an always-on split button". The button is now always split.
- **The download was a dead link until the first publish.** The archive is the site AS PUBLISHED, so
  the route answers `409` until a release exists — as a bare `<a>` that opened a browser tab of raw
  JSON. It is now disabled with the reason in its tooltip.
- With no targets the menu no longer shows a "Deploy to…" heading and a divider above an empty list.

## [0.31.0] — 2026-08-20

### Fixed

- **A large project could not be exported, downloaded, or restored.** Four size ceilings, set in four
  different files, all sat below what a real large project reaches — and two of them were not policy
  at all, they were the only thing standing between an archive and an out-of-memory kill.

  Measured on the reference project (1,085 pages · 7,907 media assets · 2.9 GB of media · a 1.25 GB
  built site):

  | Endpoint | Was | Now |
  | --- | --- | --- |
  | `GET /projects/:id/export.zip` | 500 MiB → **413 after 66 s** | 1.65 GB, `200`, 177 s |
  | `GET /projects/:id/publish/archive` | 100 MiB → refused | 1,096 MB, `200`, 59 s |
  | `POST /projects/import/zip` | 200 MiB upload · 600 MiB media | 1.65 GB restored in 18 s |

  Verified end to end under a hard **768 MiB** cgroup limit — peak resident 624 MiB for the export and
  604 MiB for the site archive — and the restored project came back with all 1,085 pages and 7,859
  media records intact.

  Raising the numbers was only part of it. Two paths held whole archives in memory, so their caps were
  load-bearing:

  - `archiveSite` read every built file and returned one Buffer. It now streams to a temp file, exactly
    as the project export already did, and the route sends a read stream.
  - The import buffered the upload (`file.toBuffer()`) and needed a second copy to parse it. The upload
    now streams to disk and the archive is read through its central directory one entry at a time, so
    an import is bounded by its largest single FILE rather than by the whole archive.

  The three ceilings that form a round trip are now ONE constant: a backup you can take and cannot
  restore is not a backup, and three numbers in three files is how that happened. A new disk-headroom
  check refuses up front with a `507` naming the shortfall, instead of an `ENOSPC` part-way through a
  multi-gigabyte write.

  The export bundle's per-section caps rose too (pages 2,000 → 10,000; media 20,000 → 100,000). These
  bound an in-memory object graph rather than a stream, so they are sized from measurement: the
  reference project's entire content bundle is 6.7 MB — media BYTES stream, media RECORDS do not — and
  it was already sitting at 54% of the old page cap.

### Changed

- An import now **refuses an archive that declares a traversal entry name** instead of skipping that
  one entry and restoring the rest. SiteWright's own export only ever writes `media/<assetId>/<rel>`,
  so such a name is evidence of tampering, not of an unusual project.
- The remote deploy manifest cap rose from 8 MiB to 64 MiB. It is read to decide what to upload
  INCREMENTALLY, and an unreadable manifest silently degrades to re-uploading everything — on a
  1.25 GB site, the difference between seconds and an hour.

## [0.30.0] — 2026-08-20

### Added

- **`size=` on `{{sw-json-data}}` — an island can finally size the images it carries.** `fields=` can
  only PICK a field, never transform it, so an island carried a page's `image` exactly as stored, with
  no size — and the build published that bare URL at the default variant. A script painting cards from
  the island then downloaded the largest one: measured on a 488-post archive, **132 KB per card** for a
  400px slot, beside server-rendered cards using a proper srcset. The images loaded, so nothing
  reported it.

  `{{sw-json-data … size="sm"}}` stamps the variant onto every media URL in the payload. That is all it
  takes, because both surfaces already understand the query: preview serves `?size=` dynamically, and
  publish rewrites it to a static `-sm.webp` name AND registers that variant for materialization —
  exactly what `{{sw-image}}` does. A URL that already carries a query is left alone, and an unknown
  token is refused with a visible comment rather than emitting a URL nothing will produce.

## [0.29.0] — 2026-08-20

### Added

- **`full=` on a folder data file — two URLs per image, because one size cannot be both.** A gallery
  needs a small tile and a full-screen photo from the same listing, and a single variant forces the
  author to pick which one to get wrong: a soft lightbox, or a grid that ships full-size photos to
  render them at 350px. `{ path: 'gallery.json', folder: 'gallery', size: 'sm', full: 'lg' }` gives
  each row `url` for the tile and `full` for what the viewer opens. Both are materialized into the
  export — an unregistered `full` is a gallery whose tiles render and whose lightbox 404s.

  Measured on a 3,384-image folder: `sm` tiles total 19 MB where `md` is 58 MB, and the `lg` a viewer
  wants is 133 MB — fetched one photo at a time, only for photos someone opens.

### Fixed

- **A dataset data file named media the export did not contain** — the same defect just fixed for
  folder sources, wearing a different hat. A dataset row carries asset URLs exactly as a folder listing
  does: a product's `image`, a download's `file`, an `<img src>` inside a rich-text cell. Those kept the
  CMS `/media/…` form, which is a live route on platform hosting and absent from an exported site,
  and the variant was never materialized because nothing rendered it.

  Every `/media/…` URL anywhere in a row — nested, in arrays, embedded in markup — is now rewritten to
  its published `_assets/` path and registered for materialization. A non-image asset references its
  ORIGINAL rather than a thumbnail that does not exist for it. The rewrite is decided by a lookup
  against the project's own media, so prose mentioning a path that isn't an asset is left alone.

  `size=` now applies to both source kinds rather than folders only.

- **A lightbox ignored tiles appended after page load** — the pairing defect to the JSON data
  features: a "load more" over an island or a `data/*.json` file appends tiles long after
  `DOMContentLoaded`, but the runtime bound its items ONCE at init, so an appended tile was dead —
  clicking it followed the href and left the page. A gallery now watches its roots and re-binds, and
  an appended tile opens the viewer at itself with the thumbnail strip covering the whole grown set.

  Two failures came with it, both measured on a 3,384-image gallery. The rebuild replaces every anchor
  with a clone, which is itself a mutation — a connected observer re-triggers on its own work, and one
  "load more" produced 37 rebuilds. And each viewer instance builds its own overlay with no `destroy()`,
  so those rebuilds stacked 37 overlays and a click opened whichever bound last, showing the first
  image instead of the tile clicked. A gallery now owns exactly one viewer and retires its previous
  one, without touching the other galleries on the page.

## [0.28.0] — 2026-08-20

### Added

- **`fields=` on `{{sw-json-data}}`** — narrows each row before the island is measured, which is what
  makes a page listing fit in one at all. A page-tree child carries its whole `data` object, so the 488
  posts behind a news archive serialize to 1.25 MB raw — five times the cap — while the four fields the
  cards actually render are a tenth of that. Comma-separated, and DOTTED paths keep their shape:
  `fields="title,path,image,data.date"` emits `{title, path, image, data:{date}}`, the same structure
  the template reads, rather than a re-keyed flat object. A trailing `:N` caps a string field —
  `description:130` carries exactly what a 130-character card renders, which is the difference between
  a real 488-post archive being refused at 250 KB and fitting at 176 KB.

  Without it the only way to render such a list client-side is to store a second, slimmer copy of it in
  the database — a value kept in the DB because the template cannot express it, which is a bug report
  rather than a design.

### Fixed

- **A folder data file named images the export did not contain.** It emitted the CMS URL
  (`/media/<project>/<id>-<name>`), which is a live route on platform hosting and does not exist on a
  site exported to the owner's own server — that bundles media into a flat `_assets/` directory and
  produces only REFERENCED variants. So the URLs 404'd there AND the files were never written: two
  failures that both hide behind a working platform-hosted preview. A folder source now emits published
  `_assets/` paths and registers each image for materialization at the declared `size` (default `md`),
  which required moving the emission ahead of the thumbnail step so those references are collected in
  time. Net effect on a real export is nothing new — the paginated pages this replaces already
  referenced every image — minus the pages themselves.

- **Data files 404'd on the draft preview.** The publish route serves them; the preview route consults
  a SEPARATE allowlist first (`isPreviewAssetPath`) and treated `data/gallery.json` as a page request,
  so the file was written, was servable, and never got the chance. That module exists because this has
  now happened three times — `site.webmanifest` and the search index each shipped 404ing on the draft
  preview alone, because local hosting has no allowlist and hid it. The integration test covered the
  published route; the preview route did not have one.

## [0.27.0] — 2026-08-20

### Added

- **Hand structured data to a script — two ways, for two different problems.** A page that wants to
  filter, sort or paginate a list in the browser had no way to get the data there: a template may not
  interpolate inside a `<script>` body at all (a value could close the tag), so the only route was to
  render one more page per window. A gallery of 3,400 photographs cost 24 near-identical pages, and the
  page count is a hand-maintained number that drifts the moment the data changes — removing duplicates
  from one real gallery left two of its pages rendering nothing.

  `{{sw-json-data value id="tiles"}}` emits an inert on-page island —
  `<script type="application/json" id="tiles">…</script>` — read with
  `JSON.parse(document.getElementById('tiles').textContent)`. The helper emits the whole element,
  which is what keeps the "no interpolation inside a script" rule intact, and escapes the payload so
  `</script>`, `<!--` and U+2028/9 are unrepresentable in the output.

  `website.dataFiles` emits a `.json` at `data/<name>.json` at publish — from a dataset (published
  entries only, optionally narrowed with `fields`) or from a media folder. The `data/` prefix is load-
  bearing: `.json` is not a servable root extension, precisely so the build manifest `release.json`
  stays unreachable, and an integration test through a real publish asserts both. An island is inlined in the HTML and
  re-sent on every view; a file ships once, is cached, and can be fetched lazily. Use the island for one
  page's own list or a widget's config, the file for a list too large to inline or one several pages
  share. Real pages remain the right answer whenever each item needs its own URL — search, SEO and deep
  links all work on pages and none of them see a data island.

  Both REFUSE rather than emit something subtly wrong, and say why: the island turns down a whole
  ambient namespace (`website` carries the form endpoint the platform deliberately keeps out of markup;
  `pages` is the self-referential tree whose own `JSON.stringify` has thrown in production), a value
  carrying a credential-shaped key, anything unserializable, and anything over 256 KB. A data file that
  is over 4 MB, has a duplicate path, or whose source resolved to nothing reports on the publish result
  rather than shipping an empty list in silence.

### Fixed

- **One script-safe JSON serializer instead of three.** The same `</script>` escaping existed in three
  copies (the JSON-LD head, the image-map embed, and now this) — the shape that lets one copy drift and
  quietly lose an escape. They now share `jsonForScript`, which also escapes U+2028/U+2029: both are
  legal inside a JSON string and are line terminators in JavaScript source, so a payload carrying one
  parsed fine and broke the moment the same text was read as JS.

## [0.26.0] — 2026-08-19

### Added

- **An image editor.** A new Library studio: drop a photo in, pick one from the library, or open
  straight onto one from the File Manager's new **Edit image** button. Quarter-turn rotation and a
  draggable, resizable crop rectangle; exports as WebP by download or into the library. Opened from
  the File Manager it can **Save** (replace the stored original — the id, stored name and URL do not
  change, so every reference keeps working and the correction travels with an export), **Save as** a
  new asset, or **Download**. An overwrite refreshes the preview underneath, because an in-place save
  changes no URL and the author would otherwise be looking at a cached copy of the old picture.

  Underneath it, `POST /projects/:id/media/:id/transform` generalises the rotate-only route into
  rotate *and* crop, in place or into a new asset. Agents get the same thing as `transform_image`.
  **Rotation applies before the crop**, because a crop box is drawn in the coordinates of the image
  the author is looking at — cropping first would cut a different region for every turn.

- **The mini-shop's order channel takes an EMAIL ADDRESS and collects the fields you define.** It used
  to point at a hand-picked Form while the cart rendered a fixed name/email/phone/note and ignored
  that form's own fields — so it could not ask for a delivery address or a PO number, and any
  required field the cart did not send rejected every order with the buyer seeing only "Sorry,
  something went wrong". Now the fields are declared on the channel and the platform provisions the
  Form behind it from that same config, so the two cannot disagree. A channel can also require a
  **captcha**, exactly as a contact form can. The provisioned form is listed read-only in the Forms
  tab so orders stay findable in the inbox.

- **A WhatsApp target for contact forms.** The filled form compiles into a `wa.me` message, labelled
  with what the visitor actually saw (the field's label, or a checkbox group's legend). Nothing is
  posted, stored or emailed and delivery is not confirmable — the editor says so next to the field
  rather than leaving an author to discover it from an empty inbox. Off by default, behind the
  instance-level delivery-mode allowlist.

- **The platform AI assistant can be restricted to staff.** The instance config spends the operator's
  own API key, and an agency handing a client a login was handing them that budget. `audience` is
  `all` (unchanged, the default) or `staff` — users holding a platform role. A project that wants its
  clients to have an assistant configures its own key, which is billed to that project and is never
  gated. Staff working on a project with both configured get a **Project / System switch** in the
  chat.

- **An `xs` (150px) thumbnail rung.** The smallest was 500px — over three times what a list icon, an
  avatar or a picker tile actually paints, on every one of them.

### Changed

- **The pages tab**: search moved inline with the actions at 160px, lost its focus ring, and shows a
  per-language page count in the placeholder instead of an "x of y" readout. The empty-result tile is
  filled rather than bare text.
- **The page editor** can edit a page's template in place (stacked over the editor) instead of only
  offering to fork it, and its preview now follows changes to the shared code it renders through —
  critical CSS, the skeleton, templates, snippets, datasets — driven off the project change-stream,
  so it also holds for a write from another tab or an agent. Its preview also lost the frosted card
  frame that read as a grey ring drawn around the site.
- **At-rest editing affordances paint at 0.2 opacity**, with full strength following the pointer. On a
  densely-authored page every paragraph and link is a region, so at full strength they were a
  wireframe over the design.
- **Thumbnails enlarge on hover** across the admin, and Corporate Identity logo/icon fields get a
  white plate and `contain` — that artwork is usually transparent with dark ink.
- **Back-to-top stays visible at the bottom of the page.** It used to slide away within 80px of the
  end, taking it out from under the pointer exactly where a visitor who has finished reading reaches
  for it.
- **Preview share-link rows are clickable**, with an explicit open-in-new-tab action.
- **The connect-an-agent guide stops telling people to install `@sitewright/cli`** — that package was
  never published. `/mcp` is the whole integration surface and authenticates a local agent exactly
  like a hosted one.

### Fixed

- **The staff-only AI restriction was bypassable.** The gate sat inside the instance-config branch
  with the env-configured agent tried after it — and a refusal is also a `null`, so a blocked client
  fell through to an ungated `SW_AI_API_KEY`. Both sources now resolve behind one gate.
- **Drag-and-drop image import was blocked by the editor's own CSP** (`img-src` had no `blob:`), so a
  dropped file could never be read. Every unit test passed against it: jsdom enforces no CSP.
- **A refused screenshot now says why.** When the memory ledger declined a capture, the tool answered
  "unavailable on this server" and appended the whole page HTML — a wrong diagnosis for a transient
  refusal, buried under ~300 KB that overran the output limit, so the caller saw a size error instead
  of "out of memory, retry".
- The image editor's **Download** did nothing in Firefox (the anchor was never in the document), and
  **Save as** with no edits silently re-encoded a lossless original as lossy WebP.
- The right-click **Move to** flyout could be painted over by the sidebar rails and could run off the
  right edge of the viewport; it now flips and clamps, and opens on hover on a desktop pointer.
- The File Manager title bar shows the library total, and the pages-search placeholder no longer
  clips its own page count.

### Removed

- **The shop order channel's `formId`.** A stored channel that still carries one is dropped on read
  rather than failing the whole settings document — the cost is one checkout button, which the
  operator re-adds with an address; every order already taken is still in the inbox.

## [0.25.0] — 2026-08-19

### Added

- **Rotate a photograph in place.** EXIF orientation only helps when the tag is there, and a real
  library holds photographs whose pixels are sideways and whose tag was stripped by whatever produced
  them — a CMS, an export, a phone messaging app. Nothing in the metadata says so, so nothing could
  correct them automatically and there was no way to correct them by hand either. Measured on one real
  site: 455 images carried a tag and were fixed automatically; about a third of some galleries were
  sideways *without* one.

  `POST /projects/:id/media/:id/rotate` (90/180/270) turns the stored ORIGINAL and drops the cached
  variants. In place is the point — the asset id and stored file name do not change, so every `<img
  src>`, every `{{sw-image}}` binding and every gallery listing keeps working, and the correction
  travels with an export instead of living in a display rule another renderer would ignore.

- **Eight template helpers for shaping data and building strings.** `sw-where` / `sw-sort` /
  `sw-group` / `sw-includes` query a list in the template instead of storing a second copy of it (a
  four-argument `sw-where` takes an operator, and the literal `'now'` makes "upcoming" a live query
  rather than a maintained flag). `sw-concat` / `sw-default` / `sw-join` / `sw-split` build strings —
  Handlebars has no `+`, so without them an author hard-codes what should be built. `sw-split` in
  particular turns a delimited FIELD into a list: a dataset holds a size run or a tag list in one cell
  because that is what an author can type, and nothing could loop it.

- **`{{sw-date}}` named locale formats**, and `description` / `image` on nav items so a dropdown can be
  a menu rather than a list of titles. `nav.hidden` opts a page out of an auto-nav it would otherwise
  join.

- **The draft preview reports the page's real Content-Security-Policy** as
  `Content-Security-Policy-Report-Only`, so an author asking "is my video allowed, is my map allowed?"
  can see the answer in devtools instead of publishing to find out.

### Fixed

- **EXIF-rotated photographs no longer render on their side.** A phone photographed in portrait writes
  LANDSCAPE pixels plus an Orientation tag; browsers apply it, so the stored original looks upright.
  sharp does not unless asked — and drops metadata on encode — so every derived size came out sideways
  *and* without the tag that would have let the browser put it back. The recorded width/height had the
  same fault, giving a portrait photo a landscape intrinsic size (wrong aspect box, CLS on load).

  Every pipeline now auto-orients: the thumbnail encoder, the capped-source re-encode, the LQIP and the
  favicon set. A one-time boot repair corrects what is already stored and drops the stale thumbnails;
  nothing it deletes is anything but derived.

- **The editor preview no longer drops a page's auto-nav.** Publish hands every page a `nav`; the
  preview handed it only to the SLOTS, so a page template that read it rendered that whole section as
  nothing — silently, showing less content than the draft site of the same page.

- **The File Manager no longer loops itself to a blank page.** Entering a folder and clicking back to
  "Assets" raised React's "Maximum update depth exceeded". The row virtualiser averages the row height
  over the rendered window and derives the window from that height — a closed loop, stable only while
  every row is the same height. The file manager's are not (a folder row is an icon and a name, a file
  row a thumbnail over a two-line stack), and once scrolled the window's *position* depends on the
  height too, so it alternated between two values for ever.

- **The publish output cap no longer fails a build silently.** It was 100 MiB, applied to a build that
  had grown past it, and the failure surfaced nowhere — the previous build kept being served with an
  HTTP 200 and progress reporting idle. The cap is now 512 MiB, configurable via `SW_MAX_OUTPUT_MB`,
  and a failed build says so.


## [0.24.0] - 2026-08-18

### Fixed

- **Image encoding no longer leaks the instance, and the 503 that follows tells the truth.** A bulk
  media import locked a 768MB instance out of *every* image write: each encode returned
  `503 temporarily out of capacity` for the rest of the process's life, and only a restart cleared it.

  Measured — three waves of six concurrent 4–6 megapixel encodes: **249 → 272 → 294 → 320 MB anon, and
  90 seconds of idle returned exactly 0 MB.** Ordinary web-sized images are cheaper but equally one-way
  (~200 KB retained each). It is not the V8 heap: the ceiling is applied correctly and libvips' own
  cache is already disabled below 1 GiB. It is glibc arena memory that libvips frees and the allocator
  never hands back — which `docker-entrypoint.sh` already documented from an earlier pass ("the memory
  survives a forced V8 gc()"). `MALLOC_ARENA_MAX=2` halved the multiplier without stopping the climb.

  The runtime image now preloads **jemalloc**, which returns the pages. Re-measured on a 768MB slot:
  the same burst peaks at 297 MB and falls back to **261 MB** after idle, and **240 real images at
  concurrency 3 move 262 → 270 MB and stay flat** from the 60th image on, with zero refusals. The
  workload plateaus instead of climbing, which is what decides whether a multi-thousand-image
  migration can finish.

  ★ The refusal itself carried **no `Retry-After`** — its only headers were `x-ratelimit-*`, describing
  a *different* limiter that was not the one refusing and still had 19 requests available. A correct
  client retries that forever. The 503 now carries an interval, and once refusals have run unbroken for
  a minute it stops describing itself as transient.

  ★ And nothing was ever **logged**: `admitMemory` runs outside the `buildApp` closure and had no
  logger, so an instance could refuse every image write for hours leaving only generic
  `{"statusCode":503}` completion lines. Refusals now log at `warn` with the headroom figures, at
  `error` once sustained, and `GET /health` reports
  `memory.{limitMB,usedMB,reservedMB,availableMB,admissionFailingForMs}` so this is diagnosable
  without `docker exec`. `ok` is unchanged, so existing probes keep working.


### Changed

- **The file manager renders only the rows on screen, and its thumbnails ask for the SMALL size.**
  Measured on a deployed instance with 3,000 assets in one folder: it mounted 75,686 DOM nodes and 3,000
  `<img>` elements, with ~334ms per search keystroke — 1.8× worse than the pages list was before it was
  virtualised. The same library now mounts **1,435 nodes / 26 rows**, and a search keystroke lands in
  **14ms**. The API side was never the problem (0.84 MB in 42ms) and is unchanged.

  ★ Every thumbnail was the largest file the platform makes. A bare media URL serves the `xl` rung —
  **2400px wide** — and the browser painted those into a 32px list icon and a 96px grid tile. Measured on
  a photo-like source, `sm` is 36 KB against `xl`'s 2,120 KB, and each first request is also an on-demand
  encode on the server, so the cost landed twice.

  Filing assets into folders hid the problem (30 folders of 100 rendered ~1,200 nodes) but never fixed
  it: search spans every folder, so one broad query put the whole library back on screen regardless.

- **Media ingress rides the AGENT LANE.** `rlAgent` exists so an API key — the agent-fleet lane — gets
  600/min on the hot-loop routes, because a lower cap there "would just move the wall inward and surface
  as a TOOL failure instead of a clean, retry-able 429". Every authoring route opted in; the three routes
  by which media ENTERS a project did not. Their caps (30, 20, 30) came from the blanket Phase-F
  rate-limit sweep, where they are shared tiers — 28 other routes carry the same number and nothing about
  images went into choosing them. So an agent could write 600 pages a minute and import 20 images.

  ★ MEASURED on a 768 MB container, 120 concurrent 1600×1067 uploads: **30 stored, 90 refused with 429,
  in 0.6 s**, at a 327 MB peak with ZERO memory-reclaim events — the per-minute counter was the only
  thing that stopped it, and the resource it stands in for was a third spent. After: **120/120 in 2.2 s**,
  and 600/600 at concurrency 16 in 11.4 s, still zero refusals. With realistic 7.6 MB photos the gates
  hold too — all stored, no 503s, no OOM kill, ~330 MB of anonymous heap (the rest of the cgroup peak is
  reclaimable page cache from writing the files). A site clone importing 2,000–3,400 images goes from
  ~100–170 minutes of pure rate-limit floor to ~5–8 minutes of real work.

  Browser sessions are unchanged at 30/20/30, and the unauthenticated ticket-redemption route keeps its
  own 60. What actually bounds this work is untouched: the optimize gate (3 concurrent, per-tenant fair),
  the memory ledger (refusing with a retryable 503), the 15 MB image cap, and the large-import gate.

  ★ Note a key's FIRST call still rides the base cap: the ceiling is picked in an `onRequest` hook,
  before authentication, so it can only lift for a key some earlier request already verified.

- **A multi-file drop no longer loses the batch to one refusal.** The File Manager uploaded a drop with a
  bare loop and no per-file catch, so the FIRST failure ended it and every remaining file was never
  attempted. Measured against a real instance: dropping 60 files stored 30, aborted at #31 with HTTP 429,
  and reported one banner reading "rate limit exceeded — slow down" — no count, no names, and a library
  holding half the photos with nothing to say which half. Now each file gets its own attempt, a transient
  refusal (429 with the server's `retry-after`, or the memory ledger's retryable 503) is waited out and
  re-sent, a long drop shows its progress ("uploading 42 of 200…", and says so when it is waiting), and
  anything that did not land is named. The Unused Files bulk delete already worked this way.

  The BROWSER cap on uploads rises to **500/min** to match: the editor uploads a drop sequentially, so a
  session never has more than one upload in flight — a per-minute counter caps throughput without capping
  the concurrency that is the only thing costing the server anything. Measured after: a 200-file drop
  lands in 3.3 s with no refusal at all.

### Fixed

- **★ A virtualised list inside a side panel could not be scrolled past its first window.** Scroll events
  do not bubble, so the virtualiser's window-level `scroll` listener never fired for a scroll inside a
  container: the window froze at its initial range and scrolling the panel revealed the reserved blank
  space where the later rows should have been. This hit the **dataset entries list**, which has lived in
  the Data panel since virtualisation shipped — measured, its first rendered row never changed however
  far the panel scrolled. The listener now captures, and both panel-scrolled lists have an E2E case that
  scrolls the panel and asserts the window moved. (The pages list is page-scrolled and was unaffected.)
- **The grid re-measures its column count on resize.** It is responsive (2 / 4 / 6 across) and a width
  change alters how many tiles share a row — but a resize that leaves the row height and scroll offset
  alone produces the same range, so the state that owns the measurement never re-ran. The column count
  would stay at the old value and every tile after a spacer would land in the wrong column.
- Row virtualisation also sizes its window from the element that actually scrolls rather than always the
  viewport, so a panel shorter than the display no longer renders more rows than it can show.

## [0.23.0] — 2026-08-17

### Added

- **List windowing helpers — `{{sw-slice}}`, `{{sw-limit}}`, `{{sw-offset}}`, `{{sw-paginate}}`,
  `{{sw-length}}`.** `{{#each}}` was all-or-nothing, which made a paginated archive inexpressible: a news
  section with hundreds of posts had no way to render "posts 26–50" on page 2. Each returns a windowed
  list, so they compose in subexpression position and keep everything `{{#each}}` already does, including
  the dataset-entry flattening. `(sw-paginate list pageNo perPage)` is 1-based paging — one template
  serves every page of an archive, differing only by a `page.data.page_no`. A **missing** count leaves
  the list intact rather than emptying it: an over-long list is visibly wrong, an empty one reads as
  "nothing here".
- **Arithmetic — `{{sw-add}}`, `{{sw-sub}}`, `{{sw-mul}}`, `{{sw-div}}`, `{{sw-mod}}`, `{{sw-round}}`,
  `{{sw-ceil}}`, `{{sw-floor}}`, `{{sw-min}}`, `{{sw-max}}`.** The engine had none, and said so in its own
  docs; `{{sw-stagger}}` shipped because one multiplication was needed badly enough to become a
  purpose-built helper. Numeric strings count (a `page.data` value is usually text), anything else counts
  as 0, and the result is always a **finite** number — dividing by zero and overflow both give 0, never a
  `NaN` that would sit invisibly inside an attribute.
- **Numeric comparison — `{{sw-lt}}`, `{{sw-gt}}`, `{{sw-lte}}`, `{{sw-gte}}`.** Deliberately number-only:
  a non-numeric operand is false rather than falling back to string order, where `"10" < "9"` is true.
  These are what make a conditional prev/next link possible; `eq`/`ne` remain the equality pair.

### Changed

- **`page.children` is now bounded by SIZE, not by a count.** The 500-child cap was a ceiling on a whole
  feature — a real news section listed 500 of its 831 posts, so every archive page past the 50th rendered
  empty. The listing is now bounded by its serialized size (2 MiB, with a 2000-child backstop), which is
  the thing that actually protects the render payload: each child carries its own `page.data`, so 500 lean
  children were ~180 KB and truncated for no reason while 500 heavy ones were ~25 MB and waved through.
  A truncated listing is still never silent (`release.childrenTruncated`, `{{page.childrenTotal}}`), and a
  child larger than the whole budget is still listed rather than leaving the page empty.
- The save-time unknown-helper error now names the real arithmetic helpers instead of stating that none
  exist, and the agent instructions, the MCP `templates` guide and the editor's Template reference carry
  the paginated-archive recipe — including the `pages.<slug>._attributes.children` hop an archive page
  needs to list a *different* page's posts.

### Fixed

- **The cross-page `pages` context is now bounded while it is BUILT, not after.** A node cap is not a
  payload cap: every referenced node may carry a child listing, so they multiply. One page naming 50
  other pages' children built a 68 MB render context, and at 500 the payload guard that exists to reject
  exactly this (`JSON.stringify(...).length > 4 MiB`) threw `RangeError: Invalid string length` — it
  could not even measure what it was there to refuse, having already been handed the finished structure.
  The listings now share one budget across the walk, so the same fan-out builds 5.5 MB; that is still
  over the 4 MiB ceiling, so an oversized context keeps failing loudly instead of being trimmed to fit.

## [0.22.0] — 2026-08-17

### Added

- **A context menu on every page row** — right-click, long-press (touch) or Shift+F10 / the ContextMenu
  key. It carries every action the row already offers plus **Move to ▸ Top of group / Select sibling… /
  Bottom of group**. The row buttons are unchanged; the menu is additive. *Move to* exists because drag
  is a within-viewport gesture: a browser auto-scrolls a held drag at ~200px/s, so moving a page 700
  rows would mean holding the button for about three and a half minutes. Picking a page up holds
  nothing, so the list — including its search box — stays usable while you find the destination.
- **`POST /projects/:projectId/content/:kind/reorder`** — rewrite the sibling `order` of many pages or
  dataset entries in ONE transaction. Reordering used to be one PUT per moved sibling, and a dense
  0..n reindex rewrites everything after the moved item: ~700 PUTs for a single drag in an 831-item
  group, past the content route's own rate limit. Atomic across the batch; records no revisions (a
  reorder is structural, like a bundle import).

### Changed

- **Sibling `order` now spans 0…2^31-1** (was 0…100_000) for pages, nav entries and dataset entries.
  Raising a maximum is a relaxation — every stored value stays valid and nothing needs migrating. A
  move now takes the MIDPOINT between its neighbours, so the ordinary reorder is a single write; the
  group is only re-spaced (via the new endpoint) when a gap genuinely runs out of integers.
- **The pages and dataset-entry lists render only the rows on screen.** An 865-page project rendered
  905 rows / 42,354 DOM nodes; it now renders ~69 / ~2,179, with search dropping from ~194ms to ~26ms
  per keystroke. Lists under 80 rows are unchanged.
- **`{{#each page.children}}` reports truncation** instead of silently dropping past the 500-child cap:
  `release.childrenTruncated` names the page and both counts, and `{{page.childrenTotal}}` binds the
  real number on both render surfaces.
- **The content list endpoint gained `?q=` search**, and `?dataset=` now composes with `?limit`/`?offset`.
- **"Copy page" is now "Duplicate page"**, and the duplicate is placed immediately after its source.
  It used to inherit the source's exact `order` and tie with it, landing adjacent only because
  "About (Copy)" happens to sort after "About" on the title tie-break.
- **The pages list gained a search box**, and the Dataset panel now loads only the SELECTED dataset's
  entries (measured: 1.85 MB fetched on every load of a project with 886 entries).

### Fixed

- **A dataset RENAME no longer appears to empty the collection.** The scoped entry fetch was keyed on
  the dataset's id, but a rename keeps the id and changes the slug — so it asked for a collection that
  no longer existed and returned nothing.
- **Publishing no longer re-minifies the same stylesheet once per page.** A CPU profile put clean-css
  at ~45% of an 800-route build; memoizing it (and the template validator) took that build from
  3,152ms to 275ms with byte-identical output. On a deployed 1,126-route project, publish went from
  6.3s to 1.1s and a preview rebuild after one edit from 6.7s to 1.1s.

## [0.21.0] — 2026-08-15

### Added


- **Site search — full-text, over whole page bodies, with no service to sign up for.** Every publish
  now indexes each page's rendered BODY and writes `search-index.json` + `search-text.json` beside
  `sitemap.xml`; the new `Search` component fetches them on first use and renders a ranked list of
  **pages** — title, description, and a snippet with the match highlighted. Write `{{sw-search}}` and
  you have a working search page; hand-write `[data-sw-part="input"]` + `[data-sw-part="results"]`
  instead when you want to own the layout. Quoted `"exact phrases"` are supported, typing matches by
  prefix as you go, and results are ordered so a page matching **all** your words always beats one
  matching fewer — then by relevance, with the page's title and headings weighted above its body.

  The index is built in the same pass that renders the HTML, so it can never describe a version of
  the site that is not the one being served — there is no separate indexing step to run or forget.
  Shared chrome is deliberately **not** indexed: if the nav and footer were in there, every page
  would match every menu word and the ranking would collapse. `noindex` pages never appear, each
  locale gets its own index (so a German page never returns English results), and two URLs serving
  identical content collapse to one result. Raw-fidelity imports stay out until they are nativized,
  and the release manifest reports how many were skipped so a partly-nativized site never leaves you
  guessing why a page is unfindable.

  Language support is the platform's own `Intl.Segmenter` rather than a per-language word list, so
  Chinese, Japanese, Thai and Khmer — none of which put spaces between words — segment correctly with
  no configuration. Accented letters match loosely by default (`Muller` finds `Müller`); a new
  **Settings → Website** toggle turns that off for languages where accented characters are separate
  letters. Scripts where a mark carries meaning (Thai tone marks, Devanagari matras, Hebrew niqqud)
  are never folded either way.

- **An MCP agent can hand over a file from its own disk.** `import_image` takes a public URL the
  *server* fetches, and the authenticated upload route needs a bearer token the model never sees — so
  a logo the user dropped next to the agent, or an SVG it had just generated, could not get in at
  all. Two ways in now: `create_media_upload` mints a **one-shot upload ticket** the agent PUTs the
  bytes to (up to the full 200 MB local-upload ceiling), and `upload_media` takes a small file
  **inline as base64** in a single tool call, for an agent with no HTTP client. The inline cap is
  256 KB because the limit is the *conversation*, not the server: the model has to emit that base64
  itself.

- **The dataset editor, five changes.** The entry key now reads as the binding you actually paste
  rather than a sentence about it; adding a field starts collapsed instead of occupying the panel;
  a field can be **renamed in place**; field types are sorted; and a filter box above the entry list
  finds a row by name without scrolling. The filter sits inline with the Entries heading — it shipped
  wrapping onto its own row in the narrow Data drawer, costing a line of the very list it filters.

- **Enter copies the callback URL on the OAuth approval screen.** That screen exists for one reason —
  you are mid-flow in a terminal somewhere else and need the URL back there — so the hand is already
  on the keyboard, and reaching for the mouse to press the only button on the page is the wrong shape.

### Changed

- **Memory scales to the container, and overload sheds instead of being OOM-killed.** Measured on a
  1 GiB container, a burst of concurrent screenshots produced `exit 137` — a kernel kill that takes
  down *every* in-flight request, not just the greedy one. The instance now keeps a byte ledger of
  what it has promised, priced from the cgroup limit rather than host RAM, and answers work it cannot
  afford with a **retryable 503** instead of dying. Idle cost fell from **405 MB to 291 MB**: the
  render pool spawns on demand and retires when idle (sized from the limit) rather than pre-warming
  two workers, and the headless browser closes when nothing has used it, releasing the ~256 MB it
  reserves while alive. The entrypoint derives V8's heap ceiling from the container limit — without
  it V8 sizes its old space from *host* RAM and never GCs in time — and caps glibc's malloc arenas,
  which measured **−45%** on twenty concurrent image encodes.

  Large uploads stream to disk instead of through the heap (a 120 MB upload cost +107 MB resident
  before), the unpaginated content list is priced and admitted before a row is read (one call on a
  61-page project peaked 37 MB; three concurrent, 206 MB), and `?limit`/`?offset` give a caller a
  bounded way through a starved instance. Under sustained mixed load on a 1 GiB container the peak is
  now 695 MB with no kill; routine work — the whole E2E suite — peaks at 567 MB and never reaches the
  ceiling at all.

- **The concurrency gates are fair between projects.** They bound memory but said nothing about
  *whose* work got the capacity, so one project's burst could hold every slot and fill the queue
  behind it. Image encoding — which serves public visitors, where a refusal is a broken image — now
  schedules by *order*: a busy project waits behind a quieter neighbour instead of being turned away.
  Measured with a 20-image burst, a neighbour's single thumbnail went from waiting **276 ms to 76 ms**,
  and the busy project's own burst cost nothing extra. Large media imports, whose callers are agents
  that can retry, still refuse outright rather than queue behind a three-minute hold.

- **One authoring ceiling: 256 KB.** `criticalCss`, `head`, `scripts` and JSON string leaves were
  capped at 32–64 KB while page, template, snippet and every chrome slot already allowed 256 KB. The
  low ones were not a considered limit, and a real site had reached **99.6%** of the critical-CSS cap
  — a deadline, not a guardrail. Every field an author types into now shares the same ceiling.

### Fixed

- **The skeleton editor answers the whole preview bridge, not 8 of its 19 messages.** Eleven message
  types rendered their affordance, highlighted on hover, swallowed the click — and did nothing, with
  no error anywhere. Images, controls and regions were all dead inside a chrome slot.

- **A dataset row inside a chrome slot is markable and opens its entry editor.** A footer converted
  to datasets had working datasets, working rows and a source that already looped them — the editor
  simply could not see any of it.

- **The page editor collapses a responsive nav again.** The compiled utility sheet was emitted
  *before* `criticalCss` in the page editor and *after* it everywhere else, so a `hidden lg:flex` nav
  stayed expanded at 390 px in the page editor while collapsing correctly in the draft preview. Not a
  viewport bug — stylesheet order.

- **Editable-region markers track an animating element.** Measured on an element animated by
  transform, a marker drifted **146.7 px** mid-animation and settled **120 px** off, permanently.

- **`{{sw-flag}}` is first-class again.** The 0.20.0 consolidation went past its goal: making a
  *picked* icon name able to be a flag was wanted, deprecating the working helper and rewriting every
  first-party snippet was not.

- **A lazy embed's stand-in is not shimmered into invisibility.** The preview copies an iframe's
  class list onto its placeholder to keep the layout, but the platform's media rule adds `.skeleton`
  and `loading` to lazy iframes — decoration on an iframe, breakage on a static stand-in.

- **A small instance can import media again.** URL import reserved the 200 MB ceiling before
  fetching, regardless of the file's real size, so on a container below roughly 700 MB *every* video
  import was refused — a 2 MB one included — and the refusal blamed contention that did not exist.
  The reservation is now the smaller of the cap and the instance's real headroom.

## [0.20.0] — 2026-08-13

### Added

- **A `page` dataset field — link a row to a page of this site without hand-typing its path.** A
  hand-typed path in a `text` field goes stale the moment the page is renamed, moved under a
  different parent or re-slugged — and it goes stale **silently**: the link still renders, it just
  404s. The new type stores the page **ID**, which survives all three, and the render projection
  swaps it for the page's attributes on the way into a template, so a loop reads what it obviously
  wants: `{{#each dataset.promos}}<a href="{{sw-url target.path}}">{{target.title}}</a>{{/each}}`.
  `.path` is the full route computed from the parent chain, alongside `.title` / `.slug` / `.locale`
  / `.description` / `.image` — deliberately the same names `pages.<slug>._attributes` uses. An id
  that no longer resolves reads as **empty**, never a link to a 404, which is also what makes a
  reference to a draft page correct on publish.

- **The European Union flag.** `{{sw-icon "flag:eu"}}` and `{{sw-icon "flag:eu-circle"}}` — the one
  flag an ordinary site actually reaches for (a GDPR notice, a "ships within the EU" badge, a
  funding strip), and the only way to show it before this was pasting foreign SVG. 254 → 255 flags.

- **Critical CSS is one chord away: `Ctrl/⌘+Alt+C`.** It already lived in Settings → Website, but
  critical CSS is written *while looking at the page it is fixing* — which sits behind the page
  editor, a modal the settings modal cannot open over. It now opens above whatever is on screen, and
  Escape returns you to the editor you were in.

- **Move between chrome slots without leaving the skeleton editor.** Its title is now a picker of the
  five slots, and the preview offers **"Edit &lt;slot&gt;"** on every landmark except the one being
  edited. Either route switches the open editor rather than opening a second one. A site-wide
  `<dialog>` authored in the Bottom slot offers the same affordance while it is open.

### Changed

- **One icon helper: flags moved into `{{sw-icon}}` under the `flag:` prefix.** `{{sw-icon "flag:de"}}`
  / `{{sw-icon "flag:de-circle"}}` sit alongside `brand:github`, so an author picks an icon by name
  without first having to know which library it came from. A flag keeps its own colours, its
  per-shape default size and — alone among icons — an accessible name rather than `aria-hidden`.
  `{{sw-flag "de"}}` still renders (it is written into every site already built with it) but is
  **deprecated**; the reference documents only `sw-icon`. A bare two-letter country code also
  resolves as a last resort, after Phosphor and Lucide both miss, so the documented dynamic switcher
  `{{sw-icon (lookup website.data.locale_flags locale)}}` keeps working against an existing
  `{ en: "gb" }` map with no migration.

- **Editable regions are marked, not modified.** Every affordance in the editor's preview used to be
  CSS on the element itself, and each property overwrote one the site had authored — so turning on
  content mode changed what the page **looked like**: a 2px `border-radius` squared off every
  editable card and pill, a hover `background` replaced (rather than tinted) a coloured card's
  background and was invisible on an image-backed one, and the locate flash overwrote an element's
  shadow and corners for over a second. The at-rest marker, the hover tint, the editing ring and the
  flash now paint in an overlay above the page; the only property left on an edited element is
  `cursor`.

- **The icon picker searches and reads like a picker.** Flags were listed and matched by two-letter
  ISO code, so the grid was a wall of unreadable pairs and searching "Netherlands" returned nothing —
  "nl" being precisely the thing the author does not know. Tiles are labelled by country and matched
  on the name (the code still works, and is in the tooltip). Icon weight is a row of pills like every
  other choice in the picker, tiles keep a constant size however few match, and selecting one gives
  the same ripple as every other control.

- **A reference field is searchable, in both editors.** A native dropdown is fine for five options
  and useless for five hundred, and its own type-ahead matches only the *start* of a label. The entry
  editor's reference picker, the schema editor's target-dataset picker and the new page field all
  filter on a mid-string match of the name, and say `(missing)` when a stored value no longer exists
  rather than looking like an empty field.

- **The TailwindCSS Reference opens from inside the page and slot editors.** Its shortcut was
  suppressed while any modal was open and while the cursor was in a text field — which together
  meant it could not open from the code editor, the one place an author reaches for a class
  reference.

### Fixed

- **An edited `{{sw-image editable="…"}}` now actually changes the picture.** The override was
  landing — `data-sw-src` set `src` correctly — but `{{sw-image}}` emits a responsive image, and
  `src` is the *last* candidate a browser considers: the `srcset`, the blur-up placeholder and (under
  `format=avif`) the `<picture>` sources all still pointed at the previous file. So choosing a new
  photo in the editor appeared to do nothing. An applied override now clears everything describing
  the old image. Also fixes a related flaw where replacing an existing `background-image` cut a
  `data:` URI in half at the semicolon inside its base64 payload.

- **The form editor's fields no longer run into the edges of its panel.**

- **OAuth grant rows are swept, and dynamic client registrations are reaped.** An access token lives
  an hour and every refresh writes a new `api_keys` row *and* a new `oauth_refresh_tokens` row, so
  the rows that grew fastest — per **hour**, not per login — were the ones the maintenance sweep did
  not clean. Separately, `oauth_clients` had a hard 10,000-row cap and no removal path at all, so an
  instance reaching it could never accept a new MCP client again; registrations idle for 30 days with
  nothing pointing at them are now reaped.

- **Machine-minted personal access tokens are reaped after 90 days dead**, and `scripts/fleet-agent.sh`
  revokes its own key when a run exits — a key valid for days after its agent finished is a live
  credential nobody is watching, which a retention window bounds but does not fix.

### Security

- **nanoid pinned to 3.3.18** (GHSA-2v37-7h3g-55p8). It reaches the runtime tree through
  postcss → sanitize-html, not just the toolchain. The advisory's affected range was widened after
  the previous pin, which is why a previously-correct override started failing the audit gate.


## [0.19.0] — 2026-08-13

### Added

- **An `icon` dataset field type — pick from the library instead of typing a name.** Any per-row icon
  (a category tile, a feature card) previously meant a `text` field holding something like
  `beer-bottle:duotone`. It is the one field where a typo is **invisible**: `{{sw-icon}}` renders
  nothing for an unknown name, so the row just looks broken with no clue why. The new type shows the
  whole platform library — Phosphor at every weight, brand logos, country flags — as a picker, and
  stores the same plain name the renderer already understands. The picker itself is the one the image
  map Studio already used, promoted out of it so both surfaces share one control.

### Changed

- **The form editor is a modal, reachable from the page and skeleton editors.** Editing a form meant
  opening the Forms tab, where selecting one replaced the whole list with an editor whose only exit
  was a corner "Cancel". A form is embedded IN a page or a chrome slot, so the place an author wants
  to edit it is where they can see it: **clicking a form on the preview canvas now opens its
  definition** — fields, recipient, delivery mode — in a modal with explicit **Save** and **Discard**,
  over whichever editor you were already in. Discard asks only when something was actually changed.
  The Forms tab opens the same modal over its list instead of swapping the view away.

### Changed

- **A chrome slot's shared strings are now edited in the skeleton editor, and only there.** A slot's
  editable leaves write the SHARED stores — the project translation catalog and `website.data` — so
  the same string is reachable from every page. Editing it from a page read as a page-local change
  while quietly rewriting the whole site. Those leaves are now wired only while their slot is
  focused, which is the skeleton editor.
  Inside a focused slot only keys that can actually persist are offered: `data-sw-translate` and an
  explicit `website.data.<path>`. A **bare** `data-sw-text`/`-html`/`-src` key in a slot resolves to
  nothing (a slot has no `page.data`), so it rendered the authored default forever while looking
  editable — offering an edit that silently discards itself is worse than offering none.

### Fixed

- **The skeleton editor dropped every inline edit.** It offered a content mode that outlined the
  regions and made them editable, then listened for `locate-source` alone — so typing into a slot's
  translation or website-data region changed the preview and saved nothing. Both stores now write
  (debounced, flushed if the editor closes mid-edit), and a failed write raises an alert instead of
  looking like it stuck.

## [0.18.0] — 2026-08-13

### Added

- **`{{sw-image ... editable="key"}}` — an image that is both responsive and replaceable.** Until now
  an author had to choose: a hand-written `<img data-sw-src>` that a client can swap from the preview
  but which ships one uncapped file to every device, or `{{sw-image}}`, which is responsive but
  frozen. The new parameter puts the editable-leaf marker on the `<img>` that helper already emits,
  so the srcset, intrinsic dimensions, blur-up placeholder and lazy-loading all still apply. Like
  every other directive it is kept in the editor render and stripped on publish, so an editable image
  adds nothing to the shipped HTML.

### Fixed

- **The PWA manifest 404'd on the draft preview.** `site.webmanifest` is written to the site root
  beside `robots.txt` and linked from every page's `<head>`, but the preview's static-asset rule
  listed only `css`, `js`, `xml` and `txt` — so the one file that makes a site installable came back
  404 there. Local hosting has no such allowlist and served it correctly, which is why it went
  unnoticed. The rule now lives in its own module with the root files it accepts spelled out.

## [0.17.0] — 2026-08-12

### Added

- **Shop order fields cover the controls a real order needs.** A checkout field was text-only, so a
  shop could not ask "Size?" or "Gift wrap?" — the two most ordinary order questions there are.
  `select`, `radio`, `checkbox`, `number`, `url`, `date` and `time` join the original four, and a
  field with no type declared still means text, so nothing stored changes meaning. Choices for a
  select or radio are written as **comma-separated text** in a `shop.<key>.options` row alongside
  the label, which makes them translatable per locale like every other piece of shop copy. The
  browser enforces `required` natively — an empty required select blocks the submit, and an unticked
  checkbox contributes no line to the order at all.
- **Checkout channels and their order fields can be dragged into order.** Both lists rendered in
  insertion order with no way to change it. Move up / move down buttons drive the same reorder, so
  the feature works from the keyboard rather than pointer-only.

### Changed

- **★ The platform's own translatable strings are now discoverable, and scoped.** The cart, consent,
  theme and system strings had **no UI surface at all** on a single-locale site: the Shop group was
  gated on a project having more than one locale, so an English shop selling in Namibian dollars got
  no row for its currency symbol — and the Shop settings dialog pointed at a row that did not exist.
  These are merchant copy and configuration, not accessibility boilerplate, so a feature's group now
  surfaces whenever that feature is on. The 39 reserved keys also move from flat names to dotted
  scopes (`cart_add` → `cart.add`, plus `consent.*`, `theme.*`, `system.*`) so they group in the
  translations table the way operator keys already do.
  **Stored overrides are migrated automatically** on read, so an existing project keeps every string
  it had customised; the legacy names remain valid input and are lifted to the new ones.
- **The rotating border beam breathes.** Its arc now widens and narrows on a slow second timeline
  independent of the lap, tuned to a 40°→350° sweep every 7s against a 1.8s rotation. The arc, its
  maximum, the breath period and the width are all documented custom properties.

### Fixed

- **★ No published site had a `favicon.ico`, an apple-touch icon or a web app manifest.** The whole
  icon set is derived from the single Corporate-Identity icon, and the code that resolved that icon
  back to a media asset still assumed the old `<id>/<file>` folder layout. Under the current flat
  media scheme it matched nothing and gave up — on every project. Nothing surfaced the loss, because
  the fallback still emits a plain `<link rel="icon">`: the tab kept its icon, and only the phone
  home screen and the installable-app path were actually broken.
- **★ The border beam was painted over by any positioned child.** The ring is drawn in a `::before`
  with no `z-index`, so on a product tile with an add-to-cart button — anything carrying
  `position: relative`, including a ripple effect's own layer — the child stacked above the ring and
  hid it behind the product image. The ring now claims its own layer.
- **★ Scrolling back UP left animated elements permanently invisible.** Reported as "some elements are
  not animated in anymore and stay invisible", and measured exactly that way — come to rest on the
  element, wait, ask whether it is visible. Across 14 configurations: **19 permanently invisible
  before, 0 after.** The regression came in with the flicker fix below (6 stuck before it, 19 after),
  so both directions now have a browser test that would have caught it.
  The reveal observer's only threshold is `0`, so it fires **exactly once** as an element enters — at
  the instant it first touches the root, ratio 0. Entering from the top always lands on that instant,
  because the root's top edge is not inset the way its bottom is; a reveal declined there (the layout
  check that stops the flicker) was therefore declined *forever*, since no second callback ever came.
  Compounding it, the reset observer treated `intersectionRatio === 0` as "gone" — but the ratio is
  also 0 when an element is merely *touching* the edge, so it reset elements at the very moment they
  arrived. Three changes: the reset now keys on `!isIntersecting`; the reveal observer gained a ladder
  of thresholds; and a declined reveal is **re-offered** against the element's layout box on scroll
  instead of being dropped.
  That last one also closes a case older than the flicker fix: `slide-*` translates by 100% of the
  element's own size, so a 1200px `slide-up` centred in an 800px viewport is drawn entirely below the
  fold — the observer never sees it at all, and no threshold could have helped. Those stay queued
  until they are revealed.

- **★ Most button effects, every hover accent and every shape did nothing at all.** Reported against
  the Button effects modal and the Button builder, but the previews were faithful — the defaults
  themselves were inert, on published sites too. Measured as computed style against a no-effect
  control: **13 of 28 effects changed nothing** (lift, glow, ring, bounce, long-shadow, width-expand,
  magnetic, outline-fill, frost, gradient-move, two-tone, ghost-gradient), **all four hover accents**
  left `--sw-btn-fx` at the baseline's secondary, and **all eight shapes** left the radius at the
  baseline's `.7rem` — only `cut` / `skewed` showed anything, through `clip-path`, the one property
  the baseline does not set.
  The axes ship in `@layer sw-effects`, while the platform's `.btn` baseline ships **unlayered** in
  the page's inline `<style>` — and a layered declaration loses to an unlayered one *whatever its
  specificity*, so every axis that touched a property the baseline also sets was discarded. The
  survivors were exactly the effects that animate a `::before` / `::after` or a `@keyframes`: the ones
  with nothing unlayered to lose to. The layer was introduced for the **nav** schemes, whose (0,4,1)
  selectors no author could beat; it took the button axes with it and silently voided the specificity
  contract `base-css.ts` is written around (`.btn:where(…):hover` is deliberately held at (0,2,0) so
  an effect's (0,3,0) rule wins). The `sw-btn-*` axes are now emitted unlayered; the nav schemes stay
  layered, and an author's own rule still outranks them.
- **The Blob nav scheme has never worked.** Its rule was authored, listed in `NAV_EFFECTS`, offered in
  the picker — and never emitted, for anyone who picked it. The `@utility` scanner matched on a bare
  `indexOf('@utility ')`, which found that string inside the *prose* of the comment above the block
  ("nested inside the @utility they get pruned"), read the scheme name as the rest of that sentence,
  and swallowed the rule the comment introduced. A second prose match ate its `@keyframes` on the way
  past. The `@keyframes` scanner had already been hardened against exactly this collision; the
  `@utility` one had not. Both are line-anchored now, and a test asserts every schema-listed scheme
  reaches the stylesheet rather than merely existing in the source.

- **★ Scroll animations flickered on and off at the top edge of the screen.** An element that had
  scrolled just past the top would animate above the edge and back below, repeatedly, for as long as
  you rested there — measured at **136 class changes in 1.5 seconds**.
  IntersectionObserver measures the *transformed* box, so the hidden state was moving the element into
  the very region that triggers it: the element left past the top → the reveal was re-armed → the
  hidden transform shoved it back into view (`fade-up` is 4rem **down**; `slide-up` is a full element
  height **down**) → the reveal fired → the transform came off → it snapped back out → re-armed again.
  The trouble band matched each effect's own translate distance exactly, which is what identified it.
  Both the reveal and the re-arm are now decided on the element's **layout** box — `offsetTop` /
  `offsetHeight`, which transforms do not move — so an animation can no longer feed its own trigger.
  Replay in both scroll directions is unchanged.

### Changed

- **Saving a website slot, critical CSS or a code record no longer closes the editor.** Editing these
  is iterative — save, look at the result, keep going — and closing on every save turned that loop
  into a reopen each time, on the surfaces where the loop is the whole activity. Save (✓ or ⌘/Ctrl+S)
  now commits and leaves you where you were working.
  - Closing **was** the confirmation, so two things replace it: the Save control disables the moment
    the draft matches what is stored, and the header reports the state.
  - It says **"Saved"**, and that is now literally true: **every code editor persists on its own
    Save**, with no second form submission. The nav, button and preloader slots and the website-data
    modal only staged into the settings form, so an author who saved inside the editor and closed the
    tab lost the work — "I saved and it didn't save". They now write through like critical CSS, the
    `<head>`/scripts blocks and the chrome slots already did.
  - **A failed save is no longer indistinguishable from a successful one.** The settings save caught
    its own error and returned nothing, so the editor marked the draft clean and reported "Saved"
    while the toast said it had failed. It now reports whether it persisted, and the editor keeps the
    draft dirty when it did not.
  - **Closing now asks before discarding.** While save-then-close was the only exit, uncommitted work
    could not be lost; leaving the editor open makes an Escape or a backdrop click a way to lose it.
  - A **rejected** save leaves the draft dirty, so a failure can never read as a successful commit.

### Changed

- **One colour picker everywhere.** The Animated Backgrounds and Background Textures studios used the
  browser's native `<input type="color">` — no alpha, no colour spaces, no way to reach the project's
  own brand, and a different control on every operating system. Both now use the platform picker that
  the Corporate Identity settings already had (saturation/value square, hue and alpha sliders, and
  live HEX / RGB / HSL / OKLCH fields), which moved from `views/settings/` to `views/ui/` to say
  plainly that it is shared. Admin settings and the Image Map studio already used it.
  - **It offers the open project's brand colours as one-click swatches**, sourced from context rather
    than prop-drilled: a control three components deep no longer has to be handed a palette to show
    one. With no project open it shows the picker alone, which is the right answer for a screen that
    has no brand to offer. `primary` and `secondary` lead the swatches, since those are what an
    author reaches for.

### Fixed

- **The Animated Backgrounds studio previewed every project in the PLATFORM's brand colours.** A CI
  slot (`primary`, `secondary`, …) resolves to `var(--sw-color-<token>, <fallback>)`, and the editor
  SPA does not define those variables on its own DOM — so the fallback is what the preview actually
  paints, and it was always the platform default. Whatever the project's brand, the studio showed
  indigo and sky: a picture of the wrong site, and the one screen where the colours are the entire
  point. The fallback is now the **open project's** CI palette, falling back per token, with the
  platform defaults reserved for the only case that has nothing to read — no project open. Switching a
  slot to a custom colour now seeds the swatch with the colour the author was just looking at, for the
  same reason. The emitted markup is unchanged: it names tokens, which resolve against the real site.

### Fixed

- **The consent screen could not be scrolled to its buttons on a short viewport.** It centred with
  `align-items:center`, which clips a panel taller than the viewport at *both* ends with nothing to
  scroll to — with a long project list and the permissions fieldset, Approve was what fell off the
  bottom. It now centres by auto margin, which simply scrolls when there is not enough room.

- **★ The maintenance sweeps never ran on an instance that restarted often.** They were scheduled with
  `setInterval` alone, so a deployment restarted more frequently than the hourly interval cancelled the
  timer before it ever fired — development instances, anything redeployed a few times a day, and every
  crash-looping container. The symptom was silence rather than an error, and it applied to all five
  sweeps (expired auth rows, revision retention, spent proof-of-work, the media Recycle Bin, and the
  new derived-storage reapers): housekeeping that only runs on quiet machines does not run on the
  machines with the most to clean. They now also run once shortly after boot, off the boot path so a
  restart is not slowed by a filesystem walk.

### Added

- **The admin panel can be embedded in an iframe, from origins you name.** A new instance setting
  (System settings → Embedding) turns framing on and takes a list of allowed origins —
  `https://portal.example.com`, or `https://*.example.com` for a whole subdomain tree. Off by default:
  without it the panel keeps sending `frame-ancestors 'none'` plus `X-Frame-Options: DENY`. Changes
  apply on save, with no restart.

  Only the admin panel is affected. A locally-hosted client site (`<slug>.<sitesDomain>` or
  `/sites/…`) keeps the strict policy, so allowing your own portal to embed the panel never makes
  every tenant's published site framable as a side effect. While an allowlist is active the panel
  sends `frame-ancestors` **alone** and drops `X-Frame-Options`, which cannot express a list — its
  `ALLOW-FROM` was removed from every browser — so a browser too old for `frame-ancestors` loses
  framing protection. That is the unavoidable cost of the feature, and the settings screen says so.

  An origin is validated against a deliberately narrow grammar, because the value is written straight
  into a CSP header: a header is `;`-separated directives whose sources are separated by spaces, so a
  value carrying either would not be rejected by the browser — it would be read as *more policy*.
  Paths, credentials, other schemes and a bare `*` are refused too.

- **The File Manager can find unused files.** "Search for unused files" lists media nothing in the
  project refers to, with checkboxes and select-all, and moves the selection to the Recycle Bin
  (recoverable for 90 days). The scan is the feature: a false negative costs disk, a false positive
  offers to delete a file that is on a live page — so it searches every page, template, snippet,
  translation, dataset, entry, form and image map, the settings document (logo, icon, OG image,
  critical CSS, project scripts) and the global library, and errs towards "used" when uncertain. The
  modal reports what it searched rather than asking to be trusted. Assets referenced **only by version
  history** are shown but not pre-selected: deleting one breaks a restore rather than a page.
- **A per-project storage reading** (media / build / preview / source references, and how much of it
  is derived). Reporting only. Nothing bounds a single project — the reapers cap how long derived
  output survives, not how large any one site gets — so one large import could add hundreds of
  megabytes with nothing to show for it.

### Changed

- **★ Approving an agent authorization now shows you what to paste instead of redirecting.** The
  consent screen used to bounce the browser straight at the client's callback. That works when the callback is
  reachable from the browser doing the authorizing — and frequently it is not: an agent running in a
  container or sandbox advertises a loopback address that only resolves *inside* it, so the redirect
  landed on a dead page and the only way forward was to dig the code back out of the URL bar. The
  screen now shows the **callback URL** with a **Copy URL** button — that is what Claude Code's manual
  fallback asks for, and it rejects a bare code — with the bare code one click away under *"my client
  asks for just the code"*, since the `sitewright` CLI and some other clients want that instead. The
  redirect is still offered, as an **Open it in this browser** button, for the flows where it works.
  Denial still redirects immediately — there is nothing to hand over, and the client should hear.

  The authorization code's lifetime went from 60 seconds to 10 minutes (the maximum RFC 6749
  recommends) as a direct consequence: a minute is ample machine-to-machine, but not for reading a
  page, copying, switching to a terminal and pasting. The code remains single-use, PKCE-bound and
  redirect-bound; only the window changed.

- **The consent screen looks like your platform.** It was server-rendered with hardcoded indigo, so a
  white-labelled instance dropped back to stock colours the moment an agent asked for authorization.
  It now uses the instance's brand gradient, platform name, logo and — if one is configured — the
  animated background, reusing the *same* shader runtime published sites use rather than a second copy
  of the engine. With a background behind it the whole panel becomes frosted: the palette is the
  admin's to choose and its `auto` slot ranges from near-white to near-black, so no fixed text colour
  would have been legible against every one.

  The project list is sorted alphabetically instead of by membership order, and past five projects
  gains a search box that filters as you type, with **Enter to approve**. Filtering moves the
  selection onto a visible project, so approval can never submit one you can no longer see. Everything
  still works without JavaScript.

- **★ The three derived stores now have a lifecycle.** `sites`, `preview` and `source-refs` had one
  removal path between them (permanent project deletion), so anything ever published, previewed or
  imported grew forever: measured at 1.35 GB on a real instance, almost none of it reachable.
  - **A site build is kept only while a Local Hosting target exists.** It is read by the local
    `/sites/<slug>/` server and by the "download site .zip" archive; a remote deploy builds into a
    temp dir of its own. So a retained build without a local target serves nothing, which is why this
    is not an age test. Measured: 46 build directories, 4 of them served. The build still *happens*
    either way, because "publish to check it builds" is a real workflow — only the retention is
    conditional, and the *sweep* enforces it rather than the publish route: deleting the build the
    instant it is written would punish the ordinary sequence "publish, then turn hosting on". Two
    behaviours are preserved rather than sacrificed to the rule: turning Local Hosting **back** on
    rebuilds a reclaimed site, so it serves without a republish as it always did, and **the archive
    builds on demand** when no build is retained — downloading a zip is most useful precisely when a
    project has no deploy target, since that is the manual deployment path.
  - **Preview builds and source references are reaped after 30 days untouched** (configurable). Both
    are derived: a preview rebuilds on the next open. A directory is aged by its NEWEST CHILD, not its
    own mtime — a rebuild that overwrites files in place does not necessarily touch the directory, so
    ageing by the directory would reap an actively-used project as a month stale.
  - ★ The sweep runs **in-process**. `previewBuiltVersion` is an in-memory map whose check returns
    early on a version match without testing that the directory still exists, so a cron or shell
    reaper would delete a build this process still believes in and previews would 404 silently until
    the content version changed. Dropping that marker is what makes the next request rebuild.
- **The release record moved from the built directory into the database.** `release.json` lived inside
  the build, which made "is the published site out of date?" a hostage to that directory's lifetime —
  reaping the build would have made a remote-only project report that it had never been published. The
  small durable fact is now a row; the large derived bytes are free to delete. A project published
  before this change still reports correctly (the row falls back to the file). The archive download
  now distinguishes "never published" from "the build is no longer on disk — publish again".

### Fixed

- **A parallax layer coming into view painted one frame stale.** The runtime renders on scroll, and an
  IntersectionObserver marks off-screen elements inactive so they neither compute nor hold a GPU layer
  — but the observer only flipped the flag, it never asked for a render. An element that had just come
  into view therefore kept the transform it was frozen at until the next scroll event arrived.
  Continuous scrolling hides this entirely; an anchor jump does not, because `#section` is a single
  scroll. The observer now schedules a render when an element wakes (and still does nothing when one
  leaves — there is nothing to paint).

### Fixed

- **A banner missing its `hidden` attribute no longer ships visible.** The attribute is documented as
  required — the server renders the banner hidden and the runtime reveals it — but forgetting it failed
  in a confusing direction: the banner rendered immediately at the default `bottom-right` position, as
  a card floating over the page that could not be dismissed until JS loaded. That reads as a broken
  component rather than a missing attribute. The render-time marker pass now supplies it. Nothing is
  lost by doing so: the banner stylesheet hides `[hidden]` and the runtime removes the attribute to
  reveal, so a server-visible banner was never the intent, and with no JS there is nothing to dismiss
  it with. Injecting at render rather than rejecting at validation also fixes hand-authored markup,
  imported pages and every page already stored, without touching anyone's source.

### Added

- **`data-sw-parallax-layer="content"` — an in-flow parallax layer.** Every layer in a depth scene is
  `position:absolute`, so a scene whose content lives in a layer has nothing in flow to give it height
  and collapses to zero: the section and everything inside it vanish, with no error. The guide's own
  example put content in a plain layer, which made the trap easy to walk into. A layer marked
  `="content"` sits in normal flow, so it sizes the scene while the decorative layers clip to it — and
  it still drifts, because `transform` does not affect layout. Plain layers are unchanged, so existing
  scenes (whose cover layers rely on an inline `inset:-14%` that only works while absolute) behave
  exactly as before.

### Fixed

- **A parallax `opacity` or `blur` channel was dropped entirely under reduced motion, and without JS.**
  The runtime returns early when `prefers-reduced-motion` is set, so an element whose only styling for
  a property came from a channel rendered at its raw authored value — a background photo dimmed to
  `0.08,0.18` showed at FULL opacity and drowned the copy on top of it. For `translate`/`scale`,
  sitting still IS the correct reduced-motion answer; opacity and blur are appearance, not movement,
  so dropping them does not remove an animation, it renders a different design.

  The first frame of each appearance channel is now baked into the markup at render, so the
  un-animated state is the intended look: with JS the runtime animates on from the same value (no
  flash), and under reduced motion or with no JS the design simply holds still. Declarations are
  prepended, so an author's own `opacity:` still wins.

  This also quietly corrupted the platform's own measurements — screenshots are captured with
  `reducedMotion: 'reduce'`, so `visual_audit`, `compare_to_source`, `fidelity_check` and
  `preview_page` were all judging a page no reduced-motion visitor ever sees.

### Added

- **Stock image search now covers every provider at once, pages, and previews full size.** The
  provider select gained an **All providers** entry and defaults to it: the server fans out to every
  *available* provider concurrently and interleaves the pages round-robin, so the top of the grid is
  a mix rather than one provider's page followed by another's. A provider without a key is skipped
  rather than treated as an error, and one that fails is reported next to the results the others
  returned — a dead upstream no longer 502s the whole search. Each tile still names its own provider,
  which is what an import passes back (ids are unique only *within* a provider, so an import always
  names a concrete one).

  Results are no longer a single fixed page of 20. Each provider is asked for its own page limit
  (Openverse 20 — its anonymous tier rejects more; Unsplash and Pexels 30), and a **Load more**
  button appends the next page instead of replacing what you were already scanning. New hits are
  deduped against what is on screen, because a provider can serve the same rows twice: Openverse's
  anonymous tier returns an identical page 1 and 2 for some queries (reproducible for `mountains`,
  absent for `cats`), which would otherwise append nothing and read as a broken button — when a page
  is all duplicates the picker skips ahead one more.

  Clicking a tile now opens the photo **full size** before you commit to importing it, with its true
  dimensions, licence, a link to the provider page and an Import button. Results carry a new
  `previewUrl` — a mid-size provider rendition, measured at 1024px against a 600px grid thumbnail —
  so the decision is no longer made from a 96px crop.

- **`date`, `time` and `datetime` form field types.** A form field can now capture a day, a clock time,
  or both, alongside the existing text/email/select/radio/checkbox primitives — pick the type in Forms
  and the field renders as a brand-themed picker. They render as a TEXT input carrying the
  DateTimePicker marker rather than a native `type="date"`: on a native date control the browser opens
  its own picker as well, so the visitor gets two stacked calendars. Without JS the field degrades to
  an ordinary text box that still submits, and the submitted value stays opaque text like every other
  field, so nothing downstream (validation, storage, email, the exported `contact.php`) needed to
  change.

  Publish ships the picker runtime only for pages whose form actually has one of these fields. That
  needed care: the picker's marker is emitted *inside* a form at render time, and publish selects
  runtimes by scanning page SOURCES — so a form with a date field would have rendered a marker whose
  script was never linked, leaving a dead text box. `componentTypesInSource` now takes the ids of the
  forms that carry a picker field; called without that context it over-ships one chunk rather than
  breaking the widget. (The preview path scans rendered HTML and already saw the marker.)

### Fixed

- **An imported stock photo was capped at the provider's *web* size, not its full resolution.** The
  Unsplash import asked for the `regular` rendition — 1080px wide, always — so a photo imported for a
  full-bleed hero was soft and had no pixels left for a 2x srcset, while Pexels took `large2x` and
  Openverse the true original: three providers, three different ceilings. Every provider is now asked
  for its full-resolution file (Unsplash `full`, Pexels `original`), and the *storage* bound moved to
  where the other import paths already keep it — 2400px, downscaled and re-encoded to WebP only when
  it actually bites.

  A project's own `website.imageUploadCap` now bounds an import as well: previously an explicit
  caller cap won outright, so a project that deliberately capped its images at 1600px would have been
  overridden to 2400 by an import. Both caps apply and the smaller one wins.

- **An oversized stock photo reported itself as a provider outage.** The 15 MB download cap threw the
  same error as an unreachable upstream, so the author saw "stock provider unavailable — please try
  again" and retried something that could never succeed. Asking providers for full-resolution
  originals makes that limit reachable, so it is now its own failure: a 413 naming the photo's size,
  the limit, and the fact that a different photo is the way out.

## [0.16.0] — 2026-08-09

### Fixed

- **The captcha migration could silently skip a project that was using the instance key.** It decided
  which projects had captcha-enabled forms by running each form through the full `FormSchema` — so a
  form that failed validation for some *unrelated* reason (a recipient that stopped being a legal
  address, a field type retired years ago) read as "no captcha", and that project quietly lost a
  configuration it was actively using, with nothing to say so. The flag is now read on its own, via a
  `formWantsCaptcha` helper that shares its legacy-name handling with the schema's own preprocess.

- **A filtered `{{#each}}` scattered its cards across the editor preview.** The dataset loop marks each
  row for click-to-edit, and a row with no element of its own falls back to an injected
  `<div data-sw-entry>` wrapper. A row that renders *nothing* — every iteration a filter rejects, as in
  `{{#each dataset.products}}{{#if listed}}…{{/if}}{{/each}}` — took that same fallback, so a
  92-product catalogue emitted 80 empty wrappers. In a grid each one is an empty CELL, and the real
  cards ended up strewn across the page at the index of their position in the *unfiltered* dataset.
  The wrapper bought nothing there in any case: an empty row has nothing to click. `markEntry` now
  returns an empty row untouched, restoring the invariant this module exists for — the preview DOM is
  the published DOM plus two attributes, never an extra element. Publish was always correct, which is
  what made it read as a styling bug in the author's own page.
- **The route contract was blind to every secret-storing route.** `contract/http-routes.json` is
  generated from a "production-shaped" app that was built without an encryption key — but per-project
  SMTP, the BYO-agent AI config, deploy targets and now captcha are all registered inside
  `if (opts.encryptionKey)`. **21 routes were unpinned**, including the entire deploy-targets surface
  (`POST /projects/:projectId/deploy-targets/:id/deploy` among them), so the gate could not have
  caught any of them being renamed or dropped — precisely the breakage it exists to prevent. The
  contract app now carries a key; the regenerated file is additions only.

### Changed

- **★ Captcha configuration moved from the instance to the PROJECT, and now covers reCAPTCHA v2 and
  v3 alongside hCaptcha.** A captcha site key is bound to a domain allowlist in the provider's
  dashboard, and a domain belongs to a *site*. One instance-wide key meant every client domain had to
  be added to the agency's single key, every client shared one account's quota, the agency became the
  data controller for all of their captcha traffic, and "export the site and hand it to the client"
  left them holding a key they do not own. Each project now sets its own provider and credentials
  (encrypted at rest, alongside per-project SMTP); a form still just opts in.
  - **The project picks the provider, the form opts in.** reCAPTCHA v2 and v3 issue *different,
    non-interchangeable* keys, so letting each form choose a provider would mean storing several
    credential sets per site to serve a case that barely occurs.
  - **reCAPTCHA v3 is judged on its SCORE, not on `success`.** v3 answers `success: true` for any
    well-formed token — treating that as a pass is the most common way v3 is deployed wrong, and it
    would accept every bot on the internet while looking like it worked. The pass mark is per project.
  - **The editor says plainly that Google's options need consent**, where the choice is made:
    reCAPTCHA sends visitor data to Google, which in the EU generally requires prior consent, so it
    must be gated by the Consent Manager — and a visitor who declines cannot submit at all.
    Proof of work involves no third party and needs none.
  - **A "test credentials" action** asks the provider whether the stored *secret* is one it issued.
    Both vendors distinguish "your secret is wrong" from "that token is wrong", so an author finds out
    before a visitor does — the failure that reached production as `data-sitekey="123"`.
  - **The instance-wide hCaptcha settings are gone.** On first boot after upgrading, an existing
    instance config is handed to exactly the projects that were *using* it — every project holding a
    captcha-enabled form — which preserves current behaviour precisely, without giving any other
    project credentials it never had. The migration is idempotent, never overwrites a config an author
    has already set, carries the encrypted secret across intact, and clears the legacy value only once
    it has been handed on.
  - **The editor warns when a form requires a captcha the project has not configured.** The widget is
    withheld and the endpoint fails closed, which is the safe answer but leaves a visitor stuck on an
    error only the author can fix — and moving credentials to the project made that far more
    reachable, since every fresh or duplicated project starts with none.
  - No stored form needed migrating: the renamed `captcha` flag reads a legacy `hcaptcha: true`
    through the schema itself.


### Fixed

- **`pnpm verify` (and therefore CI) could report "all gates passed" on a failing gate.** The runner
  checked only the child's exit *status*. `spawnSync` defaults to a 1 MB output buffer, and on overflow
  it kills the child and reports the overflow in `error` while leaving `status` at 0 — so a truncated,
  terminated run read as a pass. The bias was perverse: a *noisy* failure was more likely to be
  swallowed than a quiet one, because failures are what print large diffs. That is not hypothetical —
  it is how the state below went unnoticed through several green builds. The buffer is now unbounded
  and a spawn error fails the gate on its own.
- **The API test suite was red on `main` behind that green tick — 19 tests across 10 files.** Found by
  running the suite directly instead of through the gate. None were flakes and all are now green:
  - ★ **`form_filtered` was never cleared when a project was reaped.** It carries a foreign key to
    `projects` and there is no `ON DELETE CASCADE`, so any project whose forms had ever dropped a bot
    hit `SQLITE_CONSTRAINT_FOREIGNKEY` on purge and became **permanently un-purgeable** — the identical
    defect `agent_grants` caused before it. The schema-introspecting drift guard had been naming the
    table all along; nobody could see it.
  - Ten publish/preview tests still asserted the `data-sw-endpoint` attribute that was deliberately
    removed when the form endpoint was taken out of the markup — they were pinning the *opposite* of
    the shipped requirement. They now assert what actually matters: that the address is **absent**, and
    that the encoded runtime blob carries the right base (decoded, not string-matched).
  - Five submission tests predated the interaction gate and posted without interaction evidence, so
    they were silently filtered before reaching the behaviour under test.
  - Four hCaptcha settings fixtures used placeholder site keys that the new UUID validation rejects.
    They now use hCaptcha's documented test key.
  - The committed route inventory was missing five routes added by the spam-protection work.
- **One proof-of-work solve now buys exactly one submission.** The challenge was fully stateless: the
  expiry rode inside the signed salt, nothing was stored, and so a solved challenge stayed valid for its
  whole 30-minute TTL and could be replayed — and sprayed at every other form on the instance, because
  nothing tied it to the form it was minted for. Cost per submission is the entire point of proof of
  work, and "one solve, then half an hour of free posting" is not a weaker version of that guarantee but
  the absence of one. Two things now hold it up: the signature covers the form the challenge was minted
  for, so a solve is `bad-signature` anywhere else; and a verified solution is spent through an atomic
  claim, so reusing it is `replayed`. Claiming happens last, after the work has been checked, so a
  forged or expired solution never reaches the store — writing a row costs an attacker exactly what it
  costs a visitor. The scope is derived from the URL at both ends and never travels on the wire, so the
  payload stays ALTCHA-shaped and the browser runtime needed no change. `pow-replayed` joins the other
  drop reasons in the filtered counts, and spent challenges are swept once their signed TTL passes.
- **A proof-of-work form can now be tested in the preview.** The runtime builds every form URL from
  `window.__swf`, which appends `/preview` in a draft preview, so its solver asked for
  `…/<formId>/preview/challenge` — a route that did not exist. The fetch 404'd, the solver rejected, and
  the form showed its error state and never posted: the one gate an author most wants to rehearse before
  publishing was the one gate the preview could not run. The challenge is served on the preview path too
  and the dry run verifies it, which also surfaces the gate's nastiest failure — `crypto.subtle` does not
  exist outside a secure context, so an instance served over plain HTTP cannot solve at all — to the
  author rather than to a visitor.
- **A slug rename no longer strands the built site.** Media moved with the project and the old media
  directory was dropped, but the published build was left behind under a slug nothing points at any
  more — unreachable, since serving resolves the project's current slug, yet a full unserved copy of a
  customer's site sitting on disk, one per rename, indefinitely. Measured on a real instance: 46
  published directories, 4 of them actually served, and 2 outliving their projects entirely. The stale
  published site and preview build are now removed; both are derived and regenerate on the next
  publish, so the new slug serves a 404 until it is republished rather than silently reviving old bytes
  under a new name. (Permanent project deletion and removing a Local Hosting target already cleaned up.)
- **A placeholder hCaptcha site key is rejected when it is typed, not when a visitor hits the form.** An
  instance was configured with the literal string `123`: it passed a bare `min(1)`, was baked into every
  published form as `data-sitekey="123"`, and produced hCaptcha's own "The sitekey for this hCaptcha is
  incorrect" for every visitor. Input now requires the UUID shape a real key has, with a message naming
  where to find it. The STORED schema stays permissive on purpose — it is parsed with a throwing
  `.parse()` on every read, including the one that fetches the cookie secret at boot, so tightening it
  would not fix a bad key already in a database, it would make the whole instance unreadable because of
  one.

### Added

- **Optional proof-of-work on a form, self-hosted — no third party, no account, no keys.** An
  ALTCHA-compatible challenge, implemented rather than vendored: the interaction gate beside it is ours
  regardless, the widget would be another shipped asset on a deliberately lean publish path, and two
  runtime dependencies on the public form endpoint is the most exposed place to take them. Porting
  ALTCHA's wire format keeps the exit cheap — `altcha-lib` remains a compatible swap. The server
  publishes `sha256(salt + n)` for a secret `n` and an HMAC over it; the browser scans for `n` at
  SUBMIT (not on load — a form nobody fills in must cost nothing), and verification is one hash plus a
  constant-time compare, with no state to keep. **Opt-in per form**, because a few hundred milliseconds
  of a visitor's CPU is not worth spending until the filtered counter says it is. It **requires HTTPS**
  — the browser crypto it uses does not exist outside a secure context — and where it cannot solve, the
  form now shows its error rather than posting a submission the server would silently drop while the
  visitor was shown a thank-you.

- **Interaction gating on every platform-routed form.** The time-trap cannot catch a script that POSTs
  straight to the endpoint with a plausible `_elapsed`, having never rendered the form — such a client
  produces no trusted input events at all. The form runtime (and the cart, which builds its own
  payload) now report how many trusted pointer/keyboard/input events the visitor produced and how many
  distinct fields they touched, and a submission carrying none is filtered like any other trap:
  silently, with the same `{ok:true}`, and counted. Deliberately the weakest possible test — *some*
  trusted input, of any kind. A keyboard-only visitor produces no pointer events, a screen-reader user
  an unusual shape, and browser autofill fills several fields with no keystrokes; any sharper rule
  starts costing real leads, and a lost lead is far more expensive than a spam message that gets
  through. A malformed value is treated as absent rather than rejected, because it is evidence, not a
  credential. Nothing identifying is collected or stored — three integers, never persisted with the
  lead.

## [0.15.0] — 2026-08-09

### Added

- **Filtered submissions are counted, so a quiet form can be told from a filtered one.** The honeypot
  and time-trap answer `{ok:true}` and keep nothing — deliberately, so a bot learns nothing from the
  response — but they told the *operator* nothing either: every other branch of the submit route logs,
  while these two returned 200 and vanished. "We blocked 40 spam attempts" and "we lost 40 real
  enquiries" looked identical, and a client reporting "I filled in your form and never heard back"
  could not be checked at all. Each drop now writes a structured log line and increments a per-form,
  per-reason counter, surfaced as a "N filtered" badge on the Forms tab with the breakdown in its
  tooltip. A COUNT, not the payload: storing what was filtered would move the spam into the database,
  past the per-form storage cap that exists to stop exactly that. The visitor's response is unchanged
  and still indistinguishable from a real submission.




- **`clone_audit` now measures fixed-header clearance, at desktop *and* phone.** The `--sw-header-h`
  token is a hardcoded constant sized for the stock navbar, so it is wrong for essentially every
  imported header — and a census of 45 published sites found it is normally wrong at exactly *one*
  breakpoint, because a single unconditional `:root{--sw-header-h:…}` beats the platform's own
  media-query pair on source order and then applies at every width. Two checks: `header-height-token`
  gates on the token *under*-declaring the measured bar (content behind the header, one honest fix) and
  reports over-declaring without failing, since the strip it paints below the bar is only visible when
  the backgrounds differ; `header-spacer-applies` is advisory and reports the fact an author cannot
  otherwise see — that a `.sw-top-padding` did nothing because a `p-*`/`pt-*`, a custom rule or an
  inline style on the same element beat it on source order (measured on a real page:
  `class="wash sw-top-padding p-4"` computed 16px against a 102.8px token). Screen-reader-only headings
  are excluded from the text-position probe; they sit at the top of nearly every imported page and
  accounted for 5 of 6 candidate findings in the census.

### Changed


- **The form submission endpoint is no longer readable in the published HTML.** It was written straight
  onto the form as `data-sw-endpoint="…/f/<project>/<form>"`, and again inside the cart's
  `data-channels` JSON — a ready-to-POST address a scraper can grep for once and then hit forever,
  without ever loading the page again. The markup now carries only the form's id and the runtime
  assembles the URL from an encoded payload at body end, which holds the parts (base, project, preview
  flag) and no `/f/` path, so decoding it still hands over nothing to post to. `atob` + `JSON.parse`
  only, never `eval` — the published CSP allows no `'unsafe-eval'`, and eval would make it an XSS sink
  besides. This is OBFUSCATION, not a security control: anyone reading the JS can reconstruct the URL.
  It raises the cost for the naive harvester; the real defences are unchanged and server-side (honeypot,
  time-trap, rate limit, captcha, definition-aware validation). Deliberately untouched: `contactPhp`
  posts to a same-origin relative `contact.php` with nothing to harvest and must work in an export with
  no payload at all, and `thirdParty` posts to the author's own external endpoint, which is not ours to
  hide.




- **Muted text across the admin UI moved up one step, in both themes.** The pair used in 286 places
  measured 2.58:1 on the light header and 3.53:1 on the dark one — quiet rather than readable. Page
  paths, section descriptions, keyword labels, inactive tabs, the settings and account icons, drag
  handles and placeholder text all move with it. Measured after: the agent pill 2.58 → 7.35 (light) /
  3.53 → 12.11 (dark), a page row's path 4.55 / 6.85, inactive tabs 7.41 / 8.64, the header icons
  7.37 / 12.01. A pixel-sampling audit of the admin surfaces now reports no text below WCAG AA on any
  of these tokens in either theme.
- **The "Connect an agent" pill has a border** in both themes — all three states do. It floats on the
  frosted header, whose own surface sits close to each state's fill, so an unbordered pill read as
  loose text rather than a control.
- **Project icons in the selector sit on white, in both themes.** A favicon is artwork drawn for a
  white page — most are dark marks on transparency — so tinting the tile hid exactly the logos it was
  framing.
- **The five skeleton slots are one section, not five loose cards.** They are a single concept — the
  chrome rendered around every page — and as separate cards in a two-column grid they interleaved with
  the unrelated sections after them, so the group had a heading but no edges.
- **Logos & images comes before Brand colors** in Corporate Identity.
- **`/preview` says what it is waiting for.** Opening a cold project renders every page, re-encodes
  every referenced image size and compiles the stylesheet before the iframe can show anything, and
  that was a blank shell with a skeleton. A pill at the top centre now names the step — "Processing
  images…", "Rendering pages… 12 of 93" — with a spinner, and disappears at the first paint. The
  build reports its phases through a new non-blocking `GET /projects/:projectId/preview-progress`
  (the URL endpoint the shell already calls blocks for the whole build, so it can never narrate it).

### Fixed



- **Published forms could never submit, on any site served from a subdomain.** The publisher bakes an
  ABSOLUTE submission endpoint into every platform-routed form
  (`https://<platform>/f/<project>/<form>`, absolute whenever a public base URL is configured) while
  emitting `connect-src 'self'` — and a published site is served from `<slug>.<sitesDomain>`, a
  DIFFERENT origin. The browser blocked the submit before it left, so there was no request to log and
  no submission to store: SMTP, CORS, the endpoint and every form definition were correct, and the
  visitor got nothing. Measured on a real instance: 66 forms across every published project, none of
  which could ever send. The policy now carries the origin the publisher itself injected. Also fixes
  hCaptcha, blocked by the same policy (`js.hcaptcha.com` under `script-src 'self' 'unsafe-inline'`),
  which meant a captcha form could not even render its widget — `hcaptcha.com` and `*.hcaptcha.com`
  are allowed for `script`/`frame`/`connect`/`style` when, and only when, the page carries a widget.
  Both widenings are scoped per page, so a page without a form or a captcha stays strict. **Existing
  published sites must be republished to pick the new policy up.**



- **CI went red on an exhaustive test that was too slow to finish.** The Tailwind reference's
  "every declaration has a property and a value" sweep called `expect()` once per declaration —
  ~100k matcher invocations across 31,524 declarations. The bookkeeping, not the checking, took 510ms
  on a 20-core box and blew vitest's 5s default on CI's 2-core runner with every other package's suite
  running beside it. Scanning in plain JS and asserting once takes **7ms** for the same coverage, and
  reports every offender instead of stopping at the first.

- **The responsive device switch snapped in one direction and slid off-centre in the other.** "Large
  desktop" was the only target rendered as a differently-shaped box — `w-full`, in flow — while every
  other device was an absolutely-positioned, `translateX(-50%)`-centred one. Neither `position` nor
  `transform` is interpolable, so the transition had nothing to work with across that boundary.
  Measured on the old component: desktop→mobile produced **no mid-flight frames at all**, and
  mobile→desktop tweened its width while the box slid **795px** to the left — it jumped to the left
  edge the instant the centring transform vanished, then expanded from there. Only fixed→fixed
  switches (tablet↔laptop) ever worked, which is why the existing test passed. Fluid now resolves to
  the host's measured width in pixels, so every device renders the identical shape and every switch is
  a plain px→px tween with the centring transform held constant: measured after, all five switches
  glide with **0px** of centre drift. The E2E samples width *and* centre each frame, on both of the
  directions that involve fluid.


- **Dataset rows were laid out differently in the editor preview than on the published page.** To make
  a row click-to-edit, the dataset-aware `{{#each}}` (and `{{#sw-pick-entry}}`) wrapped every iteration
  in an injected `<div data-sw-entry>`. That wrapper exists only in the preview, so the editor showed a
  layout the live site would never have: `gap` and `grid-template-columns` spaced the wrappers instead
  of the cards, Tailwind's `space-x-*`/`divide-*` (`> * + *`) and every `:nth-child` rule stopped
  matching, and a carousel picked the wrappers as its slides. A loop rendering `<tr>` was worse than
  mis-styled — a `<div>` is not allowed inside a `<table>`, so the parser hoisted it out and the table
  came apart. The markers now go onto the row's own root element(s), located with htmlparser2 and
  spliced in by position (no parse/serialize round-trip, which would have renormalized quoting,
  boolean attributes and entities and reintroduced the same class of divergence). Stripping the two
  attributes from a preview render now reproduces the publish render byte for byte, and a row that has
  no element of its own to carry them — bare text, or text mixed with elements — still gets the
  wrapper, since losing the click affordance entirely would be worse. Click-to-code also got more
  accurate: it no longer has to step past a wrapper that has no counterpart in the source.

- **Fixed backgrounds in the page editor were stuck, not fixed.** The emulation that re-creates
  `background-attachment: fixed` inside the editor's scaled preview identified an already-adopted
  element by its `background-image` — which adoption itself sets to `none`. So the first re-scan (and
  any live page mutates within milliseconds) dropped every adopted element from the tracked list, and
  the clip-path froze at whatever it was measured at during load: measured on a real project, stuck at
  `inset(64px 0px 58.8125px)` through a 288px scroll. Recognising an adopted host by its LAYER fixes
  it. Two more holes closed while in there: the emulation is now REVERSIBLE, so the near-universal
  "no fixed backgrounds under 768px" media query hands the element its own background back instead of
  keeping the desktop treatment at mobile width with a blanked host (the device modes walk into this
  constantly); and a reflow — a late image or webfont settling, a pane drag, a device-mode switch —
  re-measures the clip, which previously only a scroll could do.
- **Self-hosted fonts fell back to a system face in the page-editor preview.** An imported webfont is
  stored as `kind:'file'` (media pulled in by URL is classified by content-type, and a font is neither
  image nor video), and the flat `/media/<slug>/<id>-<name>` route dispatches on that kind — so it
  served the font as `application/octet-stream`, as an attachment, with no CORS headers. The preview
  is a sandboxed opaque origin, where every request is cross-origin, so the font fetch simply failed
  and the text rendered in the fallback family. The published site and the whole-site `/preview` were
  unaffected (they serve their own copies under `_assets/`), which is exactly why it read as "the two
  previews use different fonts". A font is now served as a font whether it is stored as `kind:'font'`
  or as a file with a font extension.
- **Signing an MCP agent in while logged out reloaded the login screen until the rate limiter stopped
  it.** `/oauth/authorize` bounces an unauthenticated agent to `/?next=…`; the editor followed that
  return URL without checking there was now a session, got bounced straight back, and the two chased
  each other — measured at 31 navigations in 6 seconds. The login screen now simply stays up, with
  `next` preserved for after sign-in.
- **Saving a skeleton slot in its code editor now actually saves it.** The chrome slots (and the
  Critical CSS / head / scripts fields beside them) are edited in a modal with its own Save button and
  Ctrl+S, but that only staged the change into the settings form — the author still had to find the
  tab's Save, which reads as "I saved and it didn't save". The modal's save now persists in the same
  gesture. (The subtlety is that a naive save-after-patch persists the value from *before* the edit,
  because the form update is scheduled, not immediate; both now take the same change.)
- **The browser password manager no longer prompts over third-party secrets.** An SMTP password, an AI
  provider key, an OIDC client secret and a deploy target's FTP password are all `type="password"` —
  the only signal a manager gets — so each one offered to save "your password for this site" and to
  autofill an account password into an SMTP box. Those fields now opt out; real credentials (sign-in,
  change-password, MFA confirm) keep their proper autocomplete semantics and still work as before.

## [0.14.0] — 2026-08-07

### Changed

- **The preloader overlay is opaque, so changing pages stops flashing.** It was a 62%-transparent
  frosted pane: the overlay itself never flickered, but the content *behind* it cut hard from the old
  page to the new one on every internal navigation. Covering only the outgoing half would not have
  helped — the swap has two sides, and the arriving document paints its own overlay from first paint,
  so a translucent pane reveals the new page the instant it renders. Solid on both sides is what
  removes it. The blur went with it (a backdrop-filter behind an opaque fill paints nothing and costs
  a compositing layer); the fade itself is unchanged. Measured: with the overlay up over two
  deliberately different pages it renders to an identical pixel, and across a real navigation no
  fully-covered frame carried either page's colour.
- **Custom preloaders can opt in to that backdrop** (`preloaderBackdrop`, a toggle beside the custom
  code). Off by default and deliberately so: custom markup owns its own look, and some overlays are
  meant to be see-through — this is for the author who wants the same flash-free field the nine
  built-in effects get without hand-rolling a full-bleed layer.
- **zod 3 → 4.** Mostly mechanical, but three behaviours changed in ways that were silent rather than
  loud, so they are worth knowing about. `.default(x)` no longer parses `x` — it hands back the
  literal, so a `.default({})` on a schema with inner defaults stops applying them; `.prefault({})` is
  the replacement that keeps the old meaning. `.partial()` no longer strips inner defaults, which
  turned a merge-only settings patch into one that silently rewrote a field the admin had opted into.
  And `z.record` now DROPS a `__proto__` own property instead of rejecting it — not exploitable, since
  the key never reaches the output, but it turned an explicit reject into a quiet discard, so the
  prototype-safe stores now check the raw input before zod can drop anything.
- **MCP `put_content` declares `data` as required.** It always was, in practice — zod 3's JSON Schema
  simply omitted it because `z.unknown()` accepts `undefined`. Any caller this affects was already
  failing at the API. (`put_page` / `patch_page` are unchanged: zod 4 briefly dropped `page` from
  their required list, which is fixed rather than published.)

### Fixed

- **Seven Website settings were unsavable on their own, and revertable from the other tab.** The
  Settings modal splits one form across two independently-saved tabs using a hand-maintained list of
  field names, and the whole `security.txt` block (plus the new backdrop toggle) was missing from it.
  A missing field counts as a *Corporate Identity* field, so: the Website tab never went dirty, its
  Save button stayed disabled — and Identity's Discard silently reverted the edit while Identity's
  Save dropped it and still marked the form clean. Both failure modes were invisible until a reload.
  The split is now checked against where a field *actually* writes, so a future field that lands in
  `website.*` without being listed fails by name rather than silently misfiling itself.
- A custom preloader was emitted **raw** into the render-template canvas — outside the platform
  wrapper, on a surface that ships no preloader runtime, so nothing could ever clear it and it simply
  covered the canvas. That canvas now matches the page-preview route, which had already stopped
  emitting one: a preloader is whole-site chrome, and the whole-site draft preview is where it means
  anything.

- **Nothing you could download from a preview actually downloaded.** The preview response's CSP
  `sandbox` directive and the editor's iframe `sandbox` attribute both omitted `allow-downloads`, and
  the browser INTERSECTS the two lists — so the stricter side won silently, with no console error to
  find. Clicking a brochure link in a preview did nothing at all. Measured before/after on a real
  media-library PDF: blocked → downloads. The two lists were also hand-maintained separately, which is
  how they drifted; they now derive from one definition, with a guard test that fails on a
  reintroduced literal. (`target="_blank"` was reported alongside this and measured *working* on both
  surfaces — what was broken was every download, including the ones authored as `target="_blank"`.)
- **Back-to-top jumped instead of easing, in the whole-site preview.** That surface bridges window
  scroll onto `<body>`, and did it by assigning `body.scrollTop` — always instant, discarding the
  caller's `behavior:'smooth'`. It now forwards to the body's own scroll methods, and the preview body
  carries `scroll-behavior:smooth` to match the published root, so an un-annotated programmatic scroll
  resolves the same way on both surfaces. (The bridge's own position *restores* are explicitly
  instant — a state sync must not animate the page from the top on every reload.)
- **Fixed backgrounds scrolled in the page editor.** A scaled iframe paints
  `background-attachment: fixed` as `scroll` — measured for a wrapper transform, an iframe transform
  and CSS `zoom` alike, so no choice of scaling technique avoids it. The responsive device modes scale;
  `/preview` never does; that was exactly the asymmetry. `position: fixed` *does* still resolve against
  the frame viewport when scaled, so the fixed paint is now re-created with a viewport-filling clipped
  layer. Marker-gated: a page with no fixed background ships nothing.
- **YouTube and Vimeo embeds never played in any preview, and gave no hint why.** Their players need
  first-party storage; a preview is sandboxed without `allow-same-origin` (that opaque origin is the
  boundary keeping author JS away from the editor session), and sandbox flags are inherited by nested
  frames. Proven with a first-party control: no sandbox → player + video; `allow-scripts` alone →
  neither, and `localStorage` throws. `youtube-nocookie` is not a workaround. Preview builds now show a
  placeholder that keeps the embed's box and opens the video in a new tab. **Maps are unaffected** —
  Google Maps and OpenStreetMap both render sandboxed, so they are deliberately left alone.
- **Switching responsive views could strand the preview on a 404** until a manual reload. The two
  device branches rendered different tree shapes, so switching moved the `<iframe>` between depths and
  React remounted it — refetching a preview token that may since have expired. One tree now; the token
  also lives 15 minutes instead of 2, so it outlives an editing session.
- **Removing a Local Hosting target left its built site on disk.** Only the target record was deleted.
  The artifact stayed — served by nothing (so it looked removed), collected by nothing, and re-added
  months later a new local target would put that *stale* build straight back online before any
  republish. Deleting the target now deletes what it was serving. Remote targets are untouched: they
  build into a throwaway directory, and files already delivered to someone else's server are theirs.
- **The project selector's search box was never actually focused.** It carried `autoFocus`, and the
  modal's own mount effect took focus back in the same tick — so typing went nowhere. Fixed for every
  modal, not just this one. Enter now opens the top result.
- **Agent authorization dead-ended when signed out**, telling you to go and sign in elsewhere and come
  back — which for an agent-initiated flow means digging the URL out of a terminal. It round-trips
  through the login and resumes. The return URL is built server-side from the request itself and the
  editor honours it only for that one endpoint.
- The Project settings hint still described the slug as `/sites/<slug>/`, a URL form retired when
  hosting moved to subdomains. It is now "the site's URL-safe identifier".

### Changed

- **Entrance animations travel further.** The `fade-*` offsets were 2rem, which at typical section
  sizes reads as a twitch and is easy to miss on a first scroll-through; they are now 4rem, with
  `zoom-*` widened to match. `slide-*` and `flip-*` are unchanged — a full traverse and a rotation have
  no travel to grow.
- **The mini-shop drawer opens on the first item added.** Until now every add produced only a pulse on
  a floating tab that most first-time shoppers never noticed, so the click looked like it did nothing.
  Adding a second item does not interrupt browsing; emptying the cart re-arms the reveal.
- **Slide captions re-animate every time their slide comes round**, including loop-arounds. A slider
  sits at one scroll position, so the scroll-triggered entrance fired once for the whole track and every
  slide past the first was already revealed before anyone saw it.
- **The lightbox arrows and thumbnail strip ripple**, matching every other control on a published site.
- **A preview that is still loading shows a page-shaped skeleton** instead of blank white — opening a
  project and going straight to the preview can take seconds on a cold project, and picking a project
  now holds the selector, spinner and all, until that project's data has actually landed.
- **The MCP/agent authorization screen is a platform surface**, not an unstyled form: the brand mark, a
  frosted card, light and dark, and the project rendered as the same selectable cards as the editor's
  project selector — it scopes every token the agent receives, so it should read like a choice.
- In the page editor, the code strip no longer stays expanded over the preview once you move the
  pointer down to the page, and a new button under Mobile opens the current page in a new tab.

### Added

- **`{{sw-image url lightbox=true sizes=…}}`** emits the `<a href><img>` pair a Lightbox gallery item
  is made of: the anchor on the largest variant, the `<img>` keeping its own responsive srcset, so a
  grid paints thumbnails and the viewer still opens full detail. This has to happen at render time —
  publish materializes only the `?size=` variants something references, so a runtime "swap the href up
  to xl" would link a file the build never generated. ★ The agent guide had been telling cloners to
  write `size="md"`, a parameter `{{sw-image}}` has never had: it was silently ignored, `sizes` fell
  back to its `100vw` default, and every tile therefore fetched the largest rung — which is why cloned
  galleries shipped full-resolution grids.
- Two additions to the background-texture library: `bark-dark` and `triangles-dark`.


- **RFC 9116 `security.txt`, on both surfaces.** Published sites can opt in to a
  `/.well-known/security.txt` (Website settings → security.txt): the `Contact` entries are *selected*
  from things the project already holds — a page (typically the contact form), the Corporate Identity
  phone, the Corporate Identity email — rather than retyped, so they cannot drift from the site's real
  details. The contact page leads by default because it keeps working for as long as the site does and
  its submissions are stored server-side even when the notification email fails; the `mailto:` is off by
  default because the file is public and machine-read. `Expires` is recomputed from scratch on every
  publish (window selectable: 1, 2 or 5 years, default 5). A selected contact that resolves to nothing —
  a deleted contact page, a phone number with no country code — **fails the publish** naming the source,
  rather than silently shipping a file that promises a channel that isn't there.
  The instance itself now also answers `/.well-known/security.txt`, generated per request so its
  `Expires` is always ~90 days out and can never rot; `SW_SECURITY_CONTACT` points it at the operator.
  Previously that path returned the editor SPA's `index.html` with a 200 — a scanner asking for
  security.txt got a page of HTML.

### Security

- **A brand token could open a CSS comment and delete the rest of the stylesheet.** `/*` needs no
  whitespace, so denying whitespace controls never denied comments — and the value alphabets at the
  schema boundary (`CssStringSchema`, `TokenValueSchema`) and in both emitters (`brand-css.ts`'s `SAFE`,
  `@sitewright/tailwind`'s `renderThemeBlock`) all permitted `/` and `*`. A single
  `typography.fontFamilies` value of `Arial/*` opened a comment that ran past the closing brace of the
  generated `:root{…}` / `@theme{…}` block and on into whatever followed. Measured in a browser: every
  later `--sw-*` token resolved empty **and the next rule in the sheet stopped applying** — on the
  PUBLISHED document, reachable by any `content:write` actor (an invited client, an API key, the agent
  loop), not just the project owner. The check now lives in one place, `containsCssComment`, shared by
  the boundary and both emitters; each keeps its own value alphabet (they legitimately differ on
  parentheses) but none may carry a comment.

### Fixed

- **Most of the WYSIWYG toolbar had no visible effect — on either surface.** Both rich-text toolbars
  emit Tailwind utility CLASSES, and both applied them somewhere the matching rule did not exist, so a
  control captured the selection, wrapped it, set exactly the right class, and changed nothing on
  screen. In the dataset richtext field the editor SPA's stylesheet is compiled from the editor's own
  source, which never sees a class applied at runtime — measured, **14 of the 44 emittable classes had
  no rule at all** (every highlight but four, half the colours, `text-justify`, `pl-12`, `pl-16`), and
  the rest were live only because the editor's own chrome happened to use the same utility somewhere
  else. In the page-editor preview the sheet is compiled from the RENDERED markup, which by definition
  cannot contain a class the author has not picked yet, so every pick waited for a save and a re-render.
  The editor now compiles the toolbar's whole bounded vocabulary via `@source inline(...)` (kept in step
  with `RICH_CONTENT_SAFELIST` by a test that fails on drift), and the preview sheet is seeded with the
  same set plus the project's CI classes.
- **Brand colours and fonts in the dataset richtext field.** `font-heading`/`font-body` resolved to
  nothing at all, and `text-primary` and friends resolved to the editor chrome's own DaisyUI defaults —
  a colour, but the same wrong one in every project. The field now carries the open project's real brand
  (colour tokens, font slots incl. custom named ones, and `@font-face` for self-hosted faces), derived
  from the same `ciRichPalette` that builds the swatches, so the menu cannot offer a choice the sheet
  has no rule for.
- **The size scale collapsed at the bottom.** The editor lifts `--text-xs` to 14px as a UI readability
  floor; that leaked into author content, so the toolbar's "Tiny" and "Small" rendered identically in
  the field while the published page rendered 12px and 14px. Authored content now previews at the site's
  scale.
- **A stranded inline style could permanently beat the toolbar.** Deleting formatted text and typing
  again makes contentEditable carry the old run's "typing style" in as inline CSS, and an inline
  declaration outranks a utility class — so from that point on the size and colour buttons set classes
  that did nothing. Worse for colour: `color`/`background-color` survive the render sanitizer (unlike
  `font-size`), so a stale inline colour would have won on the published page too. Each control now
  clears the inline property it owns, on both surfaces.
- **The active toolbar button was invisible in dark mode.** The pressed state composited to
  rgb(27,33,74) on a rgb(14,22,42) bar — a measured **1.17:1**, so an author could not tell which marks
  were on. It now measures **3.97:1**, clearing the 3:1 an interactive affordance needs. Hovering an
  active button also no longer washes it out (a translucent `hover:` utility outranked the active fill,
  so pointing at a button that was on made it look off).
- **A project you just created comes back OWNED.** `GET /projects` carries the caller's `role`;
  `POST /projects` did not — so a freshly created project reached the editor with `role: undefined`
  and every owner-gated surface read it as *not owned* until something refetched the list. The Account
  modal told the creator "open a project you own to manage its access keys" about the project they had
  just made; a reload made it right, which is why it survived. Both create paths (new + duplicate) now
  return it. The staff-only boundary on `POST /projects` — invited clients are project `member`s and
  must never self-provision — had no test either, and now does.
- **The Regions rail no longer opens a popover you cannot click.** Its whole job is to reach content
  the page hides — a `{{sw-control}}` inside a `display:none` wrapper has no in-place click target —
  but side panels became drawers with a backdrop, and that backdrop covers the preview the rail just
  navigated you into. Activating a row now dismisses the rail (`SidePanelClose`).
- **A copied page no longer duplicates the original's MENU label.** The pages list and the auto-nav
  both label a page by its menu label, falling back to the title. `Copy` suffixed the title but left
  the menu label alone, so the copy appeared as a second identical row *and* a second identical nav
  item, separable only by URL.
- **The E2E suites run again.** They sit outside CI on purpose (serial, shared DinD host), and nothing
  noticed when they stopped working: the browser suite was at **zero passing**. Registration became
  invitation-only — unconditionally, there is no self-registration setting any more — which removed the
  login screen's register affordance, and 47 of 52 specs each carried their own hand-copied copy of that
  dead UI flow, so each waited 30s for a button that is never rendered. `scripts/e2e-deploy.sh` tried to
  compensate by PUTting `allowSelfRegistration` at `/admin/settings`, where nothing reads it — the
  endpoint answers 200 and ignores the key, so the breakage was invisible from both ends. Specs now seed
  users through ONE shared helper doing the real operator flow (admin invites → invitee registers →
  accepts) over `page.request`, which shares the browser's cookie jar; the deploy script verifies the
  seeded admin can actually log in and fails there with that message. **Editor: 0 → 114 passing, 0
  failing.** The API suite is green (20 passed, 2 skipped for want of real stock-provider keys) and
  re-runnable — it previously passed only once per fresh slot, because a spec asserted "no stock key
  configured" after a sibling had configured one, and claimed clearing was impossible when `stock: null`
  has always done it. Re-runnability is now a property of the browser suite too: specs that write
  INSTANCE-global state (OIDC providers, agent instructions) clear it up front and restore it at the
  end, so one spec's leftovers can no longer decide whether another passes. Along the way the specs
  stopped pinning byte sequences that legitimate transforms rewrite — a widened CSP sandbox, cache-
  busting `?v=`, the CSS minifier's sorted selector lists, the flat `_assets/`/`/media/` schemes. The
  suite's own README (`apps/editor/e2e/README.md`) now documents how to run it, how to read a failure,
  and every non-obvious thing about the UI it drives; both suites are a documented pre-release gate.

### Added

- **The rich-text size menu covers the platform's whole type scale.** Ten steps — `text-xs` through
  `text-6xl`, the range the design guide itself uses — behind the ONE existing size button, so the
  toolbar does not grow by a single pixel. Each row now renders its own label at its own size (capped,
  or a 6XL row would be 60px tall), so the menu reads as a scale rather than ten words. Since the
  toolbar emits no `h1`–`h6`, size is how rich content makes a line read as a headline, and the scale
  had to reach that far. Every new size lands in `RICH_CONTENT_SAFELIST` automatically, which is what
  compiles it into the PUBLISHED sheet.

### Fixed

- **A rich-text toolbar menu is no longer clipped by the dialog around it.** The list popovers were
  positioned absolutely inside the toolbar, so the dataset entry modal's own overflow cut them off —
  survivable at five items, but the ten-step size scale lost its last rows with no way to scroll to
  them. They are now portalled to `<body>`, positioned against the trigger, flipped above when there
  is no room below, capped to the space actually available, and layered above the elevated modal.

### Changed

- **The platform injects no heading tags, and rich content no longer carries them.** A heading is a
  structural claim about the PAGE, so only the page's own source should make one — anything else
  quietly rewrites the outline a search engine reads. Audited by rendering: every component showcase
  page was diffed served-HTML vs post-JS DOM, which found two injectors (grep alone had missed the
  second). An image map's tooltip headline and the mini-shop cart drawer's title are now `<div>`s
  carrying exactly the look their `<h3>`/`<h2>` had, and the cart `<dialog>` gained an `aria-label` so
  losing the heading costs it no accessible name. The rich-text toolbars drop their Heading 2/3
  buttons — the size menu now runs up to `text-3xl`/`text-4xl`, so a headline is size + `font-heading`
  + bold — and the render sink rewrites any `h1`–`h6` in a `data-sw-html` / `{{sw-html}}` / richtext
  value to `<p class="sw-h1…6">`, which closes the HTML-source editor as a way back in. Rewritten,
  never discarded, so no existing content loses its words: the six `sw-h*` classes reproduce the UA
  size scale plus the project's heading font/weight, measured identical to the real tags at all six
  levels and inside `.prose`. Headings authored in a page's own source are untouched.

### Fixed

- **A modal stays centred, and its close button stays on the corner, whatever width the author asked
  for.** The runtime splits the author's classes off the `<dialog>` by NAME — `max-w-2xl` is
  recognisably a width, `.bng-modal{max-width:680px}` is not — so a width expressed as a project CSS
  class, an id rule or an inline style sized the CARD while the PANEL that centres it and anchors the
  close kept its 32rem default. Measured on a real site at 1440px: a 680px card in a 512px panel came
  out 84px off-centre with the close sitting 144px inside it. The panel is now MEASURED against the
  card on every open and on resize, and adopts its width. **A modal now also always shrinks to fit a
  narrow screen and keeps a 2rem margin down both sides**, whatever width was asked for and however it
  was spelled: neither box may exceed the container's content box, and `min-width` — which outranks
  `width` and blocks a flex item from shrinking — is released on both, so a `min-w-*` utility or an
  author's inline `min-width` can no longer strand the card, or its close button, off the side of a
  phone. Verified across 13 width configurations (utility, project class, id rule, inline style, and
  all of them at once) at five phone widths. Authoring is unchanged — a width utility on the
  `<dialog>` remains the direct route, and is now spelled out in the component catalog and the agent
  guide.

- **An image map's tooltip can be reached with the mouse.** Every rect the runtime hit-tests against
  the pointer was built as `getBoundingClientRect() + window.scrollY` and compared against
  `event.pageY` — which agree only while the DOCUMENT is the scroller. The draft preview scrolls
  `<body>` and redefines `window.scrollY` to return `body.scrollTop`, while `pageY` keeps using
  `documentElement.scrollTop` (0 there), so on any scrolled page the tooltip's hover bridge sat a
  full scroll-height away from the pointer: the tooltip closed the instant you left the hotspot and a
  tooltip Button could never be pressed. The runtime now measures both in the same space.

### Added

- **An image map is marked like every other editable region.** In content mode it carries the same
  dashed teal outline as a dataset row — both mean "a click opens a dedicated editor" — with an inset
  hover tint (a background tint would be invisible under the map's own image), and it is listed in
  the Regions rail, which opens it too. Only a STORED map is marked; a config inlined in the page has
  no Studio to open, so an outline there would promise an editor that never appears.

### Added

- **Click an image map in the page editor to edit it.** A map placed on a page opens in the Image Map
  Studio, on that map; saving re-renders the page preview so the change is visible without a reload,
  and the Studio stays open. Only a STORED map is clickable — the embed markup now carries the map's
  id in preview (the `{{sw-imagemap}}` embed code the Studio hands out did not, so a map placed the
  intended way could be seen in the editor and never opened from it), and a config inlined in the page
  source has no map entity to open, so the click falls through to the map's own behaviour.

### Fixed

- **A custom preloader no longer covers the page forever.** The runtime that clears the overlay
  shipped only when a BUILT-IN effect was chosen, and `effects.preloaderCode` only applies when the
  effect is `none` — exactly opposite conditions, so the one configuration that emitted an overlay
  was the one with nothing to remove it. Custom markup is now wrapped in the platform's own
  `[data-sw-preloader]` overlay (the author writes the spinner, the platform keeps the show/hide
  contract) and the runtime ships for it. The single-page editor canvas renders no preloader at all
  now, custom or built-in — a preloader is whole-site chrome, previewed in the draft preview.
- **An image map paints the image an artboard names.** `background_type` defaults to `color`, so a
  config carrying `image_url` and nothing else rendered a blank white artboard and ignored the image
  — including every code-first example in the component catalog. The type is inferred from a present
  `image_url` when the config doesn't set one; an explicit choice still wins.
- **A chrome slot says why a snippet does not work in it.** Slots render without partials (by design,
  so the editor's click-to-edit bridge has nothing to drift against), but the error was Handlebars'
  bare "The partial X could not be found" — and in the draft preview the slot was dropped silently,
  so the header simply vanished from every page. The message now names the reason, preview logs it at
  warn and reports it with the render, and the authoring guide says so up front.

### Fixed

- **A deleted page leaves the draft preview.** The preview rebuilt on the newest content timestamp,
  which a delete cannot move — the row is removed, so the maximum stays wherever it already was. A
  deleted page therefore kept serving out of the last build until an unrelated edit happened to bump
  the clock. The version counts rows as well as timestamping them now.
- **One broken page no longer freezes the whole draft preview.** A page that could not render — a
  dangling `{{sw-imagemap}}`/`{{sw-form}}` id, a bad Handlebars source — failed the entire build, so
  every page of the project kept serving its last good output, with a 200 and no signal anywhere: an
  author edited and watched nothing change. A draft build now isolates the failure to the page that
  has it, serving an error document at that page's own route and rebuilding everything else. The
  preview shell names the affected pages, so a failure is visible from a page that is perfectly fine.
  A PUBLISH still fails whole on the first bad page — a broken page must not reach a live site.

### Fixed

- **An image map fits the box the page gave it.** The runtime sized its canvas from the embed's
  PARENT, so any width on the embed itself — `max-width`, a width class, a narrower column — was
  ignored and the map drew straight over whatever sat beside it. Measured on a real page: a 493px
  embed drew a 696px canvas at a 760px viewport. It measures its own content box now (padding and
  border excluded), falling back to the parent when it has no width of its own and never exceeding
  what the parent offers.

- **An icon hotspot is painted in the colour the author picked.** Every icon in the platform's
  library draws with `fill="currentColor"`, and a presentation attribute on the element beats the
  inherited CSS `fill` the runtime was setting — so a marker ignored `icon_fill` and came out in the
  page's body-text colour, while the Studio showed the chosen one. The runtime now sets both
  properties from the same value, at rest and on hover.
- **An icon's ground shadow scales with the marker.** It was sized from the pixel `icon_size` even
  when the icon is sized as a percentage of the map, so it slid out from under the marker at every
  container width but one. It is now expressed against the icon's own box — identical for a pixel
  icon, correct for a percent one — and the Studio draws it too, with a toggle in the Style tab.
- **A pageload animation lands on the hotspot's coordinate.** `fall-down` counted frames while the
  style reset ran off a timer, so the last frame could write its easing value after the reset and
  leave every marker permanently ~1.2px below its own coordinate.

## [0.13.0] — 2026-08-04

Interactive image maps: an image or SVG overlaid with clickable regions that highlight, open rich
tooltips, switch floors and zoom. Built by porting a licensed third-party product into the platform
rather than wrapping it — which meant taking its capabilities apart until only data was left.

### Added

- **`data-sw-component="image-map"` — interactive hotspot maps.** Polygon, rectangle, oval, pin, text
  and imported-SVG regions over an image, each with a rich tooltip, an optional link, and grouping;
  multiple "artboards" (floor plans, map layers) with a switcher; pinch/scroll zoom with a navigator;
  fullscreen; and a searchable object list. Page elements elsewhere drive the map with no JavaScript
  at all, through `data-sw-imap-*` attributes — `data-sw-imap-trigger-object-on-mouseover="Studio A"`
  on a list item highlights that hotspot and opens its tooltip. Degrades to the plain image with JS
  off, or if a config will not parse.
- **Image maps are stored content (`imagemap`) and embedded by reference.** `{{sw-imagemap "id"}}`,
  or `<div data-sw-imagemap="id">` code-first. Both resolve at render into the component wrapper, a
  no-JS fallback image, and the config as a `<script type="application/json">` data block. Version
  history, project export/import and the MCP generic content tools all carry them, so an agent can
  author a map like any other content.
- **The Image Map Studio** (System Library → Image map studio). Pick a background, draw regions over
  it, drag and resize them, edit polygon vertices, give each a tooltip and an action, and arrange
  them across artboards. Every asset field goes through the project's own file picker — there are no
  bare URL boxes — so a published site stays self-contained.
- **Five starter templates**, ported from the vendor's demo set: a real-estate building whose floors
  each open their own plan (10 artboards), a US national-parks vector map (130 regions), a jet-engine
  blueprint, a 401-region anatomical diagram, and an infographic. Creating from one copies its images
  into the project's media library and rewrites the config, so nothing a project references lives on
  the platform.

### Security

- **The runtime executes no tenant code.** The upstream product had four paths that did: a
  `run-script` hotspot action (an `eval`), a `custom_js` block injected as a `<script>`, an
  `onclick="…"` on a tooltip button, and — the one that hides best — an SVG hotspot whose element
  name and attribute names both come from the config, so `tagName: "script"` built an executable SVG
  script element. All four are gone or allowlisted, asserted against the generated bundle so a future
  re-vendor cannot restore them.
- **A map config cannot escape into the page.** Tooltip rich text and embeds are sanitized, at the
  render sink and again at rest; hotspot links are scheme-checked; object titles render as text; and
  every config value reaching CSS is escaped, after a probe found a filter name could close its rule
  and apply arbitrary CSS to the whole page.

### Fixed

- **Nine defects in the ported runtime**, each a real bug in the original: three store actions whose
  promises never settled (one could wedge the action queue that awaits it), a rejected action that
  blocked the queue permanently, attribute bindings installed once per map so two maps fired every
  trigger twice, a tooltip container appended to `document.body` and removed document-wide by an id
  that defaults to `0` — so a second map's init deleted the first map's tooltips — and an object-list
  search that built a `RegExp` from raw visitor input.


## [0.12.4] — 2026-08-03

### Fixed

- **`fidelity_check` was scoring a blank page as a 0% clone.** It returned `coverage: 0` on three of six
  real projects and the clones were fine in every case — the capture was not, and nothing said so.
  `settlePage` scrolls a page top-to-bottom for lazy content and comes back with `window.scrollTo(0, 0)`,
  which is a no-op on a preview page (it scrolls its BODY); the freeze step then removes that overflow so
  a full-page shot isn't clipped, and the document becomes the scroller carrying the offset the body was
  left at. Measured in the container: `documentElement.scrollTop` 4228 with `window.scrollY` reading 0,
  the first heading at `top:-3516`, and 39 extractable elements collapsing to 1 — reported as a clone
  that matched nothing. The reset now runs after the overflow changes and covers whichever element
  actually scrolls. Two projects went 0% → 100%, and chrome coverage came back with them.
- **A failed capture no longer reads as a score.** The element capture swallowed every error into an
  empty result — deliberately, so the gate degrades rather than throwing, but it made a broken render
  indistinguishable from a clone that reproduced nothing. That is what the bug above hid behind for six
  clone runs, and an agent reading `coverage: 0` concluded the tool was structurally incompatible with
  its job and stopped using it. `fidelity_check` now returns a `capture` field naming the side that could
  not be looked at, including the merely empty case, since a real page always yields some heading or
  link. A gate is allowed to fail a page; it is not allowed to say "you scored 0" when it means "I could
  not look".

## [0.12.3] — 2026-08-03

### Fixed

- **The clone-fidelity gate was failing good clones, and it was not the thresholds.** Three defects,
  found by running the gate against finished clones and their live originals rather than by reading the
  reports of agents who had used it. Two of those reports blamed causes that turn out not to exist —
  the body matcher pairs elements by TEXT, not by selector, so renaming classes cannot affect it, and
  the capture has not resized the layout viewport since #516. What was actually wrong: (1) the font
  fingerprint measured a canvas set to the element's FIRST family and skipped any family the browser
  would not confirm, which is exactly a source site whose own `@font-face` 404s — so every clone of one
  reported a font mismatch it could do nothing about, while both sides rendered the identical 2030px of
  glyphs; it now measures the element's whole computed family list, i.e. what it really renders. (2) The
  element inventory found buttons by tag or by a `btn` in the class name, so a CTA authored as
  `<span class="rounded-full border px-4">` was invisible and the original's real `<button>` counted as
  missing CONTENT — one page scored 76% for seven buttons that were all there; buttons are now also
  recognised from appearance, which adds nothing at all to an original and so cannot inflate the score.
  (3) The behaviour leg's font check accepted only the generic keywords, so Verdana, Georgia, Times New
  Roman and every other named system face read as MISSING — the same faces the picker offers, the
  importer writes, and the agent guide recommends. An agent's only escape was a webfont the original
  never had, which (1) then flagged as a mismatch: two gates pushing opposite ways. Measured across
  three pairs: 76%→95% and PASS on one, three of four font diffs gone on another, no change on the
  third. The one diff that survived was a real defect the noise had been hiding.
  `scorePage`'s `maxFontMiss: 0` is deliberately unchanged — loosening it would have hidden that defect.

## [0.12.2] — 2026-08-03

Three things that were quietly broken on every project, found by reviewing cloned sites rather than
by reading the code — each one had been true for a long time and looked like a content problem.

### Fixed

- **The font preview never showed the font.** Corporate Identity's "The quick brown fox jumps" sample
  built its `@font-face` url by cutting the asset url at the last `/`, which drops the `<id>-` prefix
  the FLAT media scheme puts there — `/media/skeleta/TYbf4C-primary-font-400.woff` became
  `/media/skeleta/primary-font-400.woff` and 404'd. So the sample has been rendering in the fallback
  for every project since media went flat, and a person choosing a font was picking blind. Measured
  rather than reasoned: the browser reports `net::ERR_ABORTED`, `document.fonts` marks the face
  `error`, and the "custom" face and a plain fallback measure the same 711px. The prefix now comes
  from stripping the primary face's own file name off the url — the one derivation that is right for
  both the flat and the legacy nested scheme.

- **Every build re-encoded every thumbnail.** The publish/preview build generated each referenced
  image derivative from its original on every single build, with no cache — so any site-wide edit (a
  colour, a nav item, a font) was followed by a full re-encode before the next preview could be
  served. On a 295-image project that was 38 seconds, twice in a row on the same content, and it
  scaled with IMAGES rather than pages: 8 images 0.78s, 61 images 7.5s, 295 images 38s, about 125ms
  each. The build now reads derivatives from the same store the on-demand `/media?size=` route
  already fills, and writes back the ones it does have to encode; a repeat build is a copy, and when
  every variant is cached the original is not even read. The isolated build worker has no writable
  store and simply keeps encoding, which is correct — its whole point is that it shares nothing.

- **External links in previews did nothing.** The preview iframe was sandboxed without
  `allow-popups`, so every `target="_blank"` link on every previewed site silently failed to open —
  correct markup, right href, nothing overlapping it, and no navigation. A clone review spent its
  time looking for the fault in 31 authored IMDb links. The sandbox now carries
  `allow-popups allow-popups-to-escape-sandbox`, on the iframe attribute AND the response CSP, since
  the stricter of the two wins; the escape token matters as much as the popup one, or the new tab
  lands on the target site at an opaque origin and breaks there instead. `allow-same-origin` remains
  out, and a test now says so out loud.

## [0.12.1] — 2026-08-03

### Fixed

- **The submissions inbox reads the author's labels too.** 0.12.0 gave the notification email the
  field's own label; the inbox is the OTHER place a person reads a lead, and it still showed
  `arrival_date` and `rental` in monospace while the author had written "Pickup Date in Windhoek" and
  "Car Rental or Travel Agent" right there in the form. The list route now sends each form's display
  name and its field labels alongside the rows, resolved from the definition as it is NOW rather than
  frozen into the row — renaming a label fixes every lead already sitting in the inbox, not only the
  next one. A field the definition does not declare keeps its own name IN MONOSPACE, because it is the
  raw key and dressing one up as prose would hide which are the author's words and which are the
  wiring; the raw name stays on the `title` either way.

## [0.12.0] — 2026-08-03

Seven platform defects, all found the same way: by using the platform to finish and review a batch of
cloned sites, then asking what the tooling should have told us and didn't. The through-line is the one
this project keeps meeting — the platform knowing something and not saying it.

### Added

- **The audit fails a page that links a file nothing will serve.** Eight publication PDFs shipped on a
  finished clone as eight dead download buttons: the links pointed at the SOURCE site's own tree
  (`/_data/assets/…`), the media library held 522 assets and not one pdf, and every click 404'd while
  the originals served fine. The importer was not the culprit — it already collects and hosts
  `<a href>` documents and `<iframe|embed|object>` sources. The failure is one step later: a page
  AUTHORED from the original's markup carries the original's paths straight through, and nothing ever
  asked whether they resolve. `assets-resolve` now names them. Deliberately narrow: a `{{sw-url …}}` ref
  resolves at render, a page-relative or cross-origin path is not ours to judge, and a path without an
  extension is a route.
- **The audit fails author CSS that redefines a platform class.** A clone redeclared `.sw-container`.
  The platform's rule for it lives in `@layer sw-normalize`, and unlayered author CSS beats any layer
  whatever its specificity — so the platform rule stopped applying and the Website → Content width
  setting was inert on that site, with nothing anywhere saying so. `platform-classes` tests the rule's
  SUBJECT, which is the whole distinction: `html.sw-scrolled .my-header{…}` is exactly how a scroll
  response is meant to be written and stays free, while `.sw-container{…}` is caught.

### Fixed

- **★ A code-first form confirmed nothing, and could be double-posted.** `FORM_JS` reveals
  `[data-sw-part="success"]` on a 2xx, `[data-sw-part="error"]` on a failure, and disables
  `[data-sw-part="submit"]` while the request is in flight. The `{{sw-form}}` helper emits all three;
  the code-first `data-sw-form` path emitted none of them. So a hand-authored form submitted
  successfully and told the visitor nothing, failed silently when delivery broke, and posted the lead
  again on a second click — while the definition's own successMessage and errorMessage were rendered
  nowhere at all. Code-first is the primary authoring model here, so this was the DEFAULT experience.
  Injected only when absent and keyed on the PART, so an author's own status markup keeps its
  placement, wording and classes.
- **★ A form could not be submitted from a preview at all.** The draft preview is served
  `sandbox allow-scripts` with no `allow-forms`, on the reasoning that a shared draft must not fire
  real leads at the merchant. The reasoning is right; the result was that the browser refused the
  submit outright, so the button did nothing, said nothing, and the one feature you could not exercise
  on the surface the entire review workflow runs on was forms. Testing one meant publishing the site.
  Both halves are now handled separately: the previews allow the submit event, and their forms post to
  a new DRY-RUN endpoint — same parse, same bot filters, same definition-aware validation, then nothing
  stored and nothing emailed. All three preview surfaces are covered.
- **A merge patch can now REMOVE a field, and a full write infers its id.** `?merge=1` could only add or
  overwrite, and some fields cannot be overwritten into absence: `template` is `.min(1)`, so
  `template:""` fails validation and `template:null` was stored as a literal null and then failed it
  too. Moving a page off a template ref — the whole "this translation now inherits its parent's code"
  operation — had no expressible form. A patch value of `null` now deletes the key. Separately, a full
  write must carry `id` and the path already says what it is; the failure was a bare
  `{"fieldErrors":{"id":["Required"]}}` naming neither the id nor where it belongs. It is now defaulted
  from the path, and an id that is present and disagrees still conflicts.
- **The notification email reads the author's labels, and a rejection names its cap.** The body was
  keyed by input `name` — wiring. A merchant opening a meal-kit order read `arrival_date:` and
  `rental:` while the author had written "Pickup Date in Windhoek" and "Car Rental or Travel Agent"
  right there in the form definition, which the route already had in hand. Fields with no definition
  entry keep their own name, which is right for what a hand-authored page posts beyond its definition.
  The retry path re-reads the labels from the form as it is NOW, like the recipient beside it. And
  every structural rejection collapsed into one `invalid submission`: a big order form sits close to
  the 60-field cap — a real one measured 44 — and the first time a menu grows past it, every order 400s
  with a message that names neither the limit nor its existence.
- **A media folder delete says what it binned, and can be asked first.** Deleting a folder bins
  everything under it — soft-deleted to the Recycle Bin, not merely unfiled. That is right, and it was
  invisible: the call answered a bare 204 whether it removed an empty folder or five hundred
  photographs, and there was no way to ask first. It now reports the folder, the count, the number of
  folders that disappear and a sample of filenames, and `?dryRun=1` returns the same shape while
  touching nothing. The folder count is the one a PERSON sees rather than the number of folder RECORDS
  — a library only ever uploaded into has records for none of it, and would have reported "0
  subfolders" while removing eleven.

## [0.11.0] — 2026-08-03

### Added

- **Form notifications retry, and a failure is now visible.** Delivery is best-effort by design — the
  submission is stored and the visitor thanked whether or not the mail leaves — which is right for the
  visitor and used to be the end of it. A transient SMTP failure meant the notification simply never
  happened: the lead survived in the inbox, nobody was told it had arrived, and the only trace was one
  line in a server log. Each submission now carries its own delivery state, so a failure leaves something
  the platform can retry and a person can see.
  Retries back off 1m → 5m → 15m → 1h → 6h → 24h and then stop, which covers an outage starting on a
  Friday evening without hammering a provider that is simply refusing. Each attempt re-reads the form as
  it is *now*, so correcting the recipient or the SMTP settings actually clears the backlog rather than
  replaying a snapshot of the mistake. A claimed row carries a short lease, so a process killed
  mid-send leaves work that becomes due again by itself instead of stuck.
  The alert is in-app, because emailing someone about broken email is circular: a banner in the
  submissions inbox with the reason, a warning on the Forms tab, an instance-wide count beside the
  admin's mail settings — shown even when SMTP is switched off, which is when a backlog is most
  likely — and a **Resend** action so a backlog built up during an outage can be cleared once the
  cause is fixed.

### Fixed

- **★ An author's `transition:` shorthand silently deleted a scroll reveal.** The platform declares the
  reveal as `[data-sw-animation]{transition-property:opacity,transform}` at (0,1,0). An author's own
  `.card{transition:outline-color .2s ease}` is ALSO (0,1,0), comes later, and a shorthand REPLACES
  `transition-property` outright — so the reveal had nothing left to animate. Measured on one clone: four
  tiles went 0 → 1 opacity inside 80 ms and their 0/90/180/270 ms stagger was invisible, with the author's
  markup completely correct. The same shorthand appeared on four separate classes in that one site, so it
  is not a slip — it is what people write. The runtime now SELF-HEALS at arm time: it reads the computed
  `transition-property` and re-declares `opacity,transform` inline only when `opacity` / `transform` /
  `all` are all absent. Deliberately not by raising specificity, which would contradict this release
  series' whole direction — the author's own selector wins.
- **The model image clamp covered one path of two.** 0.10.0 clamped `captureUrlShots` after an agent died
  on an over-limit screenshot; the REGION crop behind `inspect_source` / `compare_regions` was never
  covered, and it is worse — it caps the crop at 1500 CSS px of height and captures at deviceScaleFactor
  2, so *every* crop was 3000 physical px, and a full-width crop at the 1440 viewport 2880. Another agent
  died at turn 119 with the identical error. The comment above that cap explains the miss exactly: it
  reasons carefully about bounding the PAYLOAD SIZE and never mentions dimensions. Crops stay lossless
  WebP through the resize — re-encoding a UI crop as JPEG would put ringing on the hairlines a crop exists
  to let an agent judge. The test lesson is the real one: 0.10.0's test asserted the clamp FUNCTION worked
  and passed throughout; what it never asserted was that every image an agent can receive goes through a
  clamp. Coverage of the mechanism is not coverage of the surface.

### Security

- **★ The platform mailer was sending SMTP credentials in the clear.** `globalSmtp` and `userSmtp` build a
  nodemailer transport, and nodemailer's STARTTLS is *opportunistic*: against a server that does not
  advertise the capability it carries on unencrypted and authenticates anyway. So an on-path attacker who
  strips STARTTLS from the EHLO reply — or simply a provider on a plaintext port — harvested the mailbox
  password. Measured against a real socket before the fix: **zero encrypted lines**, `AUTH PLAIN` decoding
  to `\0apikey\0…` on the wire, and the message delivered as if nothing were wrong.
  It survived this long because every existing test injected a recording transport, so nodemailer was
  never constructed and its TLS negotiation was exercised by nothing. Both mailers now follow the same two
  rules the exported `contact.php` client already did — credentials never unencrypted anywhere, messages
  never unencrypted to a remote host, loopback still allowed for the classic `localhost:25` relay — so a
  customer's guarantee no longer depends on which of the two SMTP clients happens to deliver their mail.

## [0.10.0] — 2026-08-02

### Fixed

- **A nav effect no longer outranks the author's own nav CSS.** A scheme selector reaches (0,4,1) —
  `.sw-nav-line-bottom .menu:not([class*="sw-nav-"]) a.active` — which no sensible author selector beats.
  Three clones out of eight shipped an accent-coloured current nav item against a plain-white original,
  and on one the agent had written exactly the right rule, at (0,2,2), and still lost. The schemes now
  ship in `@layer sw-effects`: layered declarations lose to ANY unlayered rule whatever its specificity,
  so the author always wins, while each scheme keeps its INTERNAL specificity and its own
  base → `:hover` → `.active` ordering still resolves as written. `:where()` was the alternative and is
  the wrong tool here — it would flatten those three and leave source order to decide.
- **The rest of the platform's visual defaults are zero-specificity too.** The component catalog has long
  promised that "every default is zero-specificity so utility classes still restyle it"; it was not true,
  and four clones shipped visibly wrong output because of it — a Ken Burns caption keeping a shadow it was
  told to drop, five brand logos at 73×73 against an original's 180×180, three contact fields carrying the
  SAME `w-[60%]` rendering 656/635/620px wide, a tab strip keeping a 16px gap the author had explicitly
  closed. Measured on the emitted stylesheet, rules an author cannot restyle went **56 → 37**; what stays
  firm is listed with a reason (Embla mechanics, the `<dialog>` box, the honeypot, the checkbox exception,
  our overrides of the vendored lightbox, anything expressing a state), and a test now walks the whole
  sheet on every run rather than trusting it.
- **A carousel label no longer costs it every style rule.** The stylesheet keyed on `data-sw-block` while
  the runtime enhanced `data-sw-component`, so `data-sw-block="Hero slider"` — a natural thing to write,
  since the editor uses that attribute as a human-readable label — removed all 78 carousel rules while the
  JS still ran. A blank hero, no error, no console warning. Carousel and lightbox CSS key on the component
  marker now.
- **Lazy images inside a slider actually load.** `loading="lazy"` in a carousel meant never: the browser
  defers until the image nears the SCROLLING viewport, and a slide two places along is translated sideways,
  not below the fold. An image that has not loaded has no intrinsic size either, so in a flex slide it
  collapsed to width 0 — an empty slot, not a placeholder. Measured: 3 of 13 slide images stuck at
  naturalWidth 0, and paging forward four times did not rescue them. The carousel now decides deferral from
  its own track, promoting the selected slide and its neighbours while distant slides stay lazy.
- **An opaque page background no longer buries a fixed background layer.** A `position:fixed; z-index:-1`
  video or image is a negative-z descendant of body, and body's own background paints AFTER it — so a hero
  backdrop was covered while still loading and playing behind it, reported twice as "the video is missing".
  The page colour sits on the root with body transparent, and `body{isolation:isolate}` makes body a
  stacking context so an authored body background cannot bury the layer either.
- **The header content offset is a value you can set, not a class you have to guess.** The only way to
  argue with the automatic offset was the PRESENCE of `.sw-top-padding` inside the wrapper, so that one
  class meant both "pad here" and "hands off, I did it myself". Reserve the space any other way and the
  platform added its own on top — 503px where the original had 251, under two different class names in the
  same clone — and "the bar clearance PLUS my own margin" could not be expressed at all. The amount is now
  `--sw-header-offset`, settable per page (`:root` in that page's `<style>`) or site-wide, defaulting to the
  bar height. `--sw-header-h` keeps its single meaning, so changing the offset no longer moves where
  jump-links land or where ScrollSpy thinks a section starts. The old sentinel still works, so no migration.
- **Content at the bottom of a page reveals.** The scroll-reveal line sits 20% up from the viewport bottom,
  which an element reaches by having content BELOW it to scroll past — the last things on a page have none,
  so they stayed at `opacity:0` permanently. Measured on a clone: three footer elements invisible forever,
  reported as missing content rather than a broken animation.
- **The date picker stays on its field.** Vanilla Calendar Pro positions from `window.scrollY` alone and
  never reads `body.scrollTop`, so on a page whose scroller is not the window — including the platform's own
  preview shell — the popup was placed once and then stranded: field at y=312, popup still painting at y=660.
- **A social icon can carry a weight.** `identity.social[].icon` fed `{{sw-icon}}` but forbade the `:weight`
  suffix that helper takes everywhere else, so a clone of a site with hairline glyphs shipped filled marks —
  its author tried `envelope:light` and got `400: invalid icon name`.
- **The audit's tablet viewport moved off 768px**, the single pixel where `@media (max-width:768px)` and
  Tailwind's `max-[768px]:` disagree — so the tool was rendering exactly where a page's two spellings of the
  same breakpoint describe different layouts.
- **An oversized image no longer kills a session unrecoverably.** An image past the model's 2000px
  many-image limit rejects the whole request; one agent died at 37 minutes and 124 turns with no way to resume.
- **The header content offset no longer assumes a fixed bar sits at the top**, which gave a design resting
  its bar at `calc(100dvh - 79px)` a phantom 79px band above a full-bleed hero.
- **Three untrue statements in the agent guide, two self-contradicting tool descriptions, and an MCP error
  that blamed a missing browser** for a selector that simply matched nothing.
- Six dead constants in the e2e specs that had been failing lint on `main`.


### Added

- **A "Send test message" action for instance and per-project SMTP.** The connection test proves the
  server accepts our login, which is not the same as proving mail arrives: a rejected sender address, a
  refused recipient, or an SPF/DKIM misalignment all pass `verify()` and then silently swallow every lead.
  Only a message that lands in a human's inbox catches those. **Agency staff** (instance admin or
  developer) may address it anywhere, defaulting to their own account email — they are the ones
  diagnosing deliverability, and often need to see how the mail lands somewhere else. **Everyone else gets
  their own account address and nothing else**: a project member is an invited client, and "make this
  server send a message to an address I choose" is not a capability a client should hold. That is enforced
  server-side, not by hiding the field — a hidden field is a suggestion, this is a rule — and the send path
  obeys the same encryption rules as a real submission, so it cannot become a way to push a message out in
  the clear that a form would refuse to send.
- **A "Test connection" button for instance and per-project SMTP.** Form delivery is best-effort by design:
  the submission is stored and the visitor thanked whether or not the mail leaves, which is right for the
  visitor and leaves the operator with no signal at all — the only trace of a broken SMTP was a line in the
  server log. Requiring encryption (above) turns a genuinely insecure server from quietly-working into
  failing, so there had to be somewhere that is visible at the moment someone configures it rather than
  weeks later when a lead goes missing. It opens a real session and authenticates, sending nothing, and
  reports causes an operator can act on ("does not offer STARTTLS … use 587 with STARTTLS, or 465 with
  implicit TLS enabled") without ever echoing the password or the server's banner.

- **`contact.php` can deliver over authenticated SMTP** — a fifth form delivery mode, `contactPhpSmtp`.
  It reuses the exported `contact.php` (same file, same dispatch by the hidden `_form` field) but sends
  through the project's own SMTP credentials instead of the host's `mail()`. The reason is deliverability:
  `mail()` on shared hosting sends from the host's IP with an unaligned envelope, so it routinely fails
  SPF/DKIM and lands in spam — and until now the only authenticated option was platform-routed, which made
  "the site must work without the platform" and "the mail must actually arrive" mutually exclusive.
  The SMTP client is ~90 lines of PHP rather than a vendored PHPMailer, whose thousands of lines and own
  CVE stream would ship into every exported site; it speaks EHLO, STARTTLS, AUTH PLAIN/LOGIN and DATA with
  explicit timeouts, so a black-holed host cannot hang a visitor's request.
  **Credentials never travel in the clear**: if the channel cannot be encrypted the client aborts instead
  of downgrading, TLS peer verification stays on for both the implicit-TLS and the STARTTLS path, and a
  relay with no user configured (nothing to leak) still works in plaintext. **Where the password lives**
  is fenced three ways — it is written only into the transient deploy payload and never into the published
  store (whose archive zip is member-readable on the premise that its bytes are already public, true of
  HTML and false of a credential), never onto a Git target (a password in a commit is permanent and
  replicated to every clone), and never inside the build worker (which runs `--network none` with no
  secrets by design). Every failure fails loud as a 409 rather than shipping a form that silently cannot
  send. Because the mode puts a real password on the destination host, it is a separate admin permission
  that `contactPhp` does not inherit.

### Security

- **The STARTTLS upgrade discards anything the server sent before the handshake** (RFC 3207 §6). PHP does
  not do this for us: `fgets()` over-reads past the `220` into a userland buffer that survives
  `stream_socket_enable_crypto()`, so bytes an on-path attacker appends to that line are read back later
  as though they had arrived *inside* the verified session. Measured against the real interpreter, a
  forged capability list plus an `235` acceptance injected into that buffer was enough to make the client
  complete a login dialogue with itself and report a message queued that no server ever received. TLS
  still protected the password — the attacker cannot read the encrypted stream — but silently losing form
  submissions is precisely the failure this mode exists to fix. A compliant server says nothing between
  the `220` and the handshake, so anything already buffered now aborts the send; data that instead arrives
  after the check is consumed as handshake input and fails it, leaving both orderings closed.
- **Nothing is delivered over an unencrypted session to a remote relay**, not only the credentials. Guarding
  the password alone still allowed the other half of a STARTTLS strip: an on-path attacker forges the EHLO
  reply *without* the STARTTLS capability, the upgrade is never attempted, and an unauthenticated relay then
  carried the visitor's submission — whatever the form collects — in the clear, while reporting success. A
  relay on the loopback interface has no on-path attacker by construction and still works in plaintext,
  which is the configuration that carve-out existed for; anywhere else now aborts. The credential rule is
  unchanged and separate: a password never goes out unencrypted, loopback included.
- **The SMTP credentials file is uploaded with an explicit `0600`** over SFTP. It was written `0600` on the
  build host, but a local mode does not travel — the uploaded file landed under the *remote* umask,
  commonly `644` on exactly the shared hosting this feature targets. (FTP has no permission concept at all;
  there the in-file PHP guard and the `.htaccess` deny rule remain the whole defence, so prefer SFTP.)
- **The deploy manifest is denied alongside the credentials.** It records the name, size and content hash of
  every uploaded file, so serving it announced that a site carries `sw-mail.config.php` and let a stranger
  confirm a guessed copy byte for byte. Denying one filename while another describes it is not a boundary.
- **Deploy protocols that may carry a live credential are an allowlist**, not a `git` blocklist. A blocklist
  only stops what it was told about; a transport added later — or a caller that forgets to pass one — would
  have shipped the password. Unknown protocols now fail closed with a 409.

- **Deploy payloads left behind by a killed process are swept at boot.** The credentials file is the only
  artifact in the system that puts a live password on the platform's own disk. Every deploy path already
  removed its payload in a `finally` — but a `finally` does not run through a SIGKILL, an OOM kill, or a
  host crash, which would leave the password in the OS temp dir indefinitely. The sweep is deliberately
  timid, since deleting a payload out from under a running deploy would break a site rather than protect
  one: only our own `sw-deploy-` prefix, only directly inside the temp dir, only entries older than six
  hours, and it never throws. Boot is the safe moment because this process has no deploy in flight yet.

### Tests

- **Every mail delivery path is now exercised end to end.** Four of the five delivery modes had no proof a
  message ever left the process: the two platform modes only ever saw an injected recording transport, and
  `contactPhp`'s host `mail()` had never once executed successfully anywhere — a test box has no MTA, so
  the only assertion available was the 502. The platform mailers now run against the same scripted SMTP
  server the exported `contact.php` is held to (one shared implementation, so the two cannot drift and the
  weaker one cannot quietly become the guarantee), across implicit TLS, STARTTLS and plaintext, covering
  auth mechanisms, certificate rejection, name resolution, and every misconfiguration that must fail fast
  rather than hang: `secure` on a plaintext port and off a TLS one, a refused connection, a name that does
  not resolve, a rejected password, a rejected recipient. `mail()` is executed for real by pointing PHP's
  `sendmail_path` at a capturing script, which also pins that a CRLF in a submitted field cannot inject a
  header. (`thirdParty` stays uncovered, correctly — the browser posts straight to a third party and the
  platform is not in the delivery path.)

### Fixed

- **The SMTP session has a whole-session deadline, not just a per-operation one.** A timeout on each wait
  does not bound their sum: a session is up to ten round trips, so a server answering just under the limit
  every time could hold a visitor's request for minutes — past the 30-60s `max_execution_time` typical of
  shared hosting, at which point the SAPI kills the script and the visitor gets the host's raw error page
  instead of contact.php's own 502. Each read now re-arms the socket with what is *left* of a 25s budget.
  Measured against a server that greets and then answers nothing: gives up in 3.0s on a 3s budget.
- **A display name containing RFC 5322 specials is quoted.** `sw_smtp_header` only encoded *non-ASCII*
  values, so an ordinary company name like `Acme, Inc.` went into `From:` unquoted — and an unquoted comma
  in a display-name is a mailbox separator, making the header parse as two addresses. Pure ASCII is not the
  same as safe.
- **The hCaptcha toggle no longer offers itself for modes it does nothing for.** The embed pass drops the
  widget for every non-platform-routed mode, but the editor only greyed the control out for `contactPhp` and
  `thirdParty`, so a `contactPhpSmtp` form showed a live switch with no effect.
- **The project SMTP panel appears for `contactPhpSmtp`, not only `userSmtp`.** Both modes send with the
  project's own credentials and read the same record, but the panel was gated on `userSmtp` alone — so an
  instance that enabled only the php mode (deliberately a separate permission) let an author choose it with
  nowhere to type a password, and the publish-time 409 pointed at settings that were not on screen.

## [0.9.0] — 2026-08-02

A ten-site clone run by ten neutral MCP agents. The dominant failure class was again the platform
**describing itself incorrectly** — silent, because the agent then builds on a false belief and the error
only surfaces in the finished clone. This release fixes the nine that cost the most, and repairs an E2E
suite that had rotted against four intentional product changes.

### Fixed

- **`clone_audit`'s clipping check compares against the ORIGINAL.** It measured something real — an
  element cut off by an ancestor's overflow is invisible to `getBoundingClientRect` — but could not tell a
  broken layout from a deliberate bleed, and gating on that ambiguity did real damage. To turn it green,
  agents replaced `<img>` elements with background-image divs (measured: 41 alt texts down to 6 on one
  page, 18 down to 4 on another), swapped an accordion's `max-width:0` slide-open for `display:none`, and
  shrank icons the design intentionally bleeds past a tile edge. Four fidelity regressions, no real defect
  among them; the check had been demoted to advisory as damage control. The missing input was always the
  source: a clip the ORIGINAL also makes is the design being ported. Both sides are now probed and the
  overlap subtracted, pairing on tag + clipped axis because a faithful native port has entirely different
  markup and selectors cannot pair across the two renders. It gates again when a source was probed, and
  stays advisory when there wasn't one — "couldn't look at the original" is not "the original clips
  nothing", and must not produce the same verdict.
- **Flat dataset entry values are folded into `values` instead of being silently stripped.** The guide
  called this "THE #1 MISTAKE", which is an admission that the shape is surprising rather than a defence
  of it. The failure was silent in the worst way: unknown keys were dropped, the row saved as `values:{}`,
  the write reported success, and the loop rendered nothing. `EntrySchema` has a closed envelope, so any
  other top-level key can only be a field value.
- **`list_media_folders` unions the folder records with the paths actually in use.** A folder record
  exists only for a folder someone explicitly created, so this returned almost nothing while the library
  was fully organised — measured on a real project: 1 record against 10 folders holding assets.
- **`POST /preview` renders the STORED page when handed only an id.** It used to render exactly the object
  it was given, so `{ id, path, title }` produced an empty page and an agent asking "show me this page"
  got back just the chrome. The lookup is a fallback, so a stub naming a page that doesn't exist is still
  a 400 rather than escaping as a repo 404.
- **`inspect_source` explains stripped `data-sw-*` attributes** instead of leaving the reader to infer
  their markup was wrong.

### Changed

- **`get_guide` is section-addressable.** The import guide is 54,564 characters — it overflowed the
  tool-output cap, spilled to a file and had to be re-read, at least once per agent. The plain call now
  returns a 2,055-character overview plus a section index, with the detail behind
  `section: pages | chrome | fidelity | verify | cleanup` (or `all`). The split is by extraction, never
  classification: a section claims a block only by matching its opening phrase, so a reworded lead falls
  into the always-returned default rather than vanishing.
- **`list_media` omits inline LQIP data URIs unless `?placeholders=1`.** Measured on a real project:
  28,176 of a 76,287-character response (36%) was base64 placeholder, useful only to a UI painting a
  blur-up thumbnail.
- **A `tabs-vertical` snippet recipe**, plus guide notes on the `:is()` specificity trap and on
  lazy-loading not conflicting with screenshot capture.

### Tests

- **The deployed-instance E2E suite is green again — 19 failures to 0.** Every failure was the suite
  asserting behaviour the platform deliberately stopped having, not a product defect: registration became
  invitation-only (and `e2e-deploy.sh` still flipped a setting that no longer exists, swallowing the
  failure); local hosting is opt-in via a `local` deploy target, so publishing then fetching
  `/sites/<slug>/` 404ed on success; the block-tree renderer was removed in #250, so a `Form` block
  rendered as "Unknown"; media URLs are flat since #708-711 and published assets carry a `?v=` token; and
  the invite peek stopped masking the email on purpose in #465. A new `e2e/helpers.ts` seeds users through
  the real invite → register → accept chain rather than a bypass.

## [0.8.0] — 2026-08-01

A third neutral clone run (advancedtechcc.com) surfaced four defects, three of which were the platform
**misdescribing itself**: the feature worked, the response or the documentation did not. All three failed
SILENTLY — no error, no marker — so the agent shipped a wrong page believing it was right. This release
makes each of them tell the truth.

### Fixed

- **`get_publish_status` advertised a URL it knew was dead.** `url` was returned unconditionally, so a
  project with no deploy target reported a `<slug>.<sitesDomain>` address that 404s — sitting right next
  to `localHosting: false`. The editor gates on that flag; MCP hands the object to an agent verbatim, and
  one duly reported a clone as "published at" an address that had never served anything. `status` is now
  the headline — **`"unpublished"` whenever no deploy target exists**, however many releases were built —
  `url` is non-null ONLY for Local Hosting (the one case where this app is the thing serving), and a
  `reason` says what to do about it.
- **Dataset entries rendered ALPHABETICALLY BY ID.** Entries sort by `order ?? +Infinity`, which is right
  for the editor — drag-reorder stamps every row — but meant rows written over the API all tied at
  infinity and fell back to the id tie-break. Badges came out Advisor→Partner→Silver; nine client logos
  ran a–z. New entries are now numbered in **write order**, a full re-PUT that omits `order` keeps its
  position, and appending to a legacy unordered dataset backfills it first so the new row cannot leapfrog
  its siblings. Drag-and-drop in the editor remains the canonical way to reorder, and still wins.
- **`{{#sw-pick-entry}}` silently rendered NOTHING.** The authoring reference documented
  `{{#sw-pick-entry "dataset" id}}`, but the helper only ever accepted the entries ARRAY — a string is not
  an array, so it fell straight to the `{{else}}` branch with no error and no marker, and two team members
  vanished from a page. The reference is corrected AND the helper now also resolves a bare slug against
  the root dataset map (own-property lookup only), so both forms work.
- **`.loading` killed any authored aspect ratio.** `:is(iframe, img, video, embed, object).loading` is
  specificity **(0,1,1)** — `:is()` takes the specificity of its most specific argument — so it outranked
  every `.aspect-*` utility at (0,1,0). Folding `aspect-ratio: auto` into it (there to undo daisyUI's
  square `.loading`) made an authored `aspect-video` impossible to honour, and a 16/9 lazy embed published
  at the 150px bare-iframe default. The reset now lives in its own rule scoped
  `:not([class*="aspect-"])`, so daisyUI is still neutralised while the author's ratio wins. Measured in a
  browser: 1040×150 → **1040×585 (16 / 9)**, and a `.loading` image with no aspect utility still resets to
  auto.

### Added

- **`previewUrl` on `get_page` and `list_pages`.** There was no way for an agent to SEE a page it had just
  written unless the project happened to have a deploy target. Every page now carries a signed draft
  preview URL that needs no login and no publish. It is composed from `pagePath` — the parent-chain route
  the publisher itself uses — not the page's own last-segment `path`, so a child page resolves to
  `/services/audit` rather than `/audit`; and it is omitted entirely on an instance with no preview root,
  since those routes would not exist there.

## [0.7.0] — 2026-07-31

Cloning a second real site (ost-noack.de) with a neutral, uncoached agent surfaced six new friction
items. This release closes them — and, where the fix could be structural rather than documentary, makes
the failure impossible rather than merely described.

### Changed

- **The sticky-header modes are POSITIONAL only** (`none` / `pinned` / `hide-on-scroll`). The `shrink`
  mode is RETIRED: it condensed `#main-nav .navbar`, so it only ever worked for the stock DaisyUI recipe
  and silently did nothing on a hand-authored header while still appearing to be enabled. The platform
  now ships a scroll effect only when it is STRUCTURE-INDEPENDENT — sliding the whole landmark is,
  condensing is not, because it must know which row collapses. Any visual scroll response is authored
  against `html.sw-scrolled`; the effects guide and editor Library carry a copy-paste recipe, and the
  example project demonstrates it in its own CSS.
  A stored `shrink` STILL PARSES and behaves as `pinned` — removing it from the schema enum would make
  `WebsiteSettingsSchema.parse` reject the whole settings object, not just the header.
- **`html.sw-scrolled` and `--sw-header-h` now ship for EVERY site**, in every mode including a static
  header. The hook used to exist only for the two modes the platform styled itself, so the authors who
  most needed it — anyone with a custom header — were the ones who could not reach it. The spacer,
  anchor offset and fixed positioning stay mode-gated (a static header must not gain a phantom offset).
- **The anchor-rest sync is generic**, no longer gated on one mode: it measures the SCROLLED bar and pins
  `scroll-padding-top` to it, so a hand-authored collapse lands in-page anchors correctly too.
- **Verification tools are ordered rather than presented as peers** — `clone_audit` is step 1,
  `visual_audit` is step 2 and the terminator; `compare_to_source` / `fidelity_check` / `compare_regions`
  are marked SPECIALISED with the condition that justifies each. A real agent had used two of the five
  and ignored the others across 23+ documentation mentions.

### Added

- **`data-sw-text` / `-html` / `-href` / `-src` / `-bg` can bind `website.data.<path>`** — the site-wide
  store — and those leaves are click-to-edit in the preview. Chrome slots (mainNav / footer / bottom) are
  not a page and so had NO editable rich leaf at all: the only non-page store was `data-sw-translate`,
  which is plain text. A clone needing one editable block in a global modal had to shred it into six
  translate keys. Scoped deliberately to `website.data`, so a directive can never address
  `identity.colors` or a deploy secret.
- **`clone_audit` fails on visually CLIPPED elements**, naming the clipper and the percentage lost. This
  is the defect class every natural measurement misses: `getBoundingClientRect` returns the layout box
  whether or not an ancestor clips it, so a half-visible logo reports full size — and when the clipper is
  injected by a component runtime it is absent from the authored source too.

### Fixed

- **DaisyUI's `modal` and `tab` components are no longer shipped** in rendered-site CSS. They collided
  with the platform's own `data-sw-component="modal"` / `"tabs"` primitives, and the collision failed
  SILENTLY: the modal runtime moves the author's classes onto the body it builds, so a DaisyUI `.modal`
  landed there and is `visibility:hidden` without `.modal-open` — which the platform never adds. The
  dialog opened full-viewport with every child invisible and no console error. Excluding the components
  makes those class names inert rather than harmful. The exclusion is surgical: `table` survives.
- **The agent guide no longer claims the runtime measures `--sw-header-h`.** It does not — the token is a
  hardcoded constant sized for the stock recipe. That one false sentence produced the same
  content-behind-the-header bug twice; both author surfaces now say it must be overridden for a taller
  custom header.
- **The carousel's injected `[data-sw-part="container"]` and the edge-arrow `::before` hover overlay are
  documented** in the component catalog — both are invisible in the authored source, so restyling the
  element an author would reach for has no effect.

## [0.6.0] — 2026-07-31

Everything in this release came from one exercise: cloning a real site (business.na) end to end and
logging every place the platform fought back. Twenty-one items were recorded; twenty are fixed here and
in 0.5.0, and one was declined on purpose.

### Added

- **`inspect_source`** — measure the LIVE original: real computed styles, rects and settled markup for the
  selectors you name. The only tool that returns NUMBERS for the source, and the only way to read chrome a
  site builds in JavaScript (the stored import has none). `side:"build"` measures your clone the same way.
- **`patch_page`** and `?merge=1` for pages — send only the fields you are changing. A page write was a
  total replace, so relabelling a nav entry silently wiped `source`, `status`, `order`, `parent` and the
  `data.swImport` marker every fidelity tool depends on.
- **`delete_content_bulk({ kind, ids })`** — up to 200 ids in one call, with a per-id result, so clearing
  up after an import is not one request (and one rate-limit slot) per row.
- **Asynchronous website import.** `import_website` now returns a job id immediately and the crawl runs in
  the background; poll the new **`import_status`** tool. A real crawl takes minutes, so the call used to
  time out client-side while the import went on to succeed on the server — leaving no job id, no progress
  and no safe way to retry.
- **`renderMode: "always"`** on import — render every page, not only one that looks client-rendered. A
  server-rendered site that assembles its header or footer in JavaScript was stored pre-JS, so that chrome
  was simply missing from the import with nothing reporting it.
- **`identity.cssTokens`** — free-form CSS custom properties (`--sw-<key>`) for the values the colour,
  spacing and radius records cannot express: a gradient, an elevation ramp, a shared easing curve. Editable
  in Corporate Identity → CSS tokens, with inline validation.
- **`{{sw-stagger @index [step] [max]}}`** — the per-item reveal delay for a loop. The effects guide has
  always recommended staggering a list, and templates have no arithmetic, so the recipe could not actually
  be written. Capped by default, because a long grid whose last card waits seconds reads as a stuck page.
- **`website.cspOrigins`** — allow-list a third-party origin (a captcha, a font host, a map) without
  enabling the consent manager or planting a decoy tag.
- **`?summary=1`** on content lists — metadata only, with the omitted bodies described. A 22-page site's
  page list was 337 KB, past the tool-output ceiling, which made the first call of a clone impossible.

### Changed

- **Writes answer with a receipt** (`{ kind, id, bytes, created, changed }`) instead of echoing the stored
  entity. A settings write returned ~9 KB every time, including a one-field patch. `changed` is a real
  diff, so an empty list tells you the write was a no-op — something the echo never made obvious.
- **Author `criticalCss` now wins a specificity tie** against the platform component sheets, instead of
  silently losing every one.
- **The scroll-reveal trigger** no longer gates on a fraction of the element, so a tall section reveals on
  time; new `data-sw-offset` moves the line.
- **A named system font is honoured.** A slot set to `Verdana`/`Georgia` was silently dropped to the
  default sans — including slots the importer itself writes, so an imported site's body font came out wrong.
- **`clone_audit`** counts editable directives across the template-resolved source and every composed
  snippet, so a template- or snippet-driven page can pass the gate at all.
- **The site CSP is enforced only where the platform is at risk.** It was baked into every exported page,
  where it protects nobody the platform owns and breaks fonts, analytics and maps.
- **Dataset inference is off by default.** Guessing collections from markup shape produced junk more often
  than real datasets; an agent reading the page authors them far better. Still available behind a flag.
- **`nav.order` is retired.** One page-tree `order` governs the pages list and every menu. The editor's two
  number inputs are gone — they wrote a field that `order` always beat, so typing in them did nothing. A
  legacy value is promoted on the next save, so nothing moves.
- **The importer no longer forces a back-to-top control on.** It is enabled only when the source actually
  had one — otherwise a clone gained a control the original never had, invisible to any screenshot.
- **The imported preloader style is read from the loader itself**, not from the whole site, so a spinning
  ring is no longer imported as a progress bar.
- **The foundation import carries the source's `:root` custom properties** into `criticalCss` under their
  original names, so a declaration copied from the original still resolves.

### Fixed

- **An unknown helper is rejected at save**, naming it and its position. Rendering stays lenient, but the
  marker it emits is invisible inside an attribute — where the missing-arithmetic case landed — so nothing
  reported it.
- **The icon reference contradicted the engine**: it described a bare name as a Lucide line glyph when the
  engine resolves a filled Phosphor glyph, so following the reference got the weight wrong every time.
- **A named font slot, `page.data.swImport`, and omitted settings slots** survive the writes that used to
  drop them.

### Security

- **`identity.cssTokens` values pass a deliberately narrow gate.** Function syntax is permitted so a
  gradient can be a token at all, while anything that could leave the declaration (`;{}<>`, backslash,
  control characters, comment markers, unbalanced parentheses) or fetch a resource (`url()`, `src()`,
  `image-set()`, `element()`, `expression()`, `@import`, vendor prefixes included) is refused. Invisible
  format characters are refused too. One shared predicate backs the schema, the renderer and the importer.
- **Import jobs are readable only within their own project.** Job ids are short and sequential, so the id
  alone is never sufficient, and the polled view is built field by field so internals cannot leak.
- **A bulk delete reports only domain errors.** Anything unexpected is logged and reported generically, so
  a driver message cannot ride out through a per-id result.

## [0.5.0] — 2026-07-28

### Added

- **Animated platform background** — an admin can set a WebGL shader background that renders behind the
  whole editor **and** the login screen (served pre-auth from `GET /auth/config`, so the sign-in page is
  skinned too). The picker keeps its Speed / Intensity / interactive / overlay controls, and a new **AUTO**
  colour token makes a background track the active light/dark theme surface instead of pinning one colour.
- **Project favicon in the editor header** — the top-nav brand mark becomes the open project's favicon
  (with a generic-globe fallback), and the project selector drops the slug and is sized like the tabs. The
  selector list gained the favicon, the live URL, sorting, and more width; a clone now prefills its
  production URL.
- **Smooth in-page scrolling by default**, and the agent reference now enumerates all 15 dataset field
  types so an MCP client can pick the right one without guessing.

### Changed

- **Back-to-top moves to the bottom-right corner**, and a modal's auto-close gained the waves ripple.
- The Clone-with-AI modal was removed — clones run through the MCP `import_website` → `clone_site` tools.

### Fixed

- **A concurrent import retry no longer kills the server** — a double-send in an async route raised
  `ERR_HTTP_HEADERS_SENT` and took the process down.
- **Scroll behaviour, platform-wide** — back-to-top was dead in the preview; scrollspy missed its own
  anchor target and let a nav link pointing at a `<dialog>` or hidden element hijack the active state;
  anchors now rest flush under the shrink header.
- **Lazy `data-src` embeds keep their CSP + consent gating**, and the authoring guides now mandate the
  platform lazy attribute for iframes.

### Security

Findings from a full security review of the platform ([#754]).

- **SSRF with data exfiltration via `media/import-url`** (also reachable as the `import_image` MCP tool).
  The route's guard was a string-level check that never resolved DNS, so any hostname with a private A
  record passed — and the response was stored as a retrievable media asset, making it a read of internal
  services rather than a blind request. It now uses the connect-pinned fetcher (resolve once, reject
  private, connect to the pinned IP, re-guard every redirect hop) that the rest of the codebase already
  used. Refusal reasons are deliberately collapsed so the response can't be an internal-DNS oracle.
- **Rich-text values are sanitized before they reach the editor DOM.** A dataset value can be written by a
  lower-privileged actor (an invited client, an API key, the agent loop) and was loaded into the editor
  with the viewing admin's session; the published-site allowlist now runs there too. The editor CSP had
  been the only barrier.
- **The private-address guard now judges IPv6 forms that embed an IPv4** — NAT64, IPv4-compatible and
  6to4 could smuggle a private v4 past it.
- **Login brute-force protection gained a per-account budget** on top of the per-IP one, bounding a
  rotating-IP attack on a single account. Deliberately loose, so it is a backstop rather than a lockout an
  attacker could weaponise; failed sign-ins remain indistinguishable for known and unknown addresses.
- **Dependencies: 11 advisories (2 high) → 2 (0 high)**, with the audit exemption list emptied — all three
  entries were stale or were plain HIGHs that were simply fixable. Fixes are pinned in `pnpm.overrides` so
  the audit keeps telling the truth; the two remaining are documented with why they are unreachable.

## [0.4.0] — 2026-07-25

### Added

- **Background textures** — a new **Textures** card in the System Library opens a picker over ~396
  transparent, tileable overlay textures. Pick a background colour (a CI token or custom) and a texture,
  then copy the CSS (`background-color: var(--sw-color-*); background-image: url(...)`) onto any element,
  a page `<style>`, or the site-wide critical CSS. Because the textures are transparent, the colour shows
  through, so one asset re-tints with the brand + light/dark theme. The URL resolves in the editor
  previews **and** in exported/deployed static sites (the publish build rewrites it to a self-contained
  `_assets/_textures/` copy and materialises only the referenced textures). MCP agents can find textures
  and get the ready-to-paste CSS via a new **search_textures** tool.

## [0.3.0] — 2026-07-24

### Added

- **Copy media URLs + smarter file icons** — the File Manager now has a one-click **Copy URL** on every
  asset and, for images, a panel of copyable delivery URLs (original + responsive sizes); file rows show
  type-aware icons keyed off the real stored file kind (PDF, font, CSS, JS, video, …), independent of the
  display name. A rename doubles as the image's default **alt** text. Long filenames truncate instead of
  overflowing, and the recycle bin gained an **Empty** action.
- **Version in System Settings** — the System Settings modal header now shows the running instance version
  (from `GET /version`), with a subtle "update available" link to the release notes when a newer version
  exists.
- **Dark mode** — the editor now has a full dark theme with a **light / dark / auto** (follow-OS) switcher
  in the account (person-icon) menu. The choice is remembered per browser and applied before first paint,
  so there's no light flash on load. Every editor surface — the shell, header, panels, drawers, modals,
  forms, inputs, menus, the page/settings/dataset editors, the library, and the page-audit report — was
  given a dark treatment; the configurable brand accent colours, the code editor, and the site previews
  are unchanged. Several low-contrast labels and hints were also darkened in **light** mode for legibility.
- **Upgrade-path guard** — the app stamps the data-migration generation it has applied (in SQLite's
  `PRAGMA user_version`) and, on boot, refuses to start if the instance is *older* than the oldest
  one-time data migration this build still ships (i.e. a required migration was removed in a newer
  release and jumping straight here would silently skip it). Instead of half-migrating, it leaves the
  data untouched and serves a clear maintenance page — in the container logs (`[sitewright/upgrade]`)
  **and** in the browser (a 503 page explaining the stepped-upgrade path). No-op today (nothing has
  been removed); it only ever engages once an old migration is pruned in a future release.

### Changed

- **Short media IDs + single-folder `/media` layout** — a newly-uploaded media asset now gets a short
  6-character id and is stored/served FLAT: `/media/<slug>/<id>-<name>` in the URL and
  `<slug>/<id>-<name>` on disk, so all of a project's assets share one folder instead of one folder per
  asset, and IDs are compact. Raw non-image uploads (a `.js`, `.svg`, `.html`, etc.) are still served
  download-only; only genuine imported scripts/stylesheets/SVGs serve inline (the delivery route now
  dispatches on the asset's stored kind, not its file extension). A one-time boot migration converts
  every EXISTING asset to the flat short-id scheme — moving its on-disk binaries, re-keying its record
  (soft-deleted/recycle-bin state preserved), and rewriting every reference across live content **and**
  revision history — so a project's media is single-folder + short-id everywhere with no mixed shapes.
  The migration is idempotent, snapshots the DB before its first rewrite, and runs before the server
  accepts requests; the first boot after upgrading logs its progress under `[sitewright/migrate]`.
- **Flat exported media layout** — a published/deployed site now bundles every media asset into a
  single flat `_assets/` directory (`_assets/<alias>-<name>-<size>.<ext>`) instead of one folder per
  asset (`_assets/<id>/…`). SFTP/FTP deploys create one directory instead of one-per-asset, which
  removes a per-asset `mkdir`/`ensureDir` round-trip and speeds up uploads. The `<alias>` is a short,
  stable prefix derived from the asset id, so incremental deploys stay stable after the first publish.
  **Note:** the first publish/deploy after upgrading re-uploads every media file once (their paths
  change) and prunes the old `_assets/<id>/…` files; subsequent deploys are incremental again.
- **Simpler, more robust SFTP deploys** — the SFTP uploader now always uses the direct per-file path
  (concurrent `fastPut`). The SSH capability probe and the tar-over-SSH fast path were removed: the
  flat `_assets/` layout erased the per-directory savings the tar path existed for, and the probe
  added a round trip and could hang on servers that mis-advertise SSH exec. The connection handshake
  timeout was also raised (15s → 60s) so a slow or distant server isn't dropped before the transfer
  starts.
- **System Library drawer** — the code-first Library reference was consolidated from a long flat list of
  17 entries into 9 icon-led cards across three labelled groups (Reference · Assets · Builders & Studios),
  with one consistent accent colour per group. The Icons, Brand-icon and Flag galleries are now one tabbed
  "Icons & flags" browser; the effect-directive galleries fold into the SiteWright Components reference. The
  animated-background picker no longer scrolls horizontally and its controls were tidied.

### Security

- **Patched HIGH dependency advisories** — bumped or overrode dependencies flagged with HIGH-severity
  path-traversal or denial-of-service advisories: `@fastify/static` → v10 (route-guard bypass via `..`),
  plus `postcss`, `find-my-way`, `brace-expansion`, `shell-quote`, `js-yaml`, and `fast-uri`.

## [0.2.0] — 2026-07-21

An editor UX + authoring-polish pass across the settings, forms, and page-editing surfaces.

### Added

- **Page Audit tab** — the Lighthouse speed + SEO audit moved out of the right-rail side-panel into the
  page editor as a third mode of the Code/Content toggle. It shows the page's SEO head fields, a
  Desktop/Mobile run control, and a PageSpeed-style report: circular category gauges, Core Web Vitals
  metrics with explanatory tooltips, and ranked findings with colour-coded tags + actionable-advice
  tooltips. (Audit findings now also carry Lighthouse's how-to-fix description.)
- **Preview split button** — the Preview button gained a dropdown (like Deploy) with "Preview share
  links", which now open in a dedicated modal.

### Changed

- **Tabbed modals** — the Project Settings modal (General / AI Assistant — per-project AI config moved
  here from Website Settings) and the enlarged System Settings modal (General / Integrations / AI /
  Security / Ops / Agents) are now organized into tabs.
- **Settings menu** — grouped into ADMINISTRATION (admins) and PROJECT sections; **Team → Administrators**
  and **Clients → Project Members** for clarity.
- **Editor polish** — Corporate Identity + Website Settings section headers now read as emphasized
  uppercase bands; Forms rows are fully clickable with the standard gradient-hover + ripple; keyed
  translations in Website Settings are listed alphabetically.
- **Native cart-checkout validation** — the mini-shop order/channel forms use the browser's native
  required/format validation (consistent with the Form component), backed by the server-side check.
- **Example project i18n** — footer/cookie translation keys are grouped by dot-namespacing
  (`footer_studio` → `footer.studio`).

### Removed

- The standalone **Speed & SEO** side-panel (superseded by the Page Audit tab).

## [0.1.0] — 2026-07-20

First tagged release + the production-readiness work.

### Added

- **Release pipeline** — pushing a `vX.Y.Z` tag builds the runtime image and publishes it to GHCR
  (`ghcr.io/sitewright-cms/sitewright:X.Y.Z` + `:latest`), then creates a GitHub Release. The image version
  is baked in and reported at `GET /version`.
- **Liveness + readiness probes** — `GET /health` (process up) and `GET /ready` (DB reachable → 503 on
  failure), plus a Dockerfile `HEALTHCHECK`.
- **Opt-in HSTS** — an admin instance setting (default off) with `includeSubDomains` / `preload` /
  apply-to-served-sites controls.
- **WAL-safe pre-migration DB snapshots** — before applying a pending migration the app snapshots the SQLite
  DB to `<data>/backups/*.pre-migration.bak` so a bad migration can be rolled back; retention is admin-set.
- **Admin ops settings** — server log level (live-applied) and DB backup management (storage sizes + purge).

### Changed

- **Hardened-by-default posture** — `NODE_ENV` defaults to `production` when unset; Secure cookies + the
  `__Host-` prefix + the WebAuthn relying-party are derived from `SW_PUBLIC_URL`.
- **Simplified environment** — one validated config resolver; `SW_DATA_DIR` and `SW_PUBLIC_URL` are the two
  primary knobs (the per-root `MEDIA_ROOT` / `PUBLISH_ROOT` / `PREVIEW_ROOT` / `SOURCE_REF_ROOT` overrides were
  retired).
- **Slow-loris mitigation** — a request-receive timeout on the HTTP server.

[Unreleased]: https://github.com/sitewright-cms/sitewright/compare/v0.94.0...HEAD
[0.94.0]: https://github.com/sitewright-cms/sitewright/compare/v0.93.1...v0.94.0
[0.93.1]: https://github.com/sitewright-cms/sitewright/compare/v0.93.0...v0.93.1
[0.93.0]: https://github.com/sitewright-cms/sitewright/compare/v0.92.0...v0.93.0
[0.92.0]: https://github.com/sitewright-cms/sitewright/compare/v0.91.4...v0.92.0
[0.91.4]: https://github.com/sitewright-cms/sitewright/compare/v0.91.3...v0.91.4
[0.91.3]: https://github.com/sitewright-cms/sitewright/compare/v0.91.2...v0.91.3
[0.91.2]: https://github.com/sitewright-cms/sitewright/compare/v0.91.1...v0.91.2
[0.91.1]: https://github.com/sitewright-cms/sitewright/compare/v0.91.0...v0.91.1
[0.91.0]: https://github.com/sitewright-cms/sitewright/compare/v0.90.1...v0.91.0
[0.90.1]: https://github.com/sitewright-cms/sitewright/compare/v0.90.0...v0.90.1
[0.90.0]: https://github.com/sitewright-cms/sitewright/compare/v0.89.0...v0.90.0
[0.89.0]: https://github.com/sitewright-cms/sitewright/compare/v0.88.0...v0.89.0
[0.88.0]: https://github.com/sitewright-cms/sitewright/compare/v0.87.0...v0.88.0
[0.87.0]: https://github.com/sitewright-cms/sitewright/compare/v0.86.1...v0.87.0
[0.86.1]: https://github.com/sitewright-cms/sitewright/compare/v0.86.0...v0.86.1
[0.86.0]: https://github.com/sitewright-cms/sitewright/compare/v0.85.0...v0.86.0
[0.85.0]: https://github.com/sitewright-cms/sitewright/compare/v0.84.1...v0.85.0
[0.84.1]: https://github.com/sitewright-cms/sitewright/compare/v0.84.0...v0.84.1
[0.84.0]: https://github.com/sitewright-cms/sitewright/compare/v0.83.1...v0.84.0
[0.83.1]: https://github.com/sitewright-cms/sitewright/compare/v0.83.0...v0.83.1
[0.83.0]: https://github.com/sitewright-cms/sitewright/compare/v0.82.0...v0.83.0
[0.82.0]: https://github.com/sitewright-cms/sitewright/compare/v0.81.0...v0.82.0
[0.81.0]: https://github.com/sitewright-cms/sitewright/compare/v0.80.0...v0.81.0
[0.80.0]: https://github.com/sitewright-cms/sitewright/compare/v0.79.0...v0.80.0
[0.79.0]: https://github.com/sitewright-cms/sitewright/compare/v0.78.1...v0.79.0
[0.78.1]: https://github.com/sitewright-cms/sitewright/compare/v0.78.0...v0.78.1
[0.78.0]: https://github.com/sitewright-cms/sitewright/compare/v0.77.0...v0.78.0
[0.77.0]: https://github.com/sitewright-cms/sitewright/compare/v0.76.1...v0.77.0
[0.76.1]: https://github.com/sitewright-cms/sitewright/compare/v0.76.0...v0.76.1
[0.76.0]: https://github.com/sitewright-cms/sitewright/compare/v0.75.0...v0.76.0
[0.75.0]: https://github.com/sitewright-cms/sitewright/compare/v0.74.0...v0.75.0
[0.74.0]: https://github.com/sitewright-cms/sitewright/compare/v0.73.0...v0.74.0
[0.73.0]: https://github.com/sitewright-cms/sitewright/compare/v0.72.0...v0.73.0
[0.72.0]: https://github.com/sitewright-cms/sitewright/compare/v0.71.0...v0.72.0
[0.71.0]: https://github.com/sitewright-cms/sitewright/compare/v0.70.0...v0.71.0
[0.70.0]: https://github.com/sitewright-cms/sitewright/compare/v0.69.0...v0.70.0
[0.69.0]: https://github.com/sitewright-cms/sitewright/compare/v0.68.0...v0.69.0
[0.68.0]: https://github.com/sitewright-cms/sitewright/compare/v0.67.0...v0.68.0
[0.67.0]: https://github.com/sitewright-cms/sitewright/compare/v0.66.0...v0.67.0
[0.66.0]: https://github.com/sitewright-cms/sitewright/compare/v0.65.0...v0.66.0
[0.65.0]: https://github.com/sitewright-cms/sitewright/compare/v0.64.0...v0.65.0
[0.64.0]: https://github.com/sitewright-cms/sitewright/compare/v0.63.0...v0.64.0
[0.63.0]: https://github.com/sitewright-cms/sitewright/compare/v0.62.0...v0.63.0
[0.62.0]: https://github.com/sitewright-cms/sitewright/compare/v0.61.0...v0.62.0
[0.61.0]: https://github.com/sitewright-cms/sitewright/compare/v0.60.0...v0.61.0
[0.60.0]: https://github.com/sitewright-cms/sitewright/compare/v0.59.0...v0.60.0
[0.59.0]: https://github.com/sitewright-cms/sitewright/compare/v0.58.0...v0.59.0
[0.58.0]: https://github.com/sitewright-cms/sitewright/compare/v0.57.0...v0.58.0
[0.57.0]: https://github.com/sitewright-cms/sitewright/compare/v0.56.0...v0.57.0
[0.56.0]: https://github.com/sitewright-cms/sitewright/compare/v0.55.0...v0.56.0
[0.55.0]: https://github.com/sitewright-cms/sitewright/compare/v0.54.0...v0.55.0
[0.54.0]: https://github.com/sitewright-cms/sitewright/compare/v0.53.0...v0.54.0
[0.53.0]: https://github.com/sitewright-cms/sitewright/compare/v0.52.1...v0.53.0
[0.52.1]: https://github.com/sitewright-cms/sitewright/compare/v0.52.0...v0.52.1
[0.52.0]: https://github.com/sitewright-cms/sitewright/compare/v0.51.1...v0.52.0
[0.51.1]: https://github.com/sitewright-cms/sitewright/compare/v0.51.0...v0.51.1
[0.51.0]: https://github.com/sitewright-cms/sitewright/compare/v0.50.1...v0.51.0
[0.50.1]: https://github.com/sitewright-cms/sitewright/compare/v0.50.0...v0.50.1
[0.50.0]: https://github.com/sitewright-cms/sitewright/compare/v0.49.0...v0.50.0
[0.49.0]: https://github.com/sitewright-cms/sitewright/compare/v0.48.0...v0.49.0
[0.48.0]: https://github.com/sitewright-cms/sitewright/compare/v0.47.0...v0.48.0
[0.47.0]: https://github.com/sitewright-cms/sitewright/compare/v0.46.0...v0.47.0
[0.46.0]: https://github.com/sitewright-cms/sitewright/compare/v0.45.0...v0.46.0
[0.45.0]: https://github.com/sitewright-cms/sitewright/compare/v0.44.0...v0.45.0
[0.44.0]: https://github.com/sitewright-cms/sitewright/compare/v0.43.0...v0.44.0
[0.43.0]: https://github.com/sitewright-cms/sitewright/compare/v0.42.0...v0.43.0
[0.42.0]: https://github.com/sitewright-cms/sitewright/compare/v0.41.0...v0.42.0
[0.41.0]: https://github.com/sitewright-cms/sitewright/compare/v0.40.1...v0.41.0
[0.40.1]: https://github.com/sitewright-cms/sitewright/compare/v0.40.0...v0.40.1
[0.40.0]: https://github.com/sitewright-cms/sitewright/compare/v0.39.1...v0.40.0
[0.39.1]: https://github.com/sitewright-cms/sitewright/compare/v0.39.0...v0.39.1
[0.39.0]: https://github.com/sitewright-cms/sitewright/compare/v0.38.0...v0.39.0
[0.38.0]: https://github.com/sitewright-cms/sitewright/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/sitewright-cms/sitewright/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/sitewright-cms/sitewright/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/sitewright-cms/sitewright/compare/v0.34.0...v0.35.0
[0.34.0]: https://github.com/sitewright-cms/sitewright/compare/v0.33.0...v0.34.0
[0.33.0]: https://github.com/sitewright-cms/sitewright/compare/v0.32.1...v0.33.0
[0.32.1]: https://github.com/sitewright-cms/sitewright/compare/v0.32.0...v0.32.1
[0.32.0]: https://github.com/sitewright-cms/sitewright/compare/v0.31.1...v0.32.0
[0.31.1]: https://github.com/sitewright-cms/sitewright/compare/v0.31.0...v0.31.1
[0.31.0]: https://github.com/sitewright-cms/sitewright/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/sitewright-cms/sitewright/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/sitewright-cms/sitewright/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/sitewright-cms/sitewright/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/sitewright-cms/sitewright/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/sitewright-cms/sitewright/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/sitewright-cms/sitewright/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/sitewright-cms/sitewright/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/sitewright-cms/sitewright/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/sitewright-cms/sitewright/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/sitewright-cms/sitewright/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/sitewright-cms/sitewright/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/sitewright-cms/sitewright/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/sitewright-cms/sitewright/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/sitewright-cms/sitewright/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/sitewright-cms/sitewright/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/sitewright-cms/sitewright/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/sitewright-cms/sitewright/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/sitewright-cms/sitewright/compare/v0.12.4...v0.13.0
[0.12.4]: https://github.com/sitewright-cms/sitewright/compare/v0.12.3...v0.12.4
[0.12.3]: https://github.com/sitewright-cms/sitewright/compare/v0.12.2...v0.12.3
[0.12.2]: https://github.com/sitewright-cms/sitewright/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/sitewright-cms/sitewright/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/sitewright-cms/sitewright/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/sitewright-cms/sitewright/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/sitewright-cms/sitewright/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/sitewright-cms/sitewright/compare/v0.8.0...v0.9.0
[#754]: https://github.com/sitewright-cms/sitewright/pull/754
[0.8.0]: https://github.com/sitewright-cms/sitewright/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/sitewright-cms/sitewright/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/sitewright-cms/sitewright/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/sitewright-cms/sitewright/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/sitewright-cms/sitewright/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/sitewright-cms/sitewright/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/sitewright-cms/sitewright/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sitewright-cms/sitewright/releases/tag/v0.1.0
