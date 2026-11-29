# docs-media: the SiteWright website's screenshots and screen videos

The SiteWright website, the built-in example project (`apps/api/example_projects/sitewright/`), shows the editor in 61
**media slots**: entries of its `media_slots` dataset, each an image or a video with a poster. These scripts make them:
they film a throwaway capture instance by script, finish the videos with
[OpenScreen](https://github.com/getopenscreen/openscreen) (MIT), and upload the results into the website project.

The captures show a client site, the Northwind Web Studio project from `apps/api/test/fixtures/northwind-bundle/`,
never a real instance: no real projects, branding or people.

## What you need

- **The DinD host** and `scripts/e2e-deploy.sh`, for the capture slot.
- **Playwright's full Chromium:** `pnpm -F @sitewright/editor exec playwright install chromium`, or set
  `CAPTURE_CHROME`. Leave `PLAYWRIGHT_BROWSERS_PATH` unset.
- **For videos:**
  - an X display (`Xvfb`);
  - `ffmpeg` with libx264;
  - Mesa's software Vulkan driver (`mesa-vulkan-drivers`), for OpenScreen's export without a GPU;
  - OpenScreen itself: `scripts/docs-media/setup-openscreen.sh` puts the pinned, checksum-verified release in
    `.tools/` (git-ignored) and lists any missing system package.

## Making the media

1. **Start a capture slot** from the code to show (`pnpm build` first), with the admin the scripts sign in as:

   ```sh
   SW_E2E_ADMIN_EMAILS=lena@northwind.example SW_E2E_ADMIN_PASSWORD=Pw-secret-1 \
     scripts/e2e-deploy.sh up --no-build      # or: up --image ghcr.io/sitewright-cms/sitewright:<version>
   export CAPTURE_BASE=http://dind.local:<its port>
   ```

   The slot seeds the SiteWright website, as every new installation does. Leave it there; the scenes open Northwind by
   name.

2. **Base fixtures.** Run `node scripts/docs-media/seed-base.mjs`, then
   `node scripts/docs-media/seed-batch2.mjs complete`.
   - `seed-base.mjs` imports the Northwind fixture through the editor's own zip import, sets the platform name, adds
     three preview share links and a case-study page, and publishes once. All of it goes through the public API.
   - `complete` names the project "Northwind Web Studio", fills its studio identity and adds six client projects.
     Every editor scene opens the project by that name.

3. **Batch-2 fixtures** (statistics, rankings, orders, submissions, bookings, deploy targets, domains, a demo copy):

   ```sh
   eval "$(scripts/docs-media/sftp-up.sh)"         # a throwaway SFTP server for the "Studio server" target
   node scripts/docs-media/seed-batch2.mjs <section…>   # stats, ranks, forms, orders, bookings, audit, targets, demo, domains
   ```

   - **How it works:** history no API can create goes straight into the slot's database through `docker exec`.
   - **Only on a capture slot:** every script but `upload.mjs` checks `CAPTURE_BASE` through `lib.mjs`. It must be
     `http://dind.local:<2005–2010>` (`SW_E2E_HOST` and the `SW_E2E_PORT_*` range apply), and that port must be
     published by the slot's own container, `sitewright-api-<port>`, where the SQL runs. Anything else is refused.
   - **Name the sections:** there is no "all", because filming has to happen between some of them.
   - **Order matters:**
     - Film Statistics before adding remote deploy targets, which make it show a notice about `SW_PUBLIC_URL`.
     - Add custom domains last, and remove them afterwards: a verified primary domain redirects the slot's own site
       away.
     - A remote deploy of a site with a platform-routed form is refused without `SW_PUBLIC_URL`. Give the slot one
       (re-create its container with `-e SW_PUBLIC_URL=http://dind.local:<port>`), or film the deploy on a demo-copy
       target.

4. **Film.** Start an X screen, then name the scenes, or run them all:

   ```sh
   Xvfb :97 -screen 0 1920x1080x24 & export DISPLAY=:97
   node scripts/docs-media/scenes.mjs <scene…>
   ```

   - **Output:** each scene writes `out/<slot>.png`, or `out/<slot>.mp4` and `out/<slot>-poster.jpg`.
   - **Review:** `node scripts/docs-media/sheet.mjs <out.png> <image…>` lays shots out side by side. Open every
     result: a script that ran without errors can still have filmed the wrong thing.
   - **Re-finishing:** `node scripts/docs-media/refinish.mjs <slot…>` finishes a saved take again (OpenScreen,
     encode, poster) after a change to the look, without filming it anew.
   - Both load `lib.mjs`, so they too need `CAPTURE_BASE` set to the slot.

5. **Upload** into the website project, on the instance that holds it, as an account that edits it. Put that
   browser session's `Cookie` header in a file outside the repo, readable only by you (`chmod 600`). The address must
   be https, so the session never travels in the clear:

   ```sh
   CAPTURE_UPLOAD_BASE=https://<instance> CAPTURE_UPLOAD_PROJECT=<project id> CAPTURE_UPLOAD_COOKIE=<cookie file> \
     node scripts/docs-media/upload.mjs [slot…]
   ```

   - **Replacing:** a changed capture replaces its asset in place (same id, same address), as recorded in
     `uploaded.json`, and the slot's entry gets the new image or video.
   - **Moved projects:** a recorded asset missing from the target project is uploaded afresh, so the manifest
     survives the project moving to another instance.
   - **Report:** the run lists the slots with no capture in `out/`.
   - Commit `uploaded.json` afterwards.

6. **Ship** the website as the seed: export the project and drop the zip into `apps/api/example_projects/` (see the
   README there).

7. **Tear down.** Run `scripts/e2e-deploy.sh down --port <port>`, `scripts/docs-media/sftp-up.sh down` and
   `scripts/docs-media/demo-serve.sh stop`.

## Scenes

| Module | Scene → slots |
|---|---|
| `scenes/hero.mjs` | `hero_walkthrough` → hero_product (78 s, the whole product); `hero_product` → hero_product (the older, code-only take) |
| `scenes/editor.mjs` (batch 1) | One scene per slot, named after it: doc_editor_tour_layout, doc_brand_identity, doc_chrome_skeleton, doc_form_editor, feat_forms_editor, doc_shop_channels, doc_storage_backups, feat_hosting_share, doc_datasets_editor, feat_templating_entry, doc_dataset_schema, feat_editor_library, doc_first_site_code, feat_media_library, doc_languages, feat_languages_coverage, doc_access_keys, feat_editor_code, way_developer, way_client, doc_client_editing, feat_templating_click, feat_components_studio, feat_languages_add |
| | `agent_sizes` → agent_mobile, agent_tablet, agent_desktop |
| | `agent_consent` → feat_agents_consent, doc_agent_consent |
| | `branding` → doc_whitelabel_signin, doc_whitelabel_settings, feat_security_branding |
| | `audits` → doc_editor_tour_audit, feat_seo_audit |
| `scenes/data.mjs` (batch 2) | `stats` → tile_stats, feat_stats_dashboard |
| | `rankings` → feat_rank_table, doc_rankings |
| | `search_performance` → feat_search_performance |
| | `forms_inbox` → tile_forms, feat_forms_inbox |
| | `orders` → feat_shop_orders |
| | `booking_requests` → feat_booking_requests |
| | `deploy_targets` → feat_publish_targets, doc_deploy_wizard, doc_demo_toggle |
| | `domains` → feat_hosting_domains, doc_custom_domains |
| | `feat_publish_progress` → feat_publish_progress; `media_audit` → feat_media_audit |
| `scenes/live.mjs` (batch 3) | `consent` → feat_consent_banner, doc_consent_banner (the published Northwind site) |
| | `feat_shop_checkout`, `feat_booking_widget` → the demo copy, served by `demo-serve.sh` over HTTPS (the cart hands a buyer only to an https address) |
| `scenes/agents.mjs` (batch 3) | `feat_agents_assistant` needs a platform AI provider on the slot (System Settings) and the project's built-in assistant switched on |
| | `way_agent`: real MCP calls with a take-only project key, drawn as a terminal beside the editor |

Two slots have no scene yet: doc_import_clone and feat_import_compare. An import needs a public origin (the SSRF guard
refuses private hosts); the published GitHub Pages site will do.

## Traps, learned the hard way

- **Frame rate.** Headless Chromium has no GPU. Anything that animates under a modal's full-screen backdrop blur
  re-blurs every frame, at about 4 fps. So videos run the editor's no-GPU look (`render: 'software'`, no blur), and
  stills keep the frosted glass a normal machine shows.
  - **Agent tokens:** the "Agent connected" pill pulses whenever any project or member token exists. Only the
    access-keys scene makes tokens, and `unseed-tokens.mjs` revokes stragglers.
  - **The preview's WebGL hero:** record with reduced motion.
- **The pointer and the preview.** CDP mouse input does not cross into the preview's out-of-process iframe, so the
  browser runs with site isolation off. Reaching the preview by way of the device rail (x 1494) folds the code strip
  the way a real mouse does.
- **Sizes.** The editor is filmed at 1600×1000 CSS px (the main tab bar wraps at 1440) and deviceScaleFactor 1.5, so
  a 1.8× zoom stays sharp.
- **The cursor** is drawn by OpenScreen from the pointer log `lib.mjs` keeps.
- **The look** (`openscreen.mjs`): padding, radius and shadow 0, because the site frames each video in its own window
  chrome. Cursor size 2.4. Click "impact" off, because it jolts the frame.
- **Posters** stay at most 1920 px wide: the platform refuses to replace a JPEG wider than 2400 in place.
- **The first scene after seeding** can catch the preview's first build: the preview reloads under it and a locator
  times out. Run the scene again.
- **Search performance** stores nothing (it asks Google live), so its scene answers the editor's two requests with
  sample data, routed before the editor loads.
- **OpenScreen** sends an anonymous daily usage ping unless `DO_NOT_TRACK=1`, which `openscreen.mjs` always sets.
