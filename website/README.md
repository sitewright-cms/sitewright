# The SiteWright website: work-in-progress sources

Backup of the pages, snippets, styles and datasets of the new SiteWright website while it is being built on the test
instance (project `sitewright`). This branch is a backup, not for merging. When the site ships, the project is exported
as a seed bundle into `apps/api/example_projects/` and these sources are not needed in the repo.

- `pages/<id>.hbs`: a page; line 1 is a `{{!-- META {...} --}}` header with its path, parent, title and data.
- `snippets/`, `chrome/` (header, footer, critical CSS), `settings.json`, `datasets/` (media slots and demo data).
- `sc-src/` + `sc-tools/build.mjs`: the showcase pages are generated from these so each code sample equals its demo.
- `push.mjs`, `shoot.mjs`, `linkcheck.mjs`: push to the instance, screenshot pages, check every internal link.
  They read a session cookie from `../sw2003.cookie`, which is never committed.
- `AGENT-BRIEF.md`: the design and accuracy rules the pages were written to.

## Publishing to GitHub Pages

The site is served at https://sitewright-cms.github.io from the repo `sitewright-cms/sitewright-cms.github.io`.
GitHub Pages serves the `gh-pages` branch at its root; `main` holds only a README. SiteWright publishes it itself, with
the project's git deploy target **GitHub Pages**:

- repo `https://github.com/sitewright-cms/sitewright-cms.github.io.git`, branch `gh-pages`;
- **Demo copy ON**: forms, checkout and booking work in the browser and send nothing; no statistics;
- each deploy force-pushes ONE fresh commit (with `.nojekyll`), so the branch never accumulates history;
- the token is a fine-grained personal access token for that repo only, with Contents read and write. It is entered in
  the target's Edit form in SiteWright and stored encrypted there, nowhere else.
