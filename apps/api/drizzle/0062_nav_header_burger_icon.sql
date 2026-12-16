-- Give the built-in `nav-header` library snippet the bold burger icon.
--
-- WHY: the default icon weight is filled, and the filled "list" glyph is a solid tile with three lines cut
-- out of it, so the phone menu button read as a dark square. The built-in source now says "list:bold", but
-- the library is seeded ONCE: an instance that already has its row would keep the old icon for good.
--
-- Only the stock line is replaced, exactly as it shipped. A library copy whose button an admin rewrote does
-- not contain it and is left alone, and so is every project's own menu (that source belongs to the site).
--
-- `updated_at` is NOT moved, on purpose. An edit to a library snippet marks the sites that use it as having
-- changes to publish, and an upgrade must not do that to them. Idempotent: a second run matches no row.
UPDATE content
SET data = json_set(
  data,
  '$.source',
  replace(
    json_extract(data, '$.source'),
    '<label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list" "h-6 w-6"}}</label>',
    '<label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list:bold" "h-6 w-6"}}</label>'
  )
)
WHERE project_id = '__global__'
  AND kind = 'snippet'
  AND entity_id = 'nav-header'
  AND instr(
    json_extract(data, '$.source'),
    '<label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list" "h-6 w-6"}}</label>'
  ) > 0;
