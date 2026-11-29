# Example projects

Every directory here is one unpacked project export. On first start, a new installation imports each of them:
`src/seed-bundle.ts` reads them, and the Docker image copies this folder next to `dist/`. Today there is one, `sitewright/`,
which is the SiteWright website.

## Shipping an update

1. Export the project in the editor: settings menu → **Export project (.zip)**.
2. Drop the zip in this folder. Git and the image build ignore `*.zip` here, and the first start imports directories
   only, so the zip itself never ships. An older zip may stay: the newest export is used, and the older ones can be
   deleted.
3. Integrate it:
   - `pnpm export-example --check` says whether it differs from the committed bundle, and what changed.
   - `pnpm export-example --from-zip` unpacks it over `<project slug>/`.

   Then commit and open a PR, and the seed tests (`apps/api/test/seed-website*.test.ts`) run in CI. Keep the
   project's slug `sitewright`: the folder is named after it, and a second folder would be a second example project.

The zip can stay after integrating: `--check` reports it as integrated. Once a newer bundle has landed, it reports
the zip as older instead, and `--from-zip` refuses to roll the bundle back to it. The next release ships the update.
