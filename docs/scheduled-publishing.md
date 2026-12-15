# Scheduled publishing

A page or a dataset entry can go live by itself at a set time (`publishAt`), and come down by itself at another
(`unpublishAt`). A banner, a modal or a section is part of a page, or shows an entry, so it is scheduled with that
page or entry.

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

Setting or moving a time is a deploy that happens later, so through a token (an agent, an API key) it needs the
`deploy` capability — on a content write, an import, and a revision restore alike. Clearing a time does not.
Members signed in to the editor who can edit a page can schedule it. Retrying a failed scheduled deploy needs the
deploy permission.

## Not covered yet

- Scheduling a change to a page that is already live (the edit goes out with the next deploy, scheduled or not).
- Showing or hiding one element of a page on its own, and previewing the site as of a date.
- Emails when a scheduled deploy fails.
