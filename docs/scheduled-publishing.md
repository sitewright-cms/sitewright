# Scheduled publishing

A page or a dataset entry can go live by itself at a set time (`publishAt`), and come down by itself at another
(`unpublishAt`). Any single element — a banner, a modal, a section, a menu link — can be shown or hidden by its own
times (`data-sw-show-from` / `data-sw-show-until`). A daily rebuild keeps date-dependent content current, the preview
shows the site as of any date, and everyone on the project is emailed when a scheduled deploy fails for good.

## Setting a time

- **Page settings → Schedule**, or the **Schedule** section of a dataset entry. Each field opens the date-time picker
  (the same calendar and 24-hour time control as the sites' DateTimePicker component), on the site's clock: the time
  zone set under Website settings → Site → Time zone, else the browser's own (the form says which).
  - **Quick picks** set the usual times in one click — go live *In 1 hour*, *Tomorrow, 09:00*, *Monday, 09:00*,
    *1st of next month*; come down *Tonight, 23:59*, *Sunday, 23:59*, *1 week* or *30 days after go-live*. Ones that
    have already passed are not offered.
  - Or pick a day (days before today cannot be picked) and move the hour and minute; each change applies at once.
    An empty field opens on 09:00 today, or tomorrow once that has passed; **Done** sets it. The take-down must come
    after the go-live: its picker opens a week after it, and offers no day or quick pick before it.
  - The field then reads the time in words with how far off it is ("Sun, 20 Dec 2026, 09:00 · in 5 days"); **×**
    clears it. Escape closes the picker, not the dialog.
- **Agents** set `publishAt` / `unpublishAt` with `put_page`, `patch_page` or `put_content`, as an ISO date and time
  with its zone (`2026-12-20T09:00:00+01:00`). `get_schedule` lists what is scheduled and how recent scheduled deploys
  went.

Times are stored in UTC. A take-down must come after the go-live. A go-live only means something for a draft: a
published page or entry is live already.

## What happens at the time

1. The build decides by the time it runs: from `publishAt` on, the item counts as published, and from `unpublishAt` on
   it counts as a draft. A deploy made by hand after the time includes the change even before the scheduler has run.
2. The scheduler checks every 30 seconds. For each item whose time has come it first records a **scheduled deploy**
   (so a restart cannot lose it), then saves the item as published or draft and removes the time that has passed. The
   item's History shows that version as made by **Schedule**.
3. It then deploys the project to **all** its deploy targets, Local Hosting first, exactly as Deploy would. What goes
   out is the site as it is saved at that moment: other saved changes that have not been deployed yet go out with it.
   The Scheduled list warns about that.

A project with no deploy target still changes state in the editor and the preview at the time; nothing is deployed.

## When a deploy fails

- A target that fails is tried again on its own after 1, 5 and 15 minutes. Targets that succeeded are not deployed
  again.
- After that the scheduled deploy is **failed**. The Scheduled list (Deploy ▾ → Scheduled, or Deploy targets →
  Scheduled publishing on a phone) says which target failed and why, and **Retry** tries the failed targets again.
- If the project is already being published or deployed, the scheduled deploy waits 30 seconds and tries again; that
  does not count as an attempt.
- A scheduled deploy that was running when the server stopped is taken up again when it starts (that attempt is not
  counted). A deploy that takes longer than 25 minutes is given up and counts as a failed attempt.
- Each time deploys once. A time that passes while its item cannot be saved (it was deleted, say) still deploys once,
  and is not deployed again on every check.

Scheduled deploys are kept for 90 days.

## Permissions

Setting or moving a time — a go-live, a take-down, an element's show time, the daily rebuild — is a deploy that happens
later, so through a token (an agent, an API key) it needs the `deploy` capability — on a content write, a text patch,
an import, and a revision restore alike. Clearing a time does not.
Members signed in to the editor who can edit a page can schedule it. Retrying a failed scheduled deploy needs the
deploy permission.

## Showing or hiding one element

Give any element in a page, a template, a snippet or the site's shared parts (header menu, footer, sidebars, end of
page) a `data-sw-show-from` and/or `data-sw-show-until` time:

```html
<div data-sw-component="banner" data-sw-show-from="2026-12-24" data-sw-show-until="2026-12-27">Christmas sale!</div>
```

- Times are read on the site's clock (Website settings → Site → Time zone, else UTC): `2026-12-24T18:00`, or a whole
  day — `2026-12-24` from its start, and as a show-until **through** that day (it goes at the following midnight). A
  time with its own zone (`2026-12-24T18:00+01:00`, `…Z`) is that exact moment. An empty value sets no limit.
- Outside its window the element is **not in the built page at all** (removed from the HTML, not hidden with CSS),
  and the attributes never reach the published site.
- The scheduler deploys the site at each time, like a page's go-live — as the site is saved then. Deploy ▾ →
  Scheduled lists each time ("Shows banner on page “Home”") with a **Preview** of the site at that moment.
- A time that cannot be read leaves the element **out** (an announcement is never shown early), and the Scheduled
  list names it.
- A time filled in by a template (`data-sw-show-until="{{item.ends}}"`) is judged whenever the page is built; it does
  not deploy by itself. For an entry, its own go-live / take-down is exact; for anything else switch on the daily
  rebuild.
- An element on a draft page (or a page not live at that time) starts no deploy: the page's own go-live does.

## The daily rebuild

Website settings → Site → **Daily rebuild** builds and deploys the site to all its targets once a day at the chosen
time on the site's clock, so what depends on the date stays current — an "upcoming events" list
(`sw-where … 'now'`), a template-filled show-until, the year in the footer.

It is **skipped** — and the Scheduled list says why — while there are saved changes not deployed yet to any target,
or a target has never been deployed: a rebuild refreshes the site, it never publishes unfinished work. Switching it
on does not rebuild for a time of day already past; a day missed while the server was down is caught up once.

## Previewing the site as of a date

The site preview (Preview ▸ in a new tab) has a **Today** control at the top left. Choose a moment — one of the
project's next scheduled times, a quick pick, or any date and time — and the preview is rebuilt as the site will be
then: pages and entries that will have gone live or come down, elements inside their window, and every `'now'` in a
template read at that moment. It stays on the page you were looking at, follows your edits like the everyday preview,
and the moment is kept in the tab's address. **×** returns to today. Each upcoming time in the Scheduled list has a
**Preview** link straight to it.

The preview as of a date is for signed-in members only (its link expires like the everyday preview); share links
always show today. Nothing is saved or deployed. A project keeps one such preview at a time — choosing another moment
replaces it, and a held link for the old moment says it is not ready rather than showing the wrong one — and it is
removed after half an hour nobody looks at it. Each new moment rebuilds the whole site, so a project gets 30 new
moments per 10 minutes; past that the preview asks you to wait a few minutes.

## Emails when a scheduled deploy fails

When a scheduled deploy (a scheduled time, or the daily rebuild) has failed for good — after its retries — everyone
on the project gets an email through the platform's mail server: what it was for, on the site's clock, which target
failed, and where to try again. The mail does not say why a target failed: its error names hosts and paths, which
the Scheduled list shows only to those who may deploy. It is sent once per failure; **Retry** in the editor drops a mail not sent
yet, and failing again mails again. A mail server that refuses is tried again later (up to a day). Without a
platform mail server nothing is sent. Website settings → Site → **Email when a scheduled deploy fails** switches it
off for the project.

## Agents

`get_schedule` lists every upcoming time (`kind`: `page`, `entry`, `element`, `rebuild`), elements whose time cannot
be read (`problems`), the daily rebuild (`dailyRebuild`) and recent scheduled deploys. Through a token, writing a
new or moved element time, or switching the daily rebuild on, needs the `deploy` capability — on a save, a text
patch, an import and a revision restore alike — exactly like a go-live.

## Not covered yet

- Scheduling a change to a page that is already live (the edit goes out with the next deploy, scheduled or not).
