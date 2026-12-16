-- Let a long company name wrap in the built-in `nav-header` and `navbar` library snippets.
--
-- WHY: a button never wraps its text, and the brand link of both headers is one. A name longer than half the
-- phone bar ran over the menu button and off both edges of the screen. The built-in sources are fixed, but the
-- library is seeded ONCE, so an instance that already has its rows would keep the old ones for good.
--
-- Each statement replaces one stock passage exactly as it shipped (with the burger icon of 0062). A passage an
-- admin rewrote does not match and stays, and so does every project's own menu: that source belongs to the site.
--
-- `updated_at` is NOT moved, on purpose: an edit to a library snippet marks the sites that use it as having
-- changes to publish, and an upgrade must not do that to them. Idempotent: a second run matches no row.
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'      <a class="btn btn-ghost gap-2.5 px-2 text-lg font-bold tracking-tight" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="h-8 w-8 rounded-xl object-cover shadow" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-secondary text-primary-content shadow">{{sw-icon "compass" "h-4.5 w-4.5"}}</span>{{/if}}
        {{ company.name }}',
'      <a class="btn btn-ghost w-max max-w-72 gap-2.5 px-2 text-left text-lg font-bold leading-tight tracking-tight xl:max-w-80" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="shrink-0 h-8 w-8 rounded-xl object-cover shadow" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex shrink-0 h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-secondary text-primary-content shadow">{{sw-icon "compass" "h-4.5 w-4.5"}}</span>{{/if}}
        <span class="line-clamp-2 min-w-0 whitespace-normal break-words">{{ company.name }}</span>'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'nav-header'
  AND instr(json_extract(data, '$.source'),
'      <a class="btn btn-ghost gap-2.5 px-2 text-lg font-bold tracking-tight" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="h-8 w-8 rounded-xl object-cover shadow" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-secondary text-primary-content shadow">{{sw-icon "compass" "h-4.5 w-4.5"}}</span>{{/if}}
        {{ company.name }}') > 0;
--> statement-breakpoint
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'    <div class="navbar-start">
      <label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list:bold" "h-6 w-6"}}</label>
      <a class="btn btn-ghost gap-2 px-1 text-base font-bold tracking-tight" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}
        {{ company.name }}',
'    <div class="navbar-start w-auto min-w-0 flex-1">
      <label for="sw-nav-drawer" class="btn btn-ghost btn-square shrink-0" aria-hidden="true">{{sw-icon "list:bold" "h-6 w-6"}}</label>
      <a class="btn btn-ghost min-w-0 gap-2 px-1 text-left text-base font-bold leading-tight tracking-tight" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="shrink-0 h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex shrink-0 h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}
        <span class="line-clamp-2 min-w-0 whitespace-normal break-words">{{ company.name }}</span>'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'nav-header'
  AND instr(json_extract(data, '$.source'),
'    <div class="navbar-start">
      <label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list:bold" "h-6 w-6"}}</label>
      <a class="btn btn-ghost gap-2 px-1 text-base font-bold tracking-tight" href="{{sw-url ''/''}}">
        {{#if company.icon}}<img class="h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}
        {{ company.name }}') > 0;
--> statement-breakpoint
-- The phone bar's right end goes with its left end (the statement above), or the toggle would land in the middle.
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'    <div class="navbar-end">{{sw-theme-toggle}}</div>',
'    <div class="navbar-end w-auto shrink-0">{{sw-theme-toggle}}</div>'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'nav-header'
  AND instr(json_extract(data, '$.source'),
'    <div class="navbar-end">{{sw-theme-toggle}}</div>') > 0
  AND instr(json_extract(data, '$.source'), '<div class="navbar-start w-auto min-w-0 flex-1">') > 0;
--> statement-breakpoint
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'        <a class="flex items-center gap-2 text-base font-bold tracking-tight" href="{{sw-url ''/''}}">{{#if company.icon}}<img class="h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}{{ company.name }}</a>
        <label for="sw-nav-drawer" class="btn btn-ghost btn-square btn-sm" aria-label="Close">{{sw-icon "x" "h-5 w-5"}}</label>',
'        <a class="flex min-w-0 items-center gap-2 text-base font-bold tracking-tight" href="{{sw-url ''/''}}">{{#if company.icon}}<img class="shrink-0 h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex shrink-0 h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}<span class="min-w-0 break-words">{{ company.name }}</span></a>
        <label for="sw-nav-drawer" class="btn btn-ghost btn-square btn-sm shrink-0" aria-label="Close">{{sw-icon "x" "h-5 w-5"}}</label>'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'nav-header'
  AND instr(json_extract(data, '$.source'),
'        <a class="flex items-center gap-2 text-base font-bold tracking-tight" href="{{sw-url ''/''}}">{{#if company.icon}}<img class="h-7 w-7 rounded-lg object-cover" src="{{sw-url company.icon}}" alt="" aria-hidden="true" />{{else}}<span class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-secondary text-primary-content">{{sw-icon "compass" "h-4 w-4"}}</span>{{/if}}{{ company.name }}</a>
        <label for="sw-nav-drawer" class="btn btn-ghost btn-square btn-sm" aria-label="Close">{{sw-icon "x" "h-5 w-5"}}</label>') > 0;
--> statement-breakpoint
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'  <div class="flex-1"><a class="btn btn-ghost text-xl" href="{{sw-url ''/''}}">{{ company.name }}</a></div>',
'  <div class="flex-1"><a class="btn btn-ghost w-max max-w-80 text-left text-xl" href="{{sw-url ''/''}}"><span class="line-clamp-2 min-w-0 whitespace-normal break-words">{{ company.name }}</span></a></div>'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'navbar'
  AND instr(json_extract(data, '$.source'),
'  <div class="flex-1"><a class="btn btn-ghost text-xl" href="{{sw-url ''/''}}">{{ company.name }}</a></div>') > 0;
--> statement-breakpoint
-- The closed slide-in menu cast its shadow over the page's left edge: it has one only while open.
UPDATE content
SET data = json_set(data, '$.source', replace(json_extract(data, '$.source'),
'-translate-x-full flex-col bg-base-100 shadow-2xl transition-transform duration-300 peer-checked:translate-x-0">',
'-translate-x-full flex-col bg-base-100 transition-transform duration-300 peer-checked:translate-x-0 peer-checked:shadow-2xl">'))
WHERE project_id = '__global__' AND kind = 'snippet' AND entity_id = 'nav-header'
  AND instr(json_extract(data, '$.source'),
'-translate-x-full flex-col bg-base-100 shadow-2xl transition-transform duration-300 peer-checked:translate-x-0">') > 0;
