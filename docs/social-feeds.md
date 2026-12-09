# Data feeds (social feeds and the JSON feed)

**Website settings → Data feeds** holds everything a site shows from elsewhere: the social feeds below, and the
[JSON feed](#the-json-feed) behind `{{ website.json_data }}`.

A project's latest posts from a **Facebook** page, an **Instagram** account, a **LinkedIn** company page or profile, and
an **RSS/Atom** feed — fetched on a schedule into one dataset per channel, and shown on the site with `{{#sw-feed}}`.
Pages show the posts as of the last publish, and add newer ones from the platform **without publishing again**.

No Meta (or LinkedIn) app is involved: Facebook, Instagram and LinkedIn are read through a paid **API provider** —
Bright Data or Apify — and RSS is read directly, at no cost.

## Set-up

1. **System Settings → Integrations → API providers** (instance admins): enter Bright Data's API key (Web Scraper API
   access) and/or Apify's API token, and tick **Social feeds** under *Use it for*. A provider can serve keyword tracking,
   social feeds, or both; a use that is not ticked never reaches the account.
2. **System Settings → Integrations → Social feeds**: the monthly budget all feeds share (default $5).
3. **Website settings → Data feeds** (agency staff, i.e. platform admins and developers): per channel, the address,
   the provider, the schedule, posts per fetch, posts kept and the kinds of post to keep. Clients see each feed's state,
   read only.

| Field | Meaning |
|---|---|
| Address | `facebook.com/<page>` (or `profile.php?id=`), `instagram.com/<account>`, `linkedin.com/company/<name>` or `linkedin.com/in/<name>`, an https RSS/Atom URL |
| Provider | Bright Data or Apify (not for RSS). Both read every network into the same shape, so switching keeps the posts |
| Schedule | Every hour, every 3 or 6 hours, twice a day, once a day, every other day, once a week (on a weekday), or at chosen hours — in a time zone. Default: once a day at 06:00. A slot runs once; a server down over several fetches once on its return |
| Fetch on schedule | Off pauses the schedule; the site keeps its posts. It does not stop *Fetch on deploy*: to stop every read, switch both off |
| Fetch on deploy | Also fetch before every publish and deploy, whether *Fetch on schedule* is on or not (with it off, the feed is read only when the site is published); the build waits up to three minutes for the posts (a Bright Data read takes one to two and a half), then goes ahead with what there is |
| Posts per fetch | The most posts one fetch reads (and pays for). A fetch that finds fewer new ones spends the rest [filling in](#filling-in) |
| Posts kept | Older posts are deleted, with the images and videos the feed downloaded for them |
| Kinds of post | text, image, video, link (with its preview), share (someone else's post passed on). See [what a fetch costs](#what-a-fetch-costs) for which are skipped before they are paid for |

A new feed creates its dataset at once and fetches within a minute. **Fetch now** fetches outside the schedule.
**Remove feed** deletes the dataset, its posts and the feed's media.

## Filling in

A fetch asks only for posts newer than the newest one the feed holds. When it finds fewer than *Posts per fetch*, it
spends the rest at once, in a read of its own, on posts the feed is missing:

1. **Posts a busy day skipped.** A fetch that came back full (as many new posts as it may read) may have left some
   out between the newest post held before and the oldest one it read. That window is filled first, newest first.
2. **Older posts**, from the oldest one held back, while the feed holds fewer than *Posts kept*, and never more than
   there is room for.

So a feed with 10 per fetch and 30 kept holds 30 posts after three fetches, even when the page posts nothing new.
Filling in for older posts stops when a read comes back short (there is nothing older), or once it has read three
times *Posts kept* looking for the kinds of post the feed keeps (a feed that keeps few kinds would otherwise pay its
way through the page's whole history); keeping more posts starts it again. It works through Bright Data on all three
networks and through Apify on Facebook; Apify's Instagram and LinkedIn readers cannot read older posts. Only feeds that
fetch on schedule fill in (a feed off schedule reads only on *Fetch now* and, with *Fetch on deploy* on, before a publish). A fill never changes the feed's shown
state; a failed one is logged, and quiet fetches fill nothing in for a day after it. A deploy does not wait for one.

On LinkedIn, whose dates are whole days and which cannot leave posts out, a fill gets the held posts from its end to
the end of that day back first. It asks for them on top and pays for them again, so it takes at least as many missing
posts with them: a busy day of seven posts at one per fetch is filled in by three quiet fetches, paying for 2 + 4 + 8
posts. A *Posts per fetch* that covers a busy day leaves nothing to fill in. A read crowded out by posts the feed does
not keep (say reposts, with shared posts off) asks for that many on top the next time, up to three times *Posts kept*,
and past that gives the rest of that day up. A LinkedIn *profile*'s posts are its activity, with reposts of older posts
among them, and its windows follow that activity: filling in a busy day there can stop early.

## What a fetch costs

A provider bills the posts a fetch reads. A fetch with nothing new (measured 2026-12-01):

| | Bright Data | Apify |
|---|---|---|
| Facebook | nothing: the read starts a second after the newest post read, and the empty answer is not billed | about $0.006: the "nothing found" item is charged as a post, with the date filter and the start |
| Instagram | nothing: the posts held in the day's window are left out by their numeric media id | the run's start at least (not measured) |
| LinkedIn | the posts held from the newest one's day, usually one ($0.0015): its dates are whole UTC days and it takes no ids to leave out | the run's start at least (not measured) |

Kinds of post a feed does not keep are skipped before they are read where the provider allows it: Instagram reels
through Bright Data when videos are not kept, LinkedIn reposts and quote posts through Apify when shared posts are not
kept. Elsewhere they are read, paid for and dropped, but never read again (the next fetch starts after them).

## Export, import and duplicate

A project export (`export.zip`) carries its data feeds: each feed's settings (address, provider, schedule, posts per
fetch, posts kept, kinds of post), where its reads had got, the posts it holds — with their entries and their media,
which travel as the project's own — and the JSON feed's document. Importing the zip, or duplicating the project, sets
the feeds up again in the new project under new ids (a feed's id names its public endpoint). A feed reads at its next
scheduled time, not the moment it is imported (a duplicate would otherwise pay for a read at once); that read asks only
for posts newer than the ones it brought, and stores none twice. Provider accounts are the instance's and never travel:
on another instance the feeds read through its own Bright Data or Apify, once they are set up there. A feed whose
address is not one a feed takes comes in paused, asking for a new one; the rest of the import stands.

An RSS or JSON address can carry a key, so only an export made by agency staff carries it whole. Anyone else's export
carries only the address's site and leaves the JSON document out; those feeds come in paused, saying their address has
to be entered again. A bundle without a feed (an older export) brings no `social_*` dataset either.

## The JSON feed

The **JSON feed** tab fetches one JSON document (public https, at most 2 MB, every redirect checked) on the same
schedule choices, and before every publish and deploy when *Fetch on deploy* is on. The document as last fetched is
`{{ website.json_data }}` in every template, in the preview and in the published site:

```handlebars
{{#each website.json_data.query.pages}}<h2>{{this.title}}</h2><p>{{this.extract}}</p>{{/each}}
```

It has no dataset, no posts and no public endpoint. A fetch that fails (an error status, not JSON, too large) keeps the
last good document and shows the error on the feed. It replaces the **JSON data URL** that used to sit in the Site tile:
a project that still has one set there keeps it (read at every publish, as before) until a JSON feed is set up. The
JSON feed form starts from that address; setting the feed up clears it from the website settings and fetches the
document at once, so the site goes without one for seconds. While a JSON feed exists, a JSON data URL written to the
website settings (over the API) is not read. A new address drops the old address's document; removing the JSON feed
forgets it. Clients see an RSS or JSON feed's address by its site only (it can carry a key).

## Data

Each feed has its own dataset: `social_facebook`, `social_instagram`, `social_linkedin`, `social_rss`. These names are
reserved: only the feed set-up creates, reshapes, renames or deletes them. Their **entries are editable** like any
others, and a later fetch never overwrites an edit (a post the feed holds is never written again).

Fields: `label` (what the editor lists a post by: the title, the first line, what it shares or links to, else its
kind and date), `type`, `posted_at` (UTC, as a datetime field holds it: `2026-11-26T07:18:20`), `title` (RSS),
`text`, `url` (the post on the network), `image` (cover),
`media` (`type`, `src`, `poster`, `width`, `height`, `alt`), `link` (`url`, `title`, `description`, `image`), `shared`
(`author`, `url`, `text`), `post_id`.

Images and videos are downloaded into the media library (folder `social/<channel>`), because the networks' own links
expire within days. Facebook images come at full size. A video that cannot be downloaded as a file (over 100 MB, or a
streaming playlist) keeps its poster image, and the post link plays it on the network. In an export or a deploy, a
feed's media sits in its own folder, `_assets/social/<channel>/`.

## On a page

```handlebars
{{#sw-feed "facebook" limit=6 types="image,video,link" animation="rise"}}
  <article>
    <div data-sw-field="media"></div>
    <p data-sw-field="text" class="whitespace-pre-line"></p>
    <a data-sw-if="link" data-sw-field="link-url"><span data-sw-field="link-title"></span></a>
    <a data-sw-field="url"><time data-sw-field="date"></time></a>
  </article>
{{else}}
  <p class="animate-pulse">Loading the latest posts…</p>
{{/sw-feed}}
```

The block body is **one post**, bound with `data-sw-field` and `data-sw-if` / `data-sw-if-type` (see the SocialFeed
component in `get_components`, and the global snippet `social-feed`). It is filled at publish and again in the
browser, so it holds no Handlebars. The `{{else}}` block shows while the page asks for newer posts
(`data-sw-feed-state="loading"`); each post added carries `data-sw-feed-new` and `--sw-i` for an entrance animation.

With `prerender=false` the page carries no posts at all: every visit shows the loading markup, then the posts come in
(always the latest, at the cost of search engines and visitors without JavaScript seeing none).

The page asks `GET <platform>/feeds/<feed id>.json` once the feed scrolls near the viewport (and every `refresh=`
seconds, if set). The answer is public (open CORS, cached five minutes, a minute on the server) and carries the
source's address (for RSS only its site's origin — a feed address can carry a private token) and name, `fetchedAt`,
and the posts; their media are served from `/feeds/<feed id>/media/…`, which serves only the images and videos that
answer points at. A site hosted elsewhere needs the platform's public address
(`SW_PUBLIC_URL`) to refresh; without it, it shows the posts as of the last publish.

## Providers

Measured against real pages on 2026-11-30:

| | Bright Data | Apify |
|---|---|---|
| Facebook | dataset `gd_lkaxegm826bjpoo9m5`, 1–1.5 min | `apify/facebook-posts-scraper`, ~10 s |
| Instagram | dataset `gd_lk5ns7kz21pck8jpis` | `apify/instagram-post-scraper` |
| LinkedIn | dataset `gd_lyy3tktm25m4avu764` (company or profile) | `harvestapi/linkedin-company-posts` |
| Price | $1.50 per 1,000 records (pay as you go), errors free | per post: Facebook $0.004–0.005 (+ start, + date filter), Instagram ~$0.0015, LinkedIn $0.002 |
| "Nothing new" | one error record, not charged | Facebook: one `no_items` item, charged as a post |
| Date window | start and end both included: Facebook to the second, Instagram by whole days in US Pacific time, LinkedIn by whole UTC days | newer than (all three), older than (Facebook only) |
| Leaving posts out | `posts_to_not_include`: Facebook post ids, Instagram numeric media ids (the shortcode decoded); not LinkedIn | — |

A post's id is the network's own (Facebook post id, Instagram shortcode, LinkedIn activity id from its address), so a
feed switched between providers recognises the posts it holds. Each paid fetch is booked against the budget before it
is sent and settled with the provider's figure (Apify) or the per-record price (Bright Data).

## MCP

`get_social_feeds` (anyone who reads the project), `configure_social_feed`, `fetch_social_feed`, `remove_social_feed`
(agency staff only: the platform checks the platform role of the person behind the token). The posts are read and
edited with the dataset tools. Provider credentials are entered in System Settings only.
