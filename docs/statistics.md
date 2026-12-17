# Built-in statistics

SiteWright can count a site's visits itself — no third-party tool, no cookie, no consent-manager entry. Agency
staff (an admin or a developer) switch it on per site in **Website Settings → Analytics**
(`website.statistics.enabled`); anyone who can edit the settings can switch it off. Every route that writes the
settings holds to that: a settings save, a revision restore, and an import — a project bundle or a website import
by anyone else leaves the setting as it was. The numbers are in the project's **Statistics** tab and, for agents,
the `get_site_stats` MCP tool. It works for every deploy target: local hosting, and sites uploaded by FTP, SFTP
or git.

The Statistics tab's two other views have agent tools too. Like the views, both only read, and both need the
`content:read` capability:

- **Search rankings:** `get_rankings` returns the tracked keywords and where each places, for a range of days.
  Agency staff choose the keywords. See [Keyword rank tracking](rank-tracking.md) for what a position means and
  the providers.
- **Search performance:** `get_search_performance` returns the clicks, impressions, CTR, average position and
  top queries and pages from Google and Bing. These come from the same answers the view uses, which are kept for
  an hour, so asking again within the hour doesn't ask the search engines again. See [Search performance](#search-performance)
  for a closer look at one page or search.

## Search performance

The figures come from the platform's own Google Search Console and Bing Webmaster accounts, for a site that was verified
there (**Website Settings → Search engines**). The view lists the top searches and pages, 25 at a time; **Show more** goes
up to the 250 most clicked.

**A closer look.** Click a page or a search to open it. Agents pass `page` or `query` to `get_search_performance`; over REST it is
`GET /projects/:id/search-performance/details`. It is asked for only when someone opens it, and kept for an hour too.

| | Google | Bing |
|---|---|---|
| Clicks, impressions, click-through rate, position | against the period before | this period only |
| Over time | per day | per week |
| The searches that show a page, the pages shown for a search | yes | yes |
| Countries and devices | yes | no |

Two things to know when reading the lists:

- **A page's searches can add up to less than the page.** Google leaves out searches that only a few people made, to protect
  their privacy. Often those are the searches that brought the clicks, so every search listed can show 0 clicks on a page
  that has some. The last row, "Searches Google does not name", adds up what is missing.
- **A search's pages can add up to more than the search.** When two pages show up for one search, each counts. Several pages
  with impressions for the same search may be competing for it.

## What it counts

| | |
|---|---|
| **Human vs bot** | A *human* (organic) pageview is a real browser that ran the page's script. Bots are split by kind — search engines, AI crawlers and assistants, SEO tools, uptime monitors, link previews, other — using [`isbot`](https://github.com/omrilotan/isbot) and the tagged [crawler-user-agents](https://github.com/monperrus/crawler-user-agents) list. An automated browser (`navigator.webdriver`) counts as a bot even with a normal user agent. |
| **Device** | Desktop, mobile or tablet, from the browser's own mobile hint and its user agent (iPads asking for the desktop site are recognised by their touch screen). |
| **Country** | From the visitor's IP address, looked up in the bundled [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite) database. |
| **Visitors** | One per person per day — see [Privacy](#privacy). |
| **Pages, sources, goals** | Human and bot views per page; where each day's visitors came from (direct, search, social, AI assistant, referral, or a `utm_source` / `ref` campaign); and form submissions per form. |

### Filtering by device and country

Device and country are counted together, so the Statistics tab can filter by either or both ("mobile visitors
from Germany"): click a device, a country or the map. A filter applies to every tile that was counted with it,
and each of those tiles shows the filter's pill (clearing any pill clears the filter everywhere):

| Tile | Device filter | Country filter |
|---|---|---|
| Visitors, Pageviews, Pageviews per day (human bars) | yes | yes |
| Devices | its own selection | yes |
| Countries, Map | yes | their own selection |
| Top pages, Sources, Goals | yes | yes |
| Bots, Bot pageviews, the chart's bot bars | no — "Any device": a bot has no device | yes |

**Pages, sources and goals by device and country** come from a separate breakdown beside the exact lists,
which stay as they were. What is stored: per site and UTC day, how many human pageviews each page had per device
class and country (`page_dims`), how many visitors each source brought per device class and country
(`source_dims`), and how many times each form was sent per device class and country (`goal_dims`). Counts only:
no visitor id, address or user agent, and nothing per visit. Under a filter:

- **Small numbers are not shown (privacy).** A filter can be narrow enough to match one person: a phone in a small
  country on a quiet day. Listing what that filter matched would show where that person landed, where they came
  from and which form they sent, and a form's day can be matched to its stored submission, with the sender's
  name and email. So, under a filter, the server leaves out every page, source and form counted fewer than
  **3** times over the period, and lists nothing at all when fewer than 3 visitors match the filter. A filtered
  goal total below 3 is given as "fewer than 3" (`'few'` in the API), not as 1 or 2; and when the forms left out
  add up to fewer than 3, the total shown is the listed part with a "+" ("4+"), because an exact total minus the
  listed forms would give the small number away. What is left out still
  counts: in the list's last line, **Fewer than 3 views each, or not broken down** (or visitors, for sources),
  and in the Goals tile's **Other forms, fewer than 3 each**. The threshold is one constant, `STATS_MIN_COUNT`.
  Counts are not people: three views can be one person's, which is why the threshold on visitors exists too.
  Unfiltered lists, and the filtered visitor and pageview totals (which the statistics have always shown), are
  not affected.
- Pages are listed by **human** pageviews (no bot column).
- The breakdown exists only from the day this version first ran (`dims_since`): earlier days, and visits on that
  day before it ran, are not broken down. Neither is the tail of a busy day (see [Cost](#cost)). All of these go
  into the same last line, worked out from the exact totals, with a sentence saying why, so a filtered list is
  never short without saying so. Goals that are not broken down belong to no filter; the Goals tile counts them
  in a note, and the conversion rate is shown only when every goal of the period is placed.
- A goal's device and country are the submitting request's (its user agent and mobile hint). A form does not send
  the page's own hints, so an iPad asking for the desktop site counts as desktop there: under a device filter,
  the goal figures and rates are marked approximate (≈).

### Against the period before

Visitors, Pageviews, Bot pageviews and Goals each show which way they moved against the same number of days just
before: the 30 days before the last 30, under the same filter. The arrow is green up and red down, grey for bot
pageviews (more bots is neither good nor bad news), and shows the figure before ("↑ 1,240 before"). The API
returns these as `previous` (`get_site_stats` too).

- **Today is not over.** Every period in the tab ends today, and only daily totals exist. So the day matched with
  today (yesterday for **Today**, a week ago for **7 days**) counts for the share of the UTC day that has passed:
  at 06:00 UTC, a quarter of it. Compared whole, part of a day against a whole one would show a drop until
  midnight. Visits are not spread evenly over a day, so in the first hours this is an estimate; over 30 days or
  more the effect is small. The API marks such totals `prorated: true`.
- **No arrow** when the figure before was zero or nothing changed, and none at all when the site was not yet
  counting on the first day of the period before (`previous: null`): a period counted only in part would read as
  growth.
- **Goals under a filter** follow the same privacy rules as the period itself: a filtered total before below 3 is
  `'few'`. It is `null` when the forms a list of that period leaves out add up to fewer than 3, because the exact
  total minus the listed forms would give them away ("5 before" against a listed 3). It is also `null` when some of
  that period's goals were not broken down. The tab compares goals only when both totals are whole numbers.

### Sites on other hosts need a public URL

A page uploaded to another host can only report visits to an absolute address, so the instance needs
`SW_PUBLIC_URL`. Without it, builds for remote targets (and the downloadable site zip) ship **no** counter —
a counter pointing at the customer's own host would count nothing and say nothing — and the Statistics tab
explains that only locally hosted visits are counted.

### Bots on remote deployments

Most crawlers never run a page's script. On **local hosting** the platform serves the pages, so it counts every
page it serves to a bot as it serves it. A site uploaded elsewhere is served by another web server, so only the
bots that run JavaScript (some headless browsers) can be seen there.

## How it works

1. **Publishing** adds a small script (`_assets/_sw/stats.js`, under 1 KB) to every page, with the page's route
   **signed** by a per-project key. The draft preview and the page-speed audit never get it.
2. **On each pageview** the script sends one `text/plain` beacon (no CORS preflight) to
   `<SW_PUBLIC_URL>/a/<projectId>` — root-relative when no public URL is set, like the form endpoint. A
   prerendered page is counted only when it is actually shown. A web application firewall with default rules
   refuses `text/plain` and so drops every pageview: see [WAF](waf.md).
3. **The collector** checks the route signature (so nobody can invent pages), that the site counts visits, and —
   when the site has a site URL — that the page runs on the site's own host. It always answers `204`, so it is no
   oracle for which sites count. It then classifies the visit and adds it to **in-memory counters**.
4. **Once a minute** the counters are written to daily totals as one transaction, together with the visitor ids
   first seen since the last write. Nothing is written per visit; a crash loses at most the last minute.

The route signatures derive from `SW_ENCRYPTION_KEY` when it is set (it is required for remote deploy targets), so
they outlive the statistics file. Without the key a random secret is kept in `analytics.db`; losing that file then
means republishing before pages count again.

## Privacy

- No cookie, no `localStorage`, nothing stored on the visitor's device.
- The IP address and user agent are **never stored** — not in the statistics, and not in the request log either
  (the collector logs only warnings). A visitor id is the truncated (30-bit) SHA-256 of a salt that rotates at
  midnight UTC, the site, the IP and the user agent; only today's ids are kept, and the salt is deleted after two
  days. A visitor cannot be followed from one day to the next — so visitors over a range are
  the sum of daily visitors.
- Only **daily totals** are kept, for **25 months** (the CNIL audience-measurement ceiling). There are no
  per-visit records.
- Global Privacy Control and Do Not Track are not consulted: nothing personal is kept to opt out of.

Whether visitors must be told about or asked for this depends on where they are; the site's privacy policy
should mention it either way.

## Limits of a public counter

The collector is a public endpoint and every published page carries a valid beacon, so anyone can replay one —
inflating a real page's count, or filling the day's list of named referrers and campaigns with junk (the rest
are then counted under their kind alone). It is rate-limited per IP address, it cannot be made to invent pages
(routes are signed), and every structure it fills is capped per site and in all — the device × country breakdown
too — so one site under attack never costs another site its accuracy, and an attack on many sites never costs
unbounded memory or disk. It is a visit counter, not an audit log.

## Cost

| | |
|---|---|
| **Per pageview** | A few microseconds of CPU: one bot pattern test, a device check, a country lookup (~0.6 µs), one hash. Bot categories are only looked up for traffic already flagged as a bot, and cached per user agent. |
| **Memory** | The country database (~16 MB) loads on the first counted visit, so an instance whose sites never count pays nothing. Today's visitor ids take ~30 bytes each, capped at 250,000 per site and one million in all; pending counters are capped per site and in all. Today's breakdown rows are remembered as one fingerprint each (~21 bytes, measured), to apply the same-day caps below: at most 16,000 per site and 300,000 in all (~6 MB, whatever the traffic). |
| **Disk** | Daily totals in their own SQLite file, `<SW_DATA_DIR>/analytics.db` — a few dozen rows per site per day, ~60–70 bytes each. The device × country breakdown of pages, sources and goals is one row per page (source, form), device and country that actually occurred that day. **During the day** a site may open up to 10,000 page, 5,000 source and 1,000 goal rows — more than an ordinary site reaches (100 pages × 3 devices × 30 countries is 9,000 possible page rows, of which only those that happen are written). **Once the day is over** it keeps that day's busiest **1,000 page, 500 source and 200 goal rows** by count, so what the arrival order or a burst of cheap one-off traffic opened cannot decide what stays; the rest moves into the filtered lists' remainder, and every total stays exact. Kept, that is at most ~110 KB per site per day, ~84 MB per site over the 25 months even if every day were full. Measured on a site with ~150 visitors a day: ~200 rows (~13 KB) a day, ~10 MB over the 25 months. Past a same-day cap a visit still counts everywhere else. Deleting the file resets the statistics (and the route-signing key: republish remote sites afterwards). |

## Operating it

- **Behind a reverse proxy, set `TRUST_PROXY`.** Otherwise every visitor arrives from the proxy's address: one
  visitor, one country, one rate-limit bucket. The collector logs a warning the first time it sees visits from a
  private address without it.

- `SW_GEOIP_DB` swaps the country database for any MaxMind-format country file (see
  [environment.md](environment.md)). The bundled DB-IP data is licensed CC BY 4.0, and the Statistics tab carries
  the attribution link the licence requires.
- The Statistics tab and `GET /projects/:id/stats.csv?table=traffic|pages|sources|goals` export the daily totals.
  The export is always unfiltered and holds the exact tables only: the device × country breakdown of pages,
  sources and goals is not exported (only `traffic` carries device and country).
- **Lifecycle.**
  - Switching statistics off stops the counting at once, and keeps the numbers so switching back on loses
    nothing.
  - A soft-deleted project stops counting too, even if a copy of its pages on another host still beacons,
    and keeps its numbers for a restore.
  - The permanent delete removes them, even when one of its other steps fails. Before it deletes anything it
    records the project in `analytics.db` (in memory when the file cannot be written), and an hourly sweep, alongside the other maintenance sweeps, deletes the statistics of
    every recorded project; the record goes once a sweep finds nothing left. So a delete whose own cleanup
    failed, or a beacon that landed just after it, is finished by the next sweep, however many projects were
    deleted at once. A recorded project that exists again (a main database restored from before the delete)
    keeps its statistics.
  - The same sweep removes statistics that no existing project owns and no delete recorded. It refuses to
    delete most of those sites at once and logs instead: statistics live in their own file, and a main
    database restored from an old backup would otherwise make every newer site look deleted.
  - Everything older than 25 months is pruned daily, along with the previous days' salts and visitor ids.
  - Freed space goes back to the filesystem: the file uses incremental auto-vacuum, run in small steps after
    every prune and delete. An older file converts once at startup if it is small; a large one keeps working
    without shrinking, and the startup log says so.
