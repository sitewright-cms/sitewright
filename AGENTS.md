# SiteWright: notes for coding agents

SiteWright is an open-source, self-hostable website platform for agencies. It is built from a Fastify API, a React editor and a
pure-Node renderer (not Astro), and ships as one Docker image. Write "SiteWright" in prose; identifiers keep `Sitewright*`.

## Map

- `apps/api`: REST API, render/build/publish/deploy, `/mcp` endpoint
- `apps/editor`: React editor SPA
- `packages/schema`: Zod schemas, authoring contracts, agent text
- `packages/core`: pure domain logic
- `packages/blocks`: renderer, `{{sw-*}}` helpers, site runtimes
- `packages/mcp`: MCP tool surface
- `packages/cli`: `sitewright` CLI (OAuth login)
- `packages/image-pipeline`: sharp variants, LQIP, SVG sanitising
- `packages/tailwind`: publish-time Tailwind compiler
- `packages/tailwind-reference`: Tailwind reference data
- `packages/site-import`: captured site → import bundle
- `docs/`: start with `architecture.md` and `authoring-model.md`

## Commands

```bash
corepack enable && pnpm install         # pnpm 11, Node per .nvmrc
pnpm build | pnpm typecheck | pnpm test # all packages (turbo)
pnpm -F @sitewright/api test            # one package, with coverage gate
pnpm -F @sitewright/api exec vitest run test/x.test.ts --coverage.enabled=false  # one file
pnpm verify             # the gate: audit, generated drift, typecheck, lint, build, test
pnpm contract:update    # after changing MCP tool names/inputs
```

- Apps import packages from `dist/`. After changing a package, rebuild it before running app tests: `pnpm turbo run build --filter=@sitewright/api^...`
- Typecheck includes test files; vitest does not check types. Run typecheck last.
- Coverage thresholds apply only via `pnpm test`.
- E2E runs on isolated slots (`scripts/e2e-deploy.sh`, `apps/editor/e2e/README.md`), never inside verify.
- If E2E fails, run the same specs on `origin/main` before blaming your change.
- CI tests the merge with `main`, so a red `main` makes every PR red.

## Plan

[PLAN.md](PLAN.md) is the project's checklist: one short step per line (`- [ ] step`), under `##` milestone headings.
Every coding agent keeps it current:

- Read it at the start of a task.
- Tick a step (`- [x]`) as soon as it is done, in the same change that does the work.
- Add a step as soon as new work comes up: a follow-up, a decision still to make, something found along the way.
- If a step also stands in a doc's checklist (such as `docs/compatibility.md`), tick it in both.

## Conventions

Follow [CONTRIBUTING.md](CONTRIBUTING.md): plan, TDD, code and security review, green CI, one worktree per
task off `origin/main`, conventional commits. Releases: [RELEASING.md](RELEASING.md).

- No formatter config exists. Never run prettier.
- Each vitest run gets its own TMPDIR (`apps/api/test/global-setup.ts`). The run fails if a test leaves
  an `sw-*` entry in the real temp dir. Never assert on `os.tmpdir()`, because other test files share it.
- An absence assertion needs a presence guard: a broken template in preview serves an error page instead of throwing.
- Test pages through the real render.
- Money: use `toBeCloseTo(x, 6)`. The default precision also matches 0.
- Site runtimes are JS inside TS template literals, so regex backslashes must be doubled.
- A `*/` inside JSDoc can hang tsc.
- A new `{{sw-*}}` helper also goes into `SW_HELPERS` (`packages/schema/src/authoring-reference.ts`). A drift test checks this.

## Product rules

- White-label: links and mails that site visitors get use the customer's site and the project's mail
  settings, never the platform's.
- The preview DOM equals the published DOM: affordances are attributes or overlays, never wrappers.
- h1–h6 come only from a page's own source.
- Imported or author JS never runs on the cookie-bearing app origin.
- Fetch user-supplied URLs through `pinnedFetch`. `targetsPrivateHost` is only a pre-filter.
- Money out: claim first (conditional UPDATE), then call the provider. Undo the claim only on a definite refusal.
- Before raising a size cap, ask: stream or buffer? A capped list says "N of M".
- In `??` chains, "refused" ≠ "not configured".
- CSS value guards deny `/` and `*`.

## Traps

- After a manual `reply.send()` in an async Fastify handler, `return reply`. A bare `return` can crash the process.
- libsql is a pool: pragmas reach only one connection, and a transaction is not a compare-and-swap. Don't raise `busy_timeout`.
- End long-lived responses through `apps/api/src/http/shutdown-notice.ts`.
- Dependencies:
  - Majors can add behaviour; read the changelog.
  - Pin CVE overrides per major.
  - Check the real Node floor.
  - Never push to Dependabot branches.

## Agent-facing text (MCP)

- `packages/schema/src/agent.ts` is the single source:
  - `DEFAULT_AGENT_INSTRUCTIONS`: core text plus guide index, sent on connect, admin-overridable.
  - `AGENT_GUIDES`: the topics `get_guide` serves.
  - `MCP_TOOL_CATALOG`.
- `packages/mcp/src/server.ts` registers the tools and their descriptions.
- `contract/mcp-tools.json` pins tool names and inputs. Keep MCP changes backward compatible.
