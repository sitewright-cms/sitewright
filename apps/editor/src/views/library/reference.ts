// The TEMPLATE REFERENCE: a static, in-repo guide to everything the code-first authoring surface
// gives an author — the curated Handlebars helpers, the `data-sw-*` editable directives, the binding
// namespaces, and the loop/system variables. Surfaced read-only in the Library side-panel
// (ReferenceModal).
//
// The Directives / Bindings / Variables tabs are DERIVED from the canonical registries in
// @sitewright/schema (SW_DIRECTIVES / BINDING_NAMESPACES / LOOP_VARIABLES), which drift tests in
// @sitewright/blocks pin to the engine's real behavior (the resolveDirectives attr set, the render
// context's author-facing keys, a live {{#each}} render) — so these tabs can't drift from what ships.
// The Helpers tab stays authored but is coverage-guarded by reference-sync.test against
// `registeredSwHelpers()`. Expressions / Block helpers / Partials / Effects are language built-ins +
// CSS conventions with no runtime registry, so they remain authored here.
import {
  SW_DIRECTIVES,
  BINDING_NAMESPACES,
  LOOP_VARIABLES,
  type SwDirective,
  type BindingDoc,
  type LoopVariable,
} from '@sitewright/schema';

export interface ReferenceArg {
  name: string;
  desc: string;
}

export interface ReferenceEntry {
  /** Stable, group-scoped id. */
  id: string;
  /** The prominent monospace signature (also the copy target). */
  syntax: string;
  /** Short title / primary search term. */
  name: string;
  keywords?: string;
  description: string;
  /** Named arguments/parts, when the entry takes any. */
  args?: ReferenceArg[];
  /** A copyable example snippet. */
  example?: string;
  /** A caveat or cross-reference. */
  note?: string;
  /** Suppress the Copy button (for "don't do this" entries with nothing worth copying). */
  noCopy?: boolean;
}

export interface ReferenceGroup {
  id: string;
  title: string;
  blurb: string;
  entries: ReferenceEntry[];
}

// Registry → ReferenceEntry. The registry items carry exactly the displayable fields (id/syntax/name/
// keywords/description/example/note) plus a discriminator the docs don't render (attr · namespace ·
// source), so the rendered entry is the registry content verbatim — nothing to hand-maintain here.
// NOTE: this projects a fixed field set. If a registry type ever gains a NEW displayable field, add
// it to ReferenceEntry AND mirror it here, or it will be silently dropped from the rendered docs.
function toReferenceEntry(r: SwDirective | BindingDoc | LoopVariable): ReferenceEntry {
  return {
    id: r.id,
    syntax: r.syntax,
    name: r.name,
    keywords: r.keywords,
    description: r.description,
    example: r.example,
    note: r.note,
  };
}

export const REFERENCE_GROUPS: ReferenceGroup[] = [
  {
    id: 'expressions',
    title: 'Output & expressions',
    blurb: 'Print a bound value. Output is always HTML-escaped — raw output (triple-stache) is disabled.',
    entries: [
      {
        id: 'expr-output',
        syntax: '{{ value }}',
        name: 'Output a value',
        keywords: 'expression interpolate print escape',
        description: 'Prints a bound value, HTML-escaped so it can never inject markup. Read a nested value with a dotted path.',
        example: '<h1>{{ company.name }}</h1>\n<p>{{ page.title }}</p>',
      },
      {
        id: 'expr-raw',
        syntax: '{{{ raw }}}',
        name: 'Raw output — not allowed',
        keywords: 'triple stache raw html unescaped forbidden',
        description:
          'Triple-stache raw output is REJECTED by the template validator (it would be an XSS hole). To emit rich HTML, use the data-sw-html directive (sanitized) or an Html block.',
        noCopy: true,
      },
    ],
  },
  {
    id: 'helpers',
    title: 'Helpers',
    blurb: 'Curated inline helpers. (Tenants cannot register their own — these are the whole set.)',
    entries: [
      {
        id: 'h-url',
        syntax: '{{sw-url value}}',
        name: 'sw-url',
        keywords: 'link href src safe sanitize url',
        description:
          'Scheme-sanitizes a URL for an href/src (blocks javascript:/data:/protocol-relative). Always use it for href/src. (Internal root-relative links are additionally rebased to a portable path by the publish pipeline.) The sw- prefix keeps it clear of dataset fields named "url".',
        args: [{ name: 'value', desc: 'A URL or root-relative path.' }],
        example: '<a href="{{sw-url \'/about\'}}">About</a>\n<img src="{{sw-url image}}" alt="">',
      },
      {
        id: 'h-page-url',
        syntax: '{{sw-page-url "<page id>"}}',
        name: 'sw-page-url',
        keywords: 'link page id translation language locale multilingual href',
        description:
          'A link to another page by its id, in the reader’s language: on a German page it emits the German version’s address (/de/kontakt/), on the main language the main page’s. Use it for links in a page your translations inherit — a literal {{sw-url \'/contact\'}} sends every language to the main-language page. It also survives renaming or moving the page. An unknown id renders "#".',
        args: [{ name: 'page id', desc: 'The id of the page to link to (any language version of it).' }],
        example: '<a href="{{sw-page-url "contact"}}">Contact</a>',
      },
      {
        id: 'h-date',
        syntax: '{{sw-date value [format]}}',
        name: 'sw-date',
        keywords: 'time format iso date year now current copyright',
        description: 'Formats a date as UTC YYYY-MM-DD, or "iso" (full ISO) / "YYYY" (year only). A value of "now" — or a bare {{sw-date}} — uses the CURRENT date, so {{sw-date "now" "YYYY"}} always renders the current year (e.g. a © line). Empty for an unparseable value.',
        args: [
          { name: 'value', desc: 'A date string, number, or Date — or "now" for the current date.' },
          { name: 'format', desc: 'Optional — "iso" for the full ISO timestamp, "YYYY" for the year only.' },
        ],
        example: '{{sw-date published}}\n{{sw-date published "iso"}}\n© {{sw-date "now" "YYYY"}}',
      },
      {
        id: 'h-icon',
        syntax: '{{sw-icon "name[:weight]" ["classes"]}}',
        name: 'sw-icon',
        keywords: 'svg phosphor lucide glyph icon brand logo social whatsapp github weight thin bold duotone flag',
        description:
          'Inlines a built-in icon as an SVG. A BARE name is a PHOSPHOR glyph, FILLED by default — add ":weight" to pick thin, light, regular, bold, fill or duotone (e.g. "check:thin"). Browse names in the Library → Icons gallery (click one to copy its snippet). A familiar Lucide name still works: it renders its Phosphor twin where one is mapped, else a Lucide outline. A "brand:slug" name is a filled brand/social logo (e.g. "brand:whatsapp", "brand:github", "brand:x") that themes to the current text color. The two are distinct: "whatsapp" alone is NOT the logo — you need the "brand:" prefix. A "flag:cc" name is a country flag — the spelling a flag takes as an icon NAME, which is what a PICKER stores (a dataset "icon" field, an image-map hotspot); to write a flag by hand use {{sw-flag "de"}}, which renders the same artwork. Social profiles store the full name for you, so {{sw-icon icon}} over company.social just works. The sw- prefix keeps it out of the dataset FIELD namespace, so a field named "icon" is read plainly as {{icon}}.',
        args: [
          { name: 'name', desc: 'A Phosphor name with an optional weight (e.g. "arrow-right", "check:thin"), "brand:slug" for a brand logo (e.g. "brand:x"), or "flag:cc" / "flag:cc-circle" for a country flag.' },
          { name: 'classes', desc: 'Optional Tailwind classes (default "h-5 w-5").' },
        ],
        example:
          '{{sw-icon "arrow-right" "h-4 w-4"}}\n' +
          '{{sw-icon "brand:whatsapp"}}\n' +
          '\n' +
          '{{#each company.social}}\n' +
          '  {{sw-icon icon}}\n' +
          '{{/each}}',
      },
      {
        id: 'h-flag',
        syntax: '{{sw-flag "code" ["classes"]}}',
        name: 'sw-flag',
        keywords: 'flag country nation language locale region svg de us gb eu circle',
        description:
          'Inlines a FULL-COLOR country flag as an SVG (its own colors — unlike sw-icon it is NOT themeable, which is why it is a separate helper). The argument is an ISO 3166-1 alpha-2 country code, plus "eu" for the European Union: a bare code is the rectangular 4:3 flag; a "code-circle" suffix is the round variant (e.g. "de-circle"). Browse them in the Library → Country flags gallery, searchable by country name. The country name becomes the accessible label. This is also the only way to render a DYNAMIC flag — a template cannot join strings, so a per-locale switcher looks up a bare code from a map. Tip: flags are a poor proxy for LANGUAGES (Spanish ≠ Spain) — prefer them for country/region selectors, and pass an explicit country code per locale in a language switcher.',
        args: [
          { name: 'code', desc: 'An ISO alpha-2 country code ("de", "us", "gb", "eu"), or "code-circle" for the round flag.' },
          { name: 'classes', desc: 'Optional Tailwind classes (default "h-4"; circular default "h-5 w-5").' },
        ],
        example:
          '{{sw-flag "de" "h-4 rounded-sm"}}\n' +
          '{{sw-flag "jp-circle"}}\n' +
          '\n' +
          '{{! a dynamic flag — the map holds bare COUNTRY codes }}\n' +
          '{{sw-flag (lookup @root.website.data.locale_flags locale)}}',
        note: 'Building a language switcher? See the “multilingual (i18n)” entry — map each locale to a COUNTRY code first ({{sw-flag}} wants a country, so en→gb, pt-BR→br, uk→ua), don’t pass the locale straight in. ({{sw-icon "flag:de"}} renders the same flag — that spelling is for a picked icon NAME, e.g. a dataset “icon” field.)',
      },
      {
        id: 'h-truncate',
        syntax: '{{sw-truncate text N}}',
        name: 'sw-truncate',
        keywords: 'clip ellipsis shorten truncate',
        description: 'Clips text to at most N characters, adding an ellipsis when clipped.',
        args: [
          { name: 'text', desc: 'The string to clip.' },
          { name: 'N', desc: 'Maximum length (default 100).' },
        ],
        example: '<p>{{sw-truncate summary 80}}</p>',
      },
      {
        id: 'h-stagger',
        syntax: '{{sw-stagger @index [step] [max]}}',
        name: 'sw-stagger',
        keywords: 'stagger delay animation reveal index loop each sequence cascade arithmetic multiply',
        description:
          'The reveal DELAY in milliseconds for item @index of a loop — index x step, capped at max — so a grid animates in one item after another instead of all at once. Drop it straight into data-sw-delay inside an {{#each}}. The cap matters: without it a 40-item grid would delay its last card by several seconds and the animation reads as a stuck page; everything past the cap lands together.',
        args: [
          { name: '@index', desc: 'The loop index — pass @index inside any {{#each}}.' },
          { name: 'step', desc: 'Milliseconds between consecutive items (default 100).' },
          { name: 'max', desc: 'Upper bound on the delay (default 600).' },
        ],
        example:
          '{{#each dataset.services}}\n' +
          '  <div data-sw-animation="fade-up" data-sw-delay="{{sw-stagger @index 90}}" class="card">{{title}}</div>\n' +
          '{{/each}}',
        note: 'Pair it with data-sw-animation — see the “scroll animations” entry. For a long list, lower the step (60-80ms) rather than raising the cap. General arithmetic exists too (see “arithmetic”), but this one already applies the cap a long list needs.',
      },
      {
        id: 'h-list-window',
        syntax: '{{#each (sw-paginate list pageNo perPage)}}…{{/each}}',
        name: 'sw-paginate — page a long list',
        keywords:
          'sw-paginate sw-slice sw-limit sw-offset sw-length paginate pagination page pages archive blog news window slice limit offset first latest last count length recent take skip',
        description:
          'Renders one WINDOW of a list instead of all of it. {{sw-paginate}} takes page N of perPage-sized pages (1-based, like the number a visitor reads), so a run of archive pages can share ONE template and differ only by a page.data.page_no. The others are the plain cases: (sw-limit list 6) is the first six, (sw-offset list 6) is everything after them, and (sw-slice list start end) is an exact window with Array-slice semantics — a NEGATIVE start counts from the end, so (sw-slice posts -3) is the latest three. {{sw-length list}} counts, for a "showing 10 of 831" line. All four return a list, so they go in subexpression position inside {{#each}} and compose with each other.',
        args: [
          { name: 'list', desc: 'Any array binding: dataset.<slug>, page.children, or pages.<slug>._attributes.children.' },
          { name: 'pageNo', desc: 'Which page, 1-based. Page 0/negative/missing is page 1; past the end renders nothing.' },
          { name: 'perPage', desc: 'Items per page.' },
        ],
        example:
          '{{! Every archive page renders this same template; only page.data.page_no differs. }}\n' +
          '<ul>\n' +
          '{{#each (sw-paginate pages.news._attributes.children page.data.page_no 10)}}\n' +
          '  <li><a href="{{sw-url path}}">{{title}}</a></li>\n' +
          '{{/each}}\n' +
          '</ul>\n' +
          '<p>Page {{page.data.page_no}} of {{sw-ceil (sw-div (sw-length pages.news._attributes.children) 10)}}</p>\n' +
          '{{#if (sw-lt page.data.page_no 84)}}<a href="/news-{{sw-add page.data.page_no 1}}">Next</a>{{/if}}\n' +
          '\n' +
          '{{! The simple cases }}\n' +
          '{{#each (sw-limit dataset.news 3)}}…{{/each}}      {{! the first three }}\n' +
          '{{#each (sw-slice dataset.news -3)}}…{{/each}}      {{! the latest three }}\n' +
          '{{#each (sw-offset dataset.news 3)}}…{{/each}}      {{! everything after the first three }}',
        note: 'A MISSING count leaves the list intact rather than emptying it — an over-long list is visibly wrong, while an empty one reads as “nothing here”. Posts as child PAGES: a page reads its own via page.children, and any OTHER page reads them by name via pages.<slug>._attributes.children — that is what lets archive page 2 list the archive root’s posts. A listing is bounded by its serialized size (~2 MB) with the true count always available as {{page.childrenTotal}}; past that, model the content as a dataset.',
      },
      {
        id: 'h-list-shape',
        syntax: "{{#each (sw-where list 'field' value)}}…{{/each}}",
        name: 'sw-where / sw-sort / sw-group — shape a list',
        keywords:
          'sw-where sw-sort sw-group sw-includes filter where select query sort order by ascending descending group by bucket category month upcoming past dataset list',
        description:
          'Query a list in the template instead of storing a second copy of it. (sw-where list \'field\' value) keeps the rows whose field equals value; a four-argument form takes an OPERATOR — \'gte\', \'lte\', \'gt\', \'lt\', \'ne\' — and the literal \'now\' as a value compares against the current time, so "upcoming events" is a live query rather than a field someone has to maintain. (sw-sort list \'field\') orders by a field, dir=\'desc\' reverses it, and ISO dates compare correctly as strings. (sw-group list \'field\') buckets the rows into {key, items} pairs — one loop for the headings, an inner loop for each bucket. {{sw-includes haystack needle}} is membership in a list or a substring in a string, returning a boolean for {{#if}}.',
        args: [
          { name: 'list', desc: 'Any array binding: dataset.<slug>, page.children, page.data.<key>.' },
          { name: 'field', desc: 'The field to test, sort or group by. A dotted path reaches into a nested value.' },
          { name: 'op', desc: 'sw-where, 4-argument form: gte · lte · gt · lt · ne. Omitted means equality.' },
          { name: 'value', desc: "The value to compare against. The literal 'now' compares against the current time." },
        ],
        example:
          '{{! the next four events, soonest first — no "upcoming" flag to keep up to date }}\n' +
          "{{#each (sw-limit (sw-sort (sw-where dataset.events 'starts' 'gte' 'now') 'starts') 4)}}\n" +
          '  <li>{{sw-date starts \'medium\'}} — {{title}}</li>\n' +
          '{{/each}}\n' +
          '\n' +
          '{{! a downloads page grouped by its own category field }}\n' +
          "{{#each (sw-group dataset.documents 'category')}}\n" +
          '  <h3>{{key}}</h3>\n' +
          '  {{#each items}}<a href="{{sw-url file}}">{{title}}</a>{{/each}}\n' +
          '{{/each}}',
        note: 'All three return a LIST, so they nest in subexpression position and compose with sw-limit / sw-paginate. A row missing the field is dropped by sw-group and sorts last in sw-sort, so a half-filled dataset degrades quietly rather than throwing.',
      },
      {
        id: 'h-strings',
        syntax: "{{sw-concat a b …}} · {{sw-default value fallback}} · {{sw-join list ', '}} · {{#each (sw-split value ',')}}",
        name: 'sw-concat / sw-default / sw-join / sw-split — build strings',
        keywords:
          'sw-concat sw-default sw-join sw-split concat concatenate join split string text fallback default empty href class id csv comma separated list sizes tags',
        description:
          'Handlebars has no "+", so without these an author hard-codes a value that should be built. {{sw-concat a b …}} joins its arguments into one string — this is how a dynamic href, id or class gets built. {{sw-default value fallback}} takes the first argument that is not empty, which is how a page falls back to a shared value without an {{#if}} wrapper. {{sw-join list \', \'}} turns a list into a sentence (field=\'name\' picks one field off each row). (sw-split value \',\') is the inverse: a delimited FIELD as a list, so a size run or a tag list stored in one cell — which is what an author can type — can be looped.',
        args: [
          { name: 'a b …', desc: 'sw-concat: any number of values. null/undefined contribute nothing, never the text "undefined".' },
          { name: 'fallback', desc: 'sw-default: used when the value is null, undefined or an empty string. 0 and false are kept.' },
          { name: 'separator', desc: "sw-join / sw-split: the separator. Defaults to ', ' for join and ',' for split." },
          { name: 'field', desc: 'sw-join only, NAMED: field=\'name\' joins that field off each row instead of the rows themselves.' },
        ],
        example:
          '{{! a next-page link built from a number }}\n' +
          '<a href="{{sw-url (sw-concat \'/news-\' (sw-add page.data.page_no 1))}}">Older</a>\n' +
          '\n' +
          '{{! a per-page heading that falls back to a site-wide one }}\n' +
          '<h2>{{sw-default page.data.heading website.data.default_heading}}</h2>\n' +
          '\n' +
          '{{! one add-to-cart button per size, from a single "32, 34, 36" cell }}\n' +
          "{{#each (sw-split sizes ',')}}\n" +
          "  {{sw-add-to-cart sku=(sw-concat ../name ' — ' this) name=../name price=../price label=this}}\n" +
          '{{/each}}\n' +
          '\n' +
          "{{sw-join (sw-limit dataset.staff 3) ', ' field='name'}}",
        note: 'sw-concat escapes its result, so it is safe in text and in an attribute. sw-split trims each piece and drops empties, so a trailing separator and "a, b,, c" both behave; an array passes straight through.',
      },
      {
        id: 'h-json-data',
        syntax: '{{sw-json-data value id="products"}}',
        name: 'sw-json-data — hand data to a script',
        keywords:
          'sw-json-data json script data island parse client javascript fetch pagination filter sort map chart ld+json structured data application/json',
        description:
          'Emits the value as an inert data island — <script type="application/json" id="…">…</script> — for page JavaScript to read with JSON.parse(document.getElementById(\'…\').textContent). This is the ONLY way to get structured data to a script: a template may not interpolate inside a <script> body at all (that is a template error, because a value there could close the tag), so the helper emits the whole element and escapes the payload itself. Use it for a list a script filters, sorts or paginates in the browser, for a widget\'s configuration, or with type="application/ld+json" for your own structured data. Add size="sm" to size the images it carries (xs|sm|md|lg|xl): fields= can only pick a field, never transform it, so without it an island\'s image URLs are published at the default variant and a script painting small cards downloads the largest one. For a list too large to inline, declare a data FILE instead (website.dataFiles) and fetch it from data/&lt;name&gt;.json: an island is re-sent with every page view, a file ships once and is cached. A folder-sourced file can carry TWO urls per image — `size` for the tile and `full` for what a lightbox opens — because one variant cannot be both a 350px thumbnail and a full-screen photo.',
        args: [
          { name: 'value', desc: 'What to serialize — a dataset, a page field, any projection. NOT a whole namespace (see the note).' },
          { name: 'id', desc: 'NAMED, required: the element id the reading script looks up. A plain name — letters, digits, - and _.' },
          { name: 'type', desc: 'NAMED, optional: application/json (default) or application/ld+json. Executable types are refused.' },
          { name: 'fields', desc: 'NAMED, optional: comma-separated field names kept from each row. Dotted paths keep their shape ("data.date" → {data:{date}}); a trailing ":N" caps a string field ("description:130"), so the island carries what the card shows. Applied BEFORE the size limit.' },
        ],
        example:
          '{{! a gallery the page filters without a round-trip }}\n' +
          '{{sw-json-data page.data.tiles id="tiles"}}\n' +
          '\n' +
          '{{! only the fields the card needs — a page listing is far too big without this }}\n' +
          '{{sw-json-data pages.news._attributes.children id="posts" fields="title,path,image,description:130,data.date"}}\n' +
          '\n' +
          '{{! only the columns the grid needs }}\n' +
          "{{sw-json-data (sw-limit dataset.products 200) id=\"products\"}}\n" +
          '\n' +
          '<script>\n' +
          "  const rows = JSON.parse(document.getElementById('products').textContent);\n" +
          '</script>',
        note: 'It REFUSES, with a visible HTML comment saying why, rather than emitting something wrong: a whole ambient namespace (website / pages / dataset — pass a projection like dataset.products), a value containing a credential-shaped key, anything unserializable, and anything over 256 KB (use a data file). The payload is escaped so no value can close the <script> element.',
      },
      {
        id: 'h-math',
        syntax: '{{sw-add a b}} · {{sw-sub a b}} · {{sw-mul a b}} · {{sw-div a b}} · {{sw-mod a b}}',
        name: 'arithmetic',
        keywords:
          'sw-add sw-sub sw-mul sw-div sw-mod sw-round sw-ceil sw-floor sw-min sw-max math arithmetic add subtract multiply divide modulo remainder round ceiling floor min max sum count number calculate offset index',
        description:
          'Arithmetic on bound values. {{sw-add}} / {{sw-sub}} / {{sw-mul}} / {{sw-div}} / {{sw-mod}} are the five operations; {{sw-ceil}}, {{sw-floor}} and {{sw-round}} round (sw-round takes an optional number of decimals), and {{sw-min}} / {{sw-max}} take the smallest/largest of any number of arguments. Numeric STRINGS count, because a page.data value or a control-bound number usually arrives as text. Everything else counts as 0. The result is ALWAYS a finite number: dividing by zero is 0, and an overflow is 0 — never NaN or Infinity, which inside an attribute would be invisible garbage that nothing reports.',
        args: [
          { name: 'a, b', desc: 'Numbers, or numeric strings. A non-numeric value counts as 0.' },
          { name: 'decimals', desc: 'sw-round only: how many decimal places to keep (default 0, max 10).' },
        ],
        example:
          '{{! how many pages an archive needs }}\n' +
          '{{sw-ceil (sw-div (sw-length dataset.news) 10)}}\n' +
          '\n' +
          '{{! the running item number inside a windowed loop — @index restarts at 0 per page }}\n' +
          '{{#each (sw-paginate dataset.news page.data.page_no 10)}}\n' +
          '  <li>#{{sw-add (sw-mul (sw-sub page.data.page_no 1) 10) (sw-add @index 1)}} — {{title}}</li>\n' +
          '{{/each}}\n' +
          '\n' +
          '{{! every third card starts a new row }}\n' +
          '{{#if (eq (sw-mod @index 3) 0)}}<div class="row">{{/if}}\n' +
          '{{sw-round price 2}} · {{sw-min stock 10}} · {{sw-max rating 1}} · {{sw-floor score}}',
        note: 'For a per-item animation delay use {{sw-stagger}} instead — it applies the cap a long list needs.',
      },
      {
        id: 'h-compare',
        syntax: '{{#if (sw-lt a b)}}…{{/if}}',
        name: 'sw-lt / sw-gt / sw-lte / sw-gte',
        keywords: 'sw-lt sw-gt sw-lte sw-gte compare comparison less greater than smaller bigger between range if conditional next prev',
        description:
          'Numeric comparison, for conditional rendering: {{sw-lt}} (<), {{sw-gt}} (>), {{sw-lte}} (<=) and {{sw-gte}} (>=). Each returns a boolean, so it goes inside {{#if}} / {{#unless}} or an attribute. Deliberately NUMBER-only: if either side is not a number the answer is false, rather than silently falling back to text order where "10" < "9" is true. For equality use (eq a b) / (ne a b).',
        args: [
          { name: 'a, b', desc: 'Numbers, or numeric strings. Anything else makes the comparison false.' },
        ],
        example:
          '{{#if (sw-gt page.data.page_no 1)}}<a href="/news-{{sw-sub page.data.page_no 1}}">Previous</a>{{/if}}\n' +
          '{{#if (sw-lte stock 3)}}<span class="badge">Only {{stock}} left</span>{{/if}}\n' +
          '{{#if (sw-gte rating 4)}}★ Top rated{{/if}}',
      },
      {
        id: 'h-json',
        syntax: '{{sw-json value}}',
        name: 'sw-json',
        keywords: 'json stringify pretty print debug inspect object array data dump',
        description:
          'Pretty-prints any value as indented JSON — an object, array, string, number, or boolean. For INSPECTING/DEBUGGING data: drop it in a <pre> to read a value while building (e.g. <pre>{{sw-json page.data}}</pre>). Output is HTML-escaped like every binding, so it is NOT valid inside a <script type="application/ld+json"> block (quotes become &quot;) — use it to read, not to emit machine-parsed JSON. Empty for a missing or non-serializable (circular) value; the output is length-capped.',
        args: [{ name: 'value', desc: 'Any bound value to serialize.' }],
        example: '<pre>{{sw-json page.data}}</pre>\n{{sw-json company.social}}',
      },
      {
        id: 'h-image',
        syntax: '{{sw-image url [alt=] [sizes=] [class=] [loading=eager] [format=avif] [editable=key] [lightbox=true] [caption=]}}',
        name: 'sw-image',
        keywords: 'image img picture responsive srcset lazy lqip thumbnail webp avif media photo editable replaceable data-sw-src',
        description:
          'Responsive image for a PROJECT image. Pass a media URL (from the file manager, company.image, or a {{#sw-folder}}/dataset item) and it emits an <img> with a WebP srcset across sizes, intrinsic width/height (no layout shift), a blurred LQIP placeholder, and loading="lazy". Thumbnails are generated on demand and only the referenced sizes ship in the export. format=avif emits a <picture> with an AVIF source above the WebP one (smaller on supporting browsers, at ~2x the generated files). An external/unknown URL degrades to a plain lazy <img>. Add editable="key" to make it replaceable from the preview (a hand-written <img data-sw-src> is editable but ships one uncapped file; this gives you both).',
        args: [
          { name: 'url', desc: 'A project media URL (e.g. company.image, a {{#sw-folder}} item url, or a dataset image field).' },
          { name: 'alt=', desc: "Alt text (defaults to the asset's stored alt, else its file name without the extension)." },
          { name: 'sizes=', desc: 'The CSS `sizes` attribute — how wide it renders per breakpoint. Default 100vw.' },
          { name: 'class=', desc: 'Classes for the <img>/<picture> <img>.' },
          { name: 'format=', desc: 'avif to emit a <picture> with an AVIF tier (otherwise a single WebP <img>).' },
          { name: 'editable=', desc: 'A key that makes the image REPLACEABLE in the editor (emits data-sw-src) — click it in the preview to pick a different file. A replacement from the project library stays responsive: its srcset, width/height and LQIP are rebuilt for the NEW file (your sizes, class and any alt= you wrote are kept; an alt left to default came from the old file, so it follows the new one). A pasted external URL or an SVG has no sizes to rebuild, so it ships as a plain <img src> — and so does any replacement of an image that rendered without a srcset to begin with (its url was an SVG, external or unknown file): the new photo then ships as the single full-size (2400px) file.' },
        ],
        example: '{{sw-image company.image alt=company.name class="w-full rounded-xl"}}\n{{! GALLERY: thumbnails in the grid, full image in the lightbox }}\n{{#sw-folder "gallery"}}{{sw-image url alt=alt lightbox=true sizes="(min-width:640px) 33vw, 100vw"}}{{/sw-folder}}',
      },
      {
        id: 'h-active',
        syntax: '{{#if (sw-active path)}}…{{/if}}',
        name: 'sw-active',
        keywords: 'nav navbar active current page highlight menu aria-current trail',
        description:
          'Highlights the current page in a menu — returns a BOOLEAN for use in #if, comparing a route to the page being rendered (no JS; resolved at build, works in the live preview too). By DEFAULT it matches the ACTIVE TRAIL: a parent/dropdown route stays active while you are on one of its children (so "/services" is active on "/services/web-design"). Pass exact=true to match the current page ONLY — use that for aria-current="page". Both routes are root-relative; a home route — the root "/" or a locale home like "/es" on a localized page — only matches itself. Pair it with the auto-nav: inside {{#each nav.header}} the item route is `path`.',
        args: [
          { name: 'path', desc: 'A root-relative route, e.g. "/about" or the nav item\'s `path`.' },
          { name: 'exact', desc: 'Optional hash — exact=true matches the current page only (no ancestor/trail).' },
        ],
        example:
          '{{#each nav.header}}\n' +
          '  <li><a href="{{sw-url path}}"\n' +
          '         class="{{#if (sw-active path)}}active{{/if}}"\n' +
          '         {{#if (sw-active path exact=true)}}aria-current="page"{{/if}}>{{sw-label}}</a></li>\n' +
          '{{/each}}',
        note: 'The route must be root-relative (start with "/"). The .active class is what a nav EFFECT (sw-nav-*) styles — see “Nav & button effects”. The trail default lights a dropdown parent while you are on a child; pass exact=true (unquoted, not "true") for a leaf-only highlight — and use it for aria-current="page", omitting the attribute on non-current items.',
      },
      {
        id: 'h-blank',
        syntax: '{{#unless (sw-blank value)}}…{{/unless}}',
        name: 'sw-blank',
        keywords: 'empty blank optional caption hide wrapper conditional richtext whitespace',
        description:
          'Returns a BOOLEAN: does `value` have NO visible content? True when it is missing, whitespace-only, or the empty richtext markup a cleared WYSIWYG editor leaves behind (<p></p>, <p><br></p>, &nbsp;) — which a plain {{#if}} would wrongly treat as truthy. Embedded media (img/svg/iframe/video/…) counts as content, so an image-only value is NOT blank. No JS — resolved at build (works in the live preview too). Use it with {{#unless}} to OMIT a wrapper/box around an empty optional field, so it never ships an empty panel.',
        args: [{ name: 'value', desc: 'A text or richtext value, e.g. an optional caption or dataset field.' }],
        example:
          '{{#each slides}}\n' +
          '  {{#unless (sw-blank caption)}}\n' +
          '    <div class="caption-pill">{{sw-html caption}}</div>\n' +
          '  {{/unless}}\n' +
          '{{/each}}',
        note: 'This is exactly how the Hero slider widget hides a slide’s caption pill when that slide has no caption. Reach for {{#if value}} only for plain text; for an optional richtext field use {{#unless (sw-blank value)}} so cleared-editor residue doesn’t render an empty box.',
      },
      {
        id: 'h-translate',
        syntax: '{{sw-translate "key" [default="…"]}}',
        name: 'sw-translate',
        keywords: 'translate i18n locale translation localize string label multilingual',
        description:
          'Outputs a translated string for the current page locale from the project translation catalog (website.translations), falling back to the default locale, then to default=, then to empty. No JS — resolved at build (works in the live preview too). The output is escaped, so it is safe in text OR an attribute (alt / aria-label / placeholder / title). The catalog is a dedicated per-locale table, separate from website.data.',
        args: [
          { name: 'key', desc: 'The translation key — an identifier or dotted scope path like nav_cta or cart.title.' },
          { name: 'default', desc: 'Optional hash — text shown when the key has no value in any locale.' },
        ],
        example: '<a href="{{sw-url "/contact"}}">{{sw-translate "nav_contact" default="Contact"}}</a>',
        note: 'Translations live in the project translation catalog (website.translations), NOT in website.data. A missing/empty cell falls back to the default-locale string, so untranslated locales never render blank.',
      },
      {
        id: 'h-add-to-cart',
        syntax: '{{sw-add-to-cart sku= name= price= [image=] [label=] [class=]}}',
        name: 'sw-add-to-cart',
        keywords: 'shop cart ecommerce buy product add basket order',
        description:
          'MINI SHOP: an “add to cart” button for a product. The browser cart (see {{sw-cart}}) tracks it and hands the order to a channel configured in Settings → Website → Shop. Prices are non-authoritative — it sends an order inquiry. Use it inside a products loop, e.g. {{#each dataset.products}}.',
        args: [
          { name: 'sku', desc: 'Stable product key (falls back to name); dedupes in the cart.' },
          { name: 'name', desc: 'Product name shown in the cart + order.' },
          { name: 'price', desc: 'A number; the cart formats it with the configured currency.' },
          { name: 'prices', desc: 'With shop MARKETS: the price per market ({ eu: 95, ch: 99 }, a dataset Prices field). A market with no price does not sell the product; price= alone sells in the first (default) market only.' },
          { name: 'image', desc: 'Optional product image URL.' },
          { name: 'label', desc: 'Optional per-button text. Falls back to the site-wide Shop settings label, then to “Add to cart”.' },
          { name: 'class', desc: 'Optional CSS classes for the button.' },
        ],
        example:
          '{{#each dataset.products}}\n' +
          '  <div class="card">{{name}}\n' +
          '    {{sw-add-to-cart sku=sku name=name price=price image=image class="btn btn-primary btn-sm"}}\n' +
          '  </div>\n' +
          '{{/each}}',
        note: 'Configure the currency + checkout channels (WhatsApp / email / payment link / order form) in Settings → Website → Shop, or use the global:shop page template.',
      },
      {
        id: 'h-price',
        syntax: '{{sw-price prices= [price=] [class=]}}',
        name: 'sw-price',
        keywords: 'shop price market currency multi-currency',
        description:
          'SHOP MARKETS: a product’s price as text. Rendered in the default market’s currency, then switched by the cart to the visitor’s market — or to “Not available in …” where the product is not sold there. Display only: checkout charges from the published price list.',
        args: [
          { name: 'prices', desc: 'The price per market, e.g. a dataset Prices field ({ eu: 95, ch: 99 }).' },
          { name: 'price', desc: 'Optional plain price — the default market’s, for a product with no prices=.' },
          { name: 'class', desc: 'Optional CSS classes.' },
        ],
        example: '{{#each dataset.products}}<p>{{name}} — {{sw-price prices=prices}}</p>{{sw-add-to-cart sku=sku name=name prices=prices}}{{/each}}',
      },
      {
        id: 'h-market-switcher',
        syntax: '{{sw-market-switcher [label=] [class=]}}',
        name: 'sw-market-switcher',
        keywords: 'shop market switcher currency country region',
        description:
          'SHOP MARKETS: a select of the shop’s markets. The visitor’s market starts from the page language, then their browser’s region; choosing another reloads the page into its prices, currency and cart. Renders nothing with fewer than two markets. The default cart drawer carries one too.',
        args: [
          { name: 'label', desc: 'Optional accessible label. Falls back to the cart.market translation, then “Shop in”.' },
          { name: 'class', desc: 'Optional CSS classes for the select.' },
        ],
        example: '<header>… {{sw-market-switcher class="select select-sm"}}</header>',
      },
      {
        id: 'h-cart',
        syntax: '{{sw-cart}}',
        name: 'sw-cart',
        keywords: 'shop cart drawer checkout basket ecommerce order',
        description:
          'MINI SHOP: the cart mount — a floating cart button + a drawer (line items, total, the checkout channel buttons). Drop it ONCE per site (e.g. in the footer slot) so it shows on every page; it reads the currency + channels from Settings → Website → Shop. A WhatsApp/email channel can ask for buyer details first (name, address…) — add them under that channel’s “Order fields” in Shop settings; they’re appended to the message as “Label: value” lines below the order, and an email order opens with “Hi <brand> — I’d like to order:”.',
        example: '{{sw-cart}}',
        note: 'Drop it bare and the platform builds the drawer. Wrap your OWN markup — {{#sw-cart}}…{{/sw-cart}} — and the runtime binds to that instead and builds nothing: give elements data-sw-part="toggle|drawer|items|line-template|foot|total|empty|count", fields data-sw-field="name|price|qty|subtotal|image", and controls data-sw-action="open|close|clear|inc|dec|remove|channel:<key>". drawer, items and line-template are required; anything you leave out is simply absent. Copy the global “cart-drawer” snippet to start from the default. A `checkout` channel takes a REAL payment (server-priced, recorded, with a confirmation step); the other channels send an order inquiry.',
      },
      {
        id: 'h-order-status',
        syntax: '{{sw-order-status}} or {{#sw-order-status}}…{{/sw-order-status}}',
        name: 'sw-order-status',
        keywords: 'thank you order status payment confirmation receipt checkout return',
        description:
          'The THANK-YOU panel, for the page a payment provider returns a buyer to. Your own copy renders server-side and stands alone — the script only ENRICHES it with the order summary — so a buyer on a flaky connection still lands on a complete page rather than a blank one. Parts: data-sw-part="status-paid|status-failed|status-unknown|status-pending|status-summary|status-line-template|status-total".',
        example:
          '{{#sw-order-status}}\n' +
          '  <p data-sw-part="status-paid">Thank you — your payment is confirmed.</p>\n' +
          '  <ul data-sw-part="status-summary"></ul>\n' +
          '  <template data-sw-part="status-line-template"><li><span data-sw-field="qty"></span>x <span data-sw-field="name"></span></li></template>\n' +
          '{{/sw-order-status}}',
        note: 'Arriving on the page is NEVER treated as proof of payment — the status is read from the platform, because the return from a provider is a navigation a buyer can forge. Point a checkout channel’s “return path” at this page; copy the global “thank-you” template to start.',
      },
      {
        id: 'h-booking',
        syntax: '{{sw-booking "offering-id" [class="…"]}}',
        name: 'sw-booking',
        keywords: 'booking appointment reservation calendar schedule slot room rental book',
        description:
          'BOOKING: the booking widget for one offering of the project’s booking set-up. Visitors see what is free on the business’s own clock (the time zone is named when it is not theirs), pick a time — a week of days and times, a start and a length, or check-in and check-out on a month calendar, depending on the offering — give their details and book, or send a request when the offering is confirmed by hand. An offering that does not exist renders nothing on the site and a note here.',
        example: '<h2>Book a massage</h2>\n{{sw-booking "massage"}}',
        note: 'The proof of work and the captcha follow the booking set-up. In this preview every booking is a dry run: it is checked and nothing is booked. Style it with the data-sw-part names (days, day, times, time, details, summary, done, message).',
      },
      {
        id: 'h-booking-status',
        syntax: '{{sw-booking-status}} or {{#sw-booking-status}}…{{/sw-booking-status}}',
        name: 'sw-booking-status',
        keywords: 'booking status cancel manage reservation appointment confirmation',
        description:
          'A booking’s OWN PAGE on your site: what was booked, whether it is confirmed or waiting for confirmation, and a button to cancel it until it starts. The booking emails link here with the booking’s reference, so set the booking set-up’s status page to this page’s path. Parts: data-sw-part="status-loading|status-booked|status-pending|status-cancelled|status-unknown|details|cancel|cancel-confirm|cancel-yes|cancel-no|message"; inside details, data-sw-field="offering|when".',
        example:
          '{{#sw-booking-status}}\n' +
          '  <p data-sw-part="status-loading">One moment…</p>\n' +
          '  <p data-sw-part="status-booked" hidden>See you soon.</p>\n' +
          '  <p data-sw-part="details" hidden><strong data-sw-field="offering"></strong> <span data-sw-field="when"></span></p>\n' +
          '  <button type="button" data-sw-part="cancel" hidden>Cancel</button>\n' +
          '{{/sw-booking-status}}',
        note: 'Everything you write renders as is; the script shows the part that applies and hides the rest, so give the state parts `hidden` and leave the loading one visible.',
      },
      {
        id: 'h-consent-settings',
        syntax: '{{sw-consent-settings [label="…"] [class="…"]}}',
        name: 'sw-consent-settings',
        keywords: 'cookie settings consent reopen preferences withdraw manage privacy',
        description:
          'A button that RE-OPENS the consent preferences (for a footer “Cookie settings” link so visitors can change or withdraw consent). Needs consent enabled; with it off it renders nothing. The label localizes via the reserved `consent.settings` key.',
        example: '{{sw-consent-settings class="link"}}',
        note: 'Pairs with {{sw-consent}}. Any element carrying data-sw-consent-open re-opens the banner too.',
      },
      {
        id: 'h-theme-toggle',
        syntax: '{{sw-theme-toggle [label="…"] [class="…"]}}',
        name: 'sw-theme-toggle',
        keywords: 'dark light mode theme toggle color scheme switch night sun moon',
        description:
          'A light/dark toggle button for the opt-in THEMES feature (turn it on in Settings → Website → “Themes (light / dark)”, where you also pick the default theme). It shows a sun/moon icon for the active theme, and on click flips the whole site between light and dark and remembers the visitor’s choice. With themes OFF it renders nothing, so it is safe to leave in the template. Drop it ONCE in the nav/header slot. The accessible label localizes via the reserved `theme.toggle` translation key.',
        example: '{{sw-theme-toggle class="btn btn-ghost btn-circle"}}',
        note: 'Dark mode works WITHOUT this button (the default theme — or each visitor’s OS preference on “auto” — already applies); the toggle just lets visitors override it. It only appears, and its tiny runtime only ships, when themes are enabled.',
      },
      {
        id: 'h-folder',
        syntax: '{{#sw-folder "path" [kind="image|file|all"] [recursive=false] [sort="name|name-desc"]}}…{{else}}…{{/sw-folder}}',
        name: 'sw-folder',
        keywords: 'gallery images media folder files iterate loop assets photos',
        description:
          'Loops the media files in a FOLDER (images by default) — for galleries and file lists. The "path" is a folder from the Files manager (a subfolder like "products/2024" works), or a variable (e.g. a value a client set in page data). Each iteration binds the asset as the context: {{url}}, {{alt}}, {{filename}}, {{kind}}, {{width}}, {{height}}, plus {{@index}}/{{@first}}/{{@last}}. An empty folder renders the {{else}} block.',
        args: [
          { name: 'path', desc: 'The media folder to iterate (e.g. "gallery" or "docs/2024"). May be a variable like page.data.gallery_folder.' },
          { name: 'kind', desc: 'Optional — "image" (default), "file" (non-image uploads), or "all".' },
          { name: 'recursive', desc: 'Optional — true to include subfolders (default false).' },
          { name: 'sort', desc: 'Optional — "name" (default, A→Z) or "name-desc".' },
        ],
        example:
          '<div class="grid grid-cols-3 gap-3">\n' +
          '  {{#sw-folder "gallery"}}\n' +
          '    <img src="{{sw-url url}}" alt="{{alt}}" width="{{width}}" height="{{height}}" loading="lazy">\n' +
          '  {{else}}\n' +
          '    <p>No images yet.</p>\n' +
          '  {{/sw-folder}}\n' +
          '</div>',
        note: 'Bind the image src with {{sw-url url}} (a raw {{url}} in src/href is rejected). Upload + organize files in the Files manager — the preview reflects the folder immediately, and publish bakes the images into the static output.',
      },
      {
        id: 'h-control',
        syntax: '{{sw-control target="page.title|page.image|page.description|<page.data key>" as="text|textarea|url|number|color|date|image|file|select|folder|dataset" [options="a,b,c"] label="…"}}',
        name: 'sw-control',
        keywords: 'control settings client editor title og image folder dataset select number color date content directive',
        description:
          'A CONTENT-EDITOR-ONLY control: drops a chip (shown ONLY in the Content Editor, never on the published site) that lets a client set a whitelisted PAGE value — the page title, the meta description, or the OG/share image — or a page.data value, from inside the live preview. Pair it with other helpers: set a FOLDER name (as="folder") an {{#sw-folder}} gallery reads, or a DATASET name (as="dataset") an {{#each}} loops.',
        args: [
          { name: 'target', desc: 'What to set: page.title, page.image, page.description; a page.data value (bare "gallery_folder" = top-level, or nested "page.data.article.title"); or a GLOBAL "website.data.<path>".' },
          { name: 'as', desc: 'The input: text (default), textarea, url, number, color, date, image (file picker, images), file (file picker, any uploaded file), select (a dropdown of your own options), folder (a dropdown of media folders), or dataset (a dropdown of datasets). An unknown value is an error — it will NOT silently fall back to a text box.' },
          { name: 'options', desc: 'For as="select" ONLY: a comma-separated list of choices, e.g. "Draft, Published, Archived". Required for select (a select with no options is rejected).' },
          { name: 'label', desc: 'Optional chip label (defaults to the target).' },
        ],
        example:
          '{{! a client picks the gallery folder; the gallery below reads it }}\n' +
          '{{sw-control target="gallery_folder" as="folder" label="Gallery folder"}}\n' +
          '{{#sw-folder page.data.gallery_folder}}<img src="{{sw-url url}}" alt="{{alt}}">{{/sw-folder}}\n' +
          '{{! a fixed choice list }}\n' +
          '{{sw-control target="page.data.status" as="select" options="Draft, Published, Archived" label="Status"}}',
        note: 'Renders nothing for a non-settable target. page/page.data targets write the page draft (saved with everything else); a website.data target writes the GLOBAL store (auto-saved). REMOVED entirely from the published HTML.',
      },
      {
        id: 'h-lookup',
        syntax: '{{lookup obj key}}',
        name: 'lookup',
        keywords: 'dynamic property index',
        description: 'Built-in: reads a property of an object by a (possibly dynamic) key.',
        example: '{{lookup company.colors "primary"}}',
      },
      {
        id: 'h-html',
        syntax: '{{sw-html value}}',
        name: 'sw-html',
        keywords: 'html richtext sanitize markup body content stored iframe embed',
        description:
          'Emits a stored HTML value (a dataset richtext field, nested page.data HTML) as SANITIZED HTML — broad safe HTML incl. https-sandboxed iframe embeds; <script>, on* handlers, and data-* attributes are always stripped. This is the ONE way a template renders stored markup — raw {{{…}}} is banned. Non-strings render nothing. Use in element context. (Formerly the sw-rich helper.)',
        args: [{ name: 'value', desc: 'An HTML string (e.g. an entry’s body field).' }],
        example: '{{#each dataset.posts}}\n  <article class="prose">{{sw-html body}}</article>\n{{/each}}',
      },
      {
        id: 'h-form',
        syntax: '{{sw-form "id" [class=…]}}',
        name: 'sw-form',
        keywords: 'form contact embed submit fields newsletter',
        description:
          'Embeds a configured Form by its id — the form markup is generated for you (no fields to author). Locale-aware: on a translated page it resolves the localized variant. Errors at render if the id is unknown.',
        args: [
          { name: '"id"', desc: 'The Form id (from the Forms tab).' },
          { name: 'class=', desc: 'Optional CSS classes for the <form> wrapper.' },
        ],
        example: '{{sw-form "contact"}}\n{{sw-form "newsletter" class="mx-auto max-w-md"}}',
        note: 'You can also embed by attribute: <div data-sw-form="contact"></div>.',
      },
      {
        id: 'h-imagemap',
        syntax: '{{sw-imagemap "id" [class=…]}}',
        name: 'sw-imagemap',
        keywords: 'image map hotspot floor plan interactive tooltip region seating chart svg',
        description:
          'Embeds a stored Image Map by its id: an image or SVG with clickable hotspots, rich tooltips, multiple floors/layers, zoom and a searchable object list. The map is built in the Image Map Studio; this just places it. Errors at render if the id is unknown.',
        args: [
          { name: '"id"', desc: 'The Image Map id (from the Library).' },
          { name: 'class=', desc: 'Optional CSS classes for the wrapper — size and place the map with utilities.' },
        ],
        example: '{{sw-imagemap "ground-floor"}}\n{{sw-imagemap "campus" class="mx-auto max-w-4xl rounded-xl"}}',
        note:
          'Drive the map from elsewhere on the page with no JavaScript: data-sw-imap-trigger-object-on-mouseover="Studio A" on a list item highlights that hotspot and opens its tooltip, and data-sw-imap-change-artboard="First" switches floors. You can also embed by attribute: <div data-sw-imagemap="ground-floor"></div>.',
      },
      {
        id: 'h-label',
        syntax: '{{sw-label}}',
        name: 'sw-label',
        keywords: 'nav menu item label title link icon',
        description:
          'Inside a nav / menu item loop, renders the current item’s label — its labelHtml (e.g. icon + text, already safe) when present, else the plain label (escaped). Put it in the item’s text position.',
        example: '{{#each nav.header}}\n  <a href="{{sw-url path}}">{{sw-label}}</a>\n{{/each}}',
      },
      {
        id: 'h-pick-entry',
        syntax: '{{#with (sw-pick-entry dataset.<slug> <id>)}}…{{/with}}',
        name: 'sw-pick-entry',
        keywords: 'dataset entry pick choose widget config selection with',
        description:
          'Picks ONE dataset entry’s values by id (defaulting to the FIRST entry when the id is unset/unknown), so a #with body binds that entry’s fields. Used to render a chosen config out of several (e.g. a widget picking its settings). An empty dataset → #with renders nothing.',
        args: [
          { name: 'dataset.<slug>', desc: 'The dataset to pick from.' },
          { name: '<id>', desc: 'The chosen entry id (e.g. a key set by a {{sw-control as="dataset-item"}} picker).' },
        ],
        example: '{{#with (sw-pick-entry dataset.hero @root.page.data.hero_config)}}\n  <h1>{{headline}}</h1>\n{{/with}}',
      },
      {
        id: 'h-search',
        syntax: '{{sw-search [placeholder=] [label=] [empty=] [class=] [limit=]}}',
        name: 'sw-search',
        keywords: 'search find full-text index query site lookup',
        description:
          'Drops a full-text site search box: an input, a results list and an empty state. The publish build indexes every page body and emits a static index; the box fetches it on first use and renders a ranked list of pages with the match highlighted. Quoted phrases are supported. Shared chrome (nav/footer) is never indexed, noindex pages never appear, and each locale gets its own index. Hand-write the data-sw-part markers instead when you need to own the layout.',
        args: [
          { name: 'placeholder', desc: 'Input placeholder text.' },
          { name: 'label', desc: 'Accessible label for the input.' },
          { name: 'empty', desc: 'Message shown when nothing matches.' },
          { name: 'class', desc: 'Extra classes on the wrapper.' },
          { name: 'limit', desc: 'Maximum results to show.' },
        ],
        example: '{{sw-search placeholder="Search this site" limit=8}}',
      },
      {
        id: 'h-feed',
        syntax: '{{#sw-feed "facebook|instagram|linkedin|rss" [limit=] [types=] [prerender=] [live=] [refresh=] [animation=] [class=] [list-class=]}} item {{else}} loading {{/sw-feed}}',
        name: 'sw-feed',
        keywords: 'social feed facebook instagram linkedin rss posts stream news live',
        description:
          'A SOCIAL FEED: the latest posts of the project’s feed for that channel (set up by agency staff in Website settings → Social feeds; the posts are the social_<channel> dataset). The block body is ONE post, bound with data-sw-field (text, title, date, url, image, media, link-url/-title/-description/-image, shared-author/-text/-url) and data-sw-if / data-sw-if-type — no {{…}} inside, because the browser fills the same markup when it adds newer posts without a publish. The {{else}} block shows while it asks; new posts carry data-sw-feed-new for an entrance animation. Bare {{sw-feed "facebook"}} uses a default card.',
        args: [
          { name: '"channel"', desc: 'facebook, instagram, linkedin or rss.' },
          { name: 'limit', desc: 'Posts shown (default 6).' },
          { name: 'types', desc: 'Comma list of post types shown: text, image, video, link, share.' },
          { name: 'prerender', desc: 'false: nothing at publish; every visit loads the posts live (loading state, then the entrance).' },
          { name: 'live', desc: 'false: only the posts as of the last publish.' },
          { name: 'refresh', desc: 'Ask again every so many seconds (at least 30) while the page is open.' },
          { name: 'animation', desc: 'rise (default), fade, zoom or none.' },
          { name: 'list-class', desc: 'Classes on the list that holds the posts.' },
        ],
        example: '{{#sw-feed "instagram" limit=6 types="image,video" animation="zoom"}}\n  <a data-sw-field="url"><img data-sw-field="image" alt=""></a>\n{{else}}\n  <div class="skeleton h-48"></div>\n{{/sw-feed}}',
      },
    ],
  },
  {
    id: 'blocks',
    title: 'Block helpers',
    blurb: 'Loops and conditionals. Close each with its matching {{/…}}.',
    entries: [
      {
        id: 'b-each',
        syntax: '{{#each items}} … {{else}} … {{/each}}',
        name: 'each',
        keywords: 'loop iterate list array for dataset entries rows click edit',
        description:
          'The one loop helper. Over a plain list or object, the item is this and you get @index, @key, @first, @last; {{else}} renders for an empty list. Over a DATASET (dataset.<set>) it is dataset-aware: each iteration’s context is the entry’s FIELDS — read {{title}} directly (no values. prefix) — the entry envelope is on @entry (@entry.id, @entry.dataset), and in the editor each rendered row is click-to-edit (clicking opens that entry’s editor). No separate helper — just loop the dataset.',
        args: [{ name: 'items', desc: 'A list/object, a dataset (dataset.<set>), nav.<slot>, page.children, or a website.data/page.data array.' }],
        example:
          '{{! A dataset — fields are read directly, rows are click-to-edit: }}\n' +
          '{{#each dataset.services}}\n' +
          '  <div class="card">\n' +
          '    <h3>{{title}}</h3>\n' +
          '    <p>{{summary}}</p>\n' +
          '  </div>\n' +
          '{{else}}\n' +
          '  <p>No services yet.</p>\n' +
          '{{/each}}\n' +
          '\n' +
          '{{! A plain list — the item is this: }}\n' +
          '<ul>\n' +
          '  {{#each nav.header}}\n' +
          '    <li><a href="{{sw-url path}}">{{sw-label}}</a></li>\n' +
          '  {{/each}}\n' +
          '</ul>',
        note: 'All content helpers are prefixed (sw-url, sw-date, sw-icon, sw-flag, sw-truncate), so entry fields never collide with them — read them plainly. ({{this.field}} forces a data lookup if you ever need it.)',
      },
      {
        id: 'b-if',
        syntax: '{{#if cond}} … {{else}} … {{/if}}',
        name: 'if',
        keywords: 'conditional branch when',
        description: 'Renders the block when cond is truthy; the optional {{else}} renders otherwise.',
        example:
          '{{#if page.translations}}\n' +
          '  <nav aria-label="Language">…</nav>\n' +
          '{{/if}}',
      },
      {
        id: 'b-unless',
        syntax: '{{#unless cond}} … {{/unless}}',
        name: 'unless',
        keywords: 'conditional inverse not',
        description: 'Renders the block when cond is FALSY (the inverse of {{#if}}).',
        example:
          '{{#unless soldOut}}\n' +
          '  <button class="btn">Buy</button>\n' +
          '{{/unless}}',
      },
      {
        id: 'b-with',
        syntax: '{{#with obj}} … {{/with}}',
        name: 'with',
        keywords: 'scope context this',
        description: 'Scopes the block to obj, so its members can be read directly (as this).',
        example:
          '{{#with company}}\n' +
          '  <p>{{name}} — {{email}}</p>\n' +
          '{{/with}}',
      },
      {
        id: 'b-eq',
        syntax: '{{#if (eq a b)}} … {{/if}}',
        name: 'eq / ne',
        keywords: 'equal equals compare comparison conditional if active match ne not-equal',
        description:
          'Strict (===) equality / inequality SUBEXPRESSION helpers — Handlebars has no built-in comparison, and a template that calls a helper that does not exist HARD-FAILS the render. Use {{#if (eq a b)}} / {{#if (ne a b)}} (or inline in an attribute) to render conditionally on a value, e.g. highlight one item in a loop. Compares by value, so compare like-with-like (string↔string, number↔number). For "is this the current page?" prefer {{#if (sw-active path)}} (route-aware trail matching) over eq.',
        example:
          '{{#each dataset.plans}}\n' +
          '  <div class="card {{#if (eq this.tier \'pro\')}}ring-2 ring-primary{{/if}}">{{title}}</div>\n' +
          '{{/each}}',
        note: 'For nav active-state use sw-active (it matches the active trail + handles locale homes); eq/ne are for general value comparisons.',
      },
    ],
  },
  {
    id: 'partials',
    title: 'Partials & comments',
    blurb: 'Compose reusable snippets and annotate the source.',
    entries: [
      {
        id: 'p-partial',
        syntax: '{{> snippet-name}}',
        name: 'Partial / snippet',
        keywords: 'include reuse component snippet partial',
        description: 'Includes a reusable snippet by name. Create and manage snippets in the Snippets panel.',
        example: '{{> site-cta}}',
      },
      {
        id: 'p-comment',
        syntax: '{{! comment }}   {{!-- comment --}}',
        name: 'Comment',
        keywords: 'note remark hide',
        description: 'A template comment — never rendered. The {{!-- --}} form may contain mustaches.',
        example: '{{!-- TODO: wire the pricing dataset --}}',
      },
    ],
  },
  {
    id: 'directives',
    title: 'Editable directives (data-sw-*)',
    blurb:
      'Put these on REAL elements to make them click-to-edit in the live preview (data-sw-entry is the one exception — it is added automatically). They are stripped from the published HTML; an empty value reverts to the element’s authored default.',
    entries: SW_DIRECTIVES.map(toReferenceEntry),
  },
  {
    id: 'bindings',
    title: 'Binding namespaces',
    blurb: 'The data you can read with {{ … }}. Edit the sources in Settings and the Data panel.',
    entries: BINDING_NAMESPACES.map(toReferenceEntry),
  },
  {
    id: 'variables',
    title: 'System variables',
    blurb: 'Loop counters + context navigation — mostly inside {{#each}} / {{#with}} (and @root from anywhere).',
    entries: LOOP_VARIABLES.map(toReferenceEntry),
  },
  {
    id: 'effects',
    title: 'Nav, button & box effects',
    blurb:
      'CI-themed, contrast-safe hover/active schemes. Pick them in Website settings (no code, site-wide) or add a sw-nav-* / sw-btn-* class per element. Box ornaments like sw-border-beam go on the single element they decorate. The CSS tree-shakes per scheme.',
    entries: [
      {
        id: 'fx-nav',
        syntax:
          'sw-nav-box-solid | -box-fill-left | -box-fill-up | -box-draw | -box-shadow | -line-bottom | -line-sliding-bottom | -line-top-down | -line-squiggle | -sliding-pill | -glass-pill | -dot-to-pill | -highlighter | -brackets | -brackets-curly | -blob | -chevron | -corner-ticks | -spotlight-sliding',
        name: 'Nav effects (sw-nav-*)',
        keywords:
          'nav navbar menu active current effect scheme hover underline line bottom pill box fill draw shadow brackets chevron blob highlighter spotlight squiggle dot appearance',
        description:
          'Active + hover styling for the nav links INSIDE A .menu (a brand mark, CTA or language flags sitting outside a .menu are left alone). Mark the current item with the .active class — e.g. {{#if (sw-active path)}}active{{/if}} — and/or aria-current="page". Colors come from the brand and stay legible in the built-in dark theme (they read the --sw-color-* tokens). The fill schemes (box-solid / box-fill-* / dot-to-pill) invert the label to the WCAG-derived brand foreground; the line / bracket / outline schemes keep the readable nav text and add a brand accent. Three schemes — line-sliding-bottom, sliding-pill and spotlight-sliding — load a tiny runtime automatically (a shared indicator that slides between items, or a glow that follows the cursor). Set the scheme in Website settings (applies everywhere), or add the class to a single <ul> for a one-off.',
        example:
          '{{! Website settings → Nav effect, OR per-nav: }}\n' +
          '<ul class="menu menu-horizontal sw-nav-box-solid">{{#each nav.header}}\n' +
          '  <li><a href="{{sw-url path}}"\n' +
          '         class="{{#if (sw-active path)}}active{{/if}}"\n' +
          '         {{#if (sw-active path exact=true)}}aria-current="page"{{/if}}>{{label}}</a></li>\n' +
          '{{/each}}</ul>',
        note: 'Every scheme keeps WCAG contrast for ANY brand color and flips correctly in dark mode. A per-element sw-nav-* on a specific .menu OVERRIDES the site-wide pick for THAT menu (they never collide) — so a custom menu like a scrollspy table of contents can use its own effect (e.g. sw-nav-line-bottom) while the rest of the site keeps the Website-settings scheme. Want your own scheme? Leave Nav effect "None" in Website settings and write it in Custom CSS (target .active / the nav links).',
      },
      {
        id: 'fx-btn',
        syntax: 'FACE (btn-primary / btn-outline / btn-ghost) + sw-btn-fx-<effect> · sw-btn-accent-<role> · sw-btn-shape-<shape>',
        name: 'Button effects (sw-btn-*)',
        keywords:
          'button btn effect hover ripple fill lift glow shape accent pill sharp cut skewed pulse ring motion animation appearance state face outline ghost solid reveal gradient two-tone hollow',
        description:
          'Two ORTHOGONAL axes. FACE = the daisyUI variant that owns the RESTING look — btn-primary/secondary/… (solid), btn-outline (hollow), btn-ghost (transparent), btn-soft, or a bare .btn; pick it freely. EFFECT = a sw-btn-fx-<name> hover treatment layered on top (every .btn also has a baseline: ripple on click + a small hover lift/shadow + a fill to the ACCENT). Effects come in three kinds: MOTION (lift, glow, pulse, ring, sheen, sparkle, …) motion only, layers on ANY face; REVEAL (fill-center, fill-slide, fill-up, fill-down, skew-sweep, bubble, border-draw, outline-fill, text-link) an accent animates in on hover — the button RESTS as your face, so pair with btn-outline / btn-ghost for the classic hollow→fill (composes over a solid face too); FACE-kind (two-tone, gradient-move, frost, ghost-gradient) the effect DEFINES the look, so picking it IS the face choice. Two more axes: ACCENT sw-btn-accent-<primary|secondary|accent|neutral> (the hover/fill colour) and SHAPE sw-btn-shape-<rounded|soft|sharp|pill|cut|skewed|square|circle> (square/circle = icon-only). Set site-wide defaults in Website settings → Button effects, or add a class to a single button to override one axis. Motion respects prefers-reduced-motion.',
        example:
          '{{! FACE (btn-*) and the sw-btn-fx-* EFFECT are independent — mix freely: }}\n' +
          '<button class="btn btn-primary sw-btn-fx-lift sw-btn-shape-pill">Get started</button>\n' +
          '<a class="btn btn-outline btn-primary sw-btn-fx-fill-slide" href="/contact">Contact</a>',
        note: 'FACE and EFFECT are independent — a solid btn-primary, a hollow btn-outline and a transparent btn-ghost can all wear the same effect. Reveal effects shine on a hollow face; face-kind effects (two-tone / gradient-move / frost / ghost-gradient) paint their own. Pick ONE sw-btn-fx-* per button (each manages its own transition). A per-button class overrides the site default for that axis only; ripple + magnetic/spotlight load a tiny runtime automatically.',
      },
      {
        id: 'fx-border-beam',
        syntax: 'sw-border-beam · --sw-beam-color / -track / -width / -speed / -arc / -arc-max / -pulse',
        name: 'Border beam (rotating border)',
        keywords:
          'border beam rotating spinning animated glow glowing edge outline ring light travelling lighthouse conic gradient caption slider hero card frame highlight attention marquee border',
        description:
          'A light travels around the edge of a box — the rotating / "lighthouse" border — in your brand primary (it follows the built-in dark theme too). The light does two things at once: it TRAVELS around the edge, and it BREATHES — the comet spreads along the edge and narrows back to a point on its own timeline. The default is a 5px ring that breathes from 40° to 350° over 7s while lapping every 1.8s, with no static ring, so only the moving light is lit. Put sw-border-beam on the ONE element you want to decorate: a slider caption, a featured card, a pricing tier, an image frame. Unlike the nav/button schemes there is no site-wide form and no Website setting — it is a per-element ornament. The ring is drawn OUTSIDE the content (a masked pseudo-element), so a frosted or translucent caption stays see-through and clicks still reach the link underneath. Pair it with a rounded-* class — the ring follows the element\'s own rounding. Tune it with arbitrary properties on the same element: --sw-beam-color (default: brand primary), --sw-beam-track (the always-on ring under the beam — default transparent; give it a semi-transparent tint to light the whole edge), --sw-beam-width (default 5px; 2-3px for a fine card edge, 8px+ for a hero), --sw-beam-speed (one lap, default 1.8s), --sw-beam-arc (the NARROW comet length, and where it rests, default 40deg), --sw-beam-arc-max (the WIDE length it spreads to, default 350deg — nearly the whole edge lit), --sw-beam-pulse (one breath, default 7s). Set --sw-beam-arc-max to the same value as --sw-beam-arc for a constant-length comet that does not breathe. It repaints a gradient every frame, so use it as a hero accent rather than on every card in a grid. Under prefers-reduced-motion both the lap and the breath drop: the beam parks at its narrow arc and the border stays.',
        example:
          '{{! The default IS the hero caption look — 8px beam, no track, nothing to configure: }}\n' +
          '<div class="sw-caption sw-border-beam rounded-xl">\n' +
          '  <b>RENEWABLE ENERGY</b>\n' +
          '</div>\n' +
          '\n{{! A finer card edge: a thinner beam running along a semi-transparent primary track }}\n' +
          '{{! (Tailwind turns the underscores back into spaces): }}\n' +
          '<div class="sw-border-beam rounded-2xl p-6 [--sw-beam-width:3px]\n' +
          '            [--sw-beam-track:color-mix(in_oklab,var(--sw-color-primary)_25%,transparent)]">\n' +
          '  <h3>Most popular</h3>\n' +
          '</div>',
        note: 'Needs no JavaScript. Put it on a block/flex box (not an inline <span>). Very old browsers without @property support show the same border with the beam parked — nothing breaks. Want a different look? Raise --sw-beam-arc so the comet is never short, or match it to --sw-beam-arc-max to switch the breathing off entirely.',
      },
      {
        id: 'fx-sticky-header',
        syntax: 'Website settings → Sticky header · class="sw-top-padding" · --sw-header-h · html.sw-scrolled',
        name: 'Sticky header (sw-top-padding)',
        keywords:
          'sticky fixed header nav top pinned hide shrink condense scroll offset padding sw-top-padding overlay hero bleed entrance animation slide fade appearance sw-header-h sw-scrolled',
        description:
          'Set Website settings → Sticky header to fix the top navigation to the viewport so it stays visible as the page scrolls. The modes are POSITIONAL only — Pinned (always visible) or Hide on scroll down. There is no Shrink mode: how the bar LOOKS once scrolled (condense, colour, shadow) is always your own CSS keyed on html.sw-scrolled, because a condense has to know which row of YOUR header collapses. A fixed header is out of flow, so the platform pads the page for you AUTOMATICALLY — you do not need to add anything for content to clear the bar. Use sw-top-padding only to move that offset somewhere specific: on an inner element of a full-bleed hero/slider that should bleed UNDER the header (the background bleeds, the text clears). To change the AMOUNT of clearance use :root{--sw-header-offset:…} (0 = this page clears the bar itself) — never --sw-header-h, which is the bar HEIGHT and is also read by jump-link offsets and ScrollSpy. ⚠ sw-top-padding is silently defeated by competing padding on the SAME element: it is one class in the platform stylesheet and Tailwind utilities load after it, so p-4 / pt-* / py-*, a custom class that sets padding, or an inline style="padding…" wins and the class does nothing at all. Give that element side-specific padding instead (p-4 → px-4 pb-4). The offset reads the --sw-header-h token, a HARDCODED default sized for the stock header (4.5rem mobile / 4.75rem desktop), NOT measured from yours — so a custom header must set its real height in Custom CSS, at EVERY breakpoint the bar changes at, exactly: too small and headings sit behind the bar, too large and a strip of background paints just below it as a coloured edge under the nav. State hooks for your own scroll CSS: html.sw-scrolled (set once the page is scrolled — on every site, in every mode) and html.sw-nav-hidden (hide-on-scroll only — the bar is translated off-screen). The ENTRANCE animation is author-controlled — write it in Custom CSS (see the example).',
        example:
          '{{! Website settings → Sticky header: Pinned. Add sw-top-padding ONLY where the first }}\n' +
          '{{! section does not already clear the bar (pages with pt-24 / py-24 need nothing): }}\n' +
          '<section class="sw-top-padding">…first section, cleared below the fixed header…</section>\n' +
          '\n{{! Full-bleed hero that bleeds under the header — offset the inner text only: }}\n' +
          '<section data-sw-component="shader-bg">\n' +
          '  <div class="sw-top-padding mx-auto max-w-3xl">…hero text, clears the header…</div>\n' +
          '</section>\n' +
          '\n/* Custom CSS → ENTRANCE: slide the bar in on load. Coordinate with the preloader */\n' +
          '/* (the overlay toggles .loading and stays in the DOM) so it plays AFTER it clears: */\n' +
          '@keyframes sw-hdr-in{from{translate:0 -110%;opacity:0}to{translate:0 0;opacity:1}}\n' +
          '@media (prefers-reduced-motion:no-preference){\n' +
          '  [data-sw-preloader].loading ~ #main-nav{visibility:hidden}\n' +
          '  [data-sw-preloader]:not(.loading) ~ #main-nav{animation:sw-hdr-in .6s cubic-bezier(.16,1,.3,1) both}\n' +
          '}\n' +
          '/* No preloader? just: #main-nav{animation:sw-hdr-in .6s cubic-bezier(.16,1,.3,1) both} */\n' +
          '\n/* Custom CSS → SCROLL-SHRINK: the platform toggles html.sw-scrolled, you style it. */\n' +
          '/* Keep --sw-header-h at the FULL height so content never reflows as the bar condenses. */\n' +
          '@media (prefers-reduced-motion:no-preference){\n' +
          '  #main-nav,#main-nav .navbar{transition:min-height .3s ease,padding .3s ease,box-shadow .3s ease}\n' +
          '}\n' +
          'html.sw-scrolled #main-nav{box-shadow:0 2px 10px rgba(15,23,42,.08)}\n' +
          'html.sw-scrolled #main-nav .navbar{min-height:3.25rem;padding-top:.125rem;padding-bottom:.125rem}\n' +
          '\n/* Custom two-row header? Collapse the logo row, keep the menu row (desktop only — */\n' +
          '/* on mobile the menu row is usually hidden, so collapsing would leave an empty bar): */\n' +
          '@media (min-width:1024px){\n' +
          '  .my-logo-row{overflow:hidden;max-height:140px;transition:max-height .4s ease,opacity .4s ease}\n' +
          '  html.sw-scrolled .my-logo-row{max-height:0;opacity:0;margin:0}\n' +
          '}',
        note: 'The tiny scroll runtime loads on EVERY site, so html.sw-scrolled is always available — even with the header set to Off. A fixed header sits at z-index 30 — above page content, below the floats (back-to-top/consent 9996, banner/cart 9997). While the stock mobile drawer (#sw-nav-drawer) is open the whole header rises to 99980 so the menu covers every float; a custom drawer must do the same: #main-nav:has(.my-drawer.is-open){z-index:99980}, plus :where(#main-nav:has(.my-drawer.is-open)){position:relative} so a static header can take it. Anchor (#section) jumps land below the fixed header automatically, and stay correct however far your CSS collapses the bar: the runtime measures the SCROLLED height and pins scroll-padding-top to it. For the entrance, use animation (not transition) so it does not clobber any header transition your own shrink CSS sets — and note a transform on #main-nav makes it the containing block for position:fixed children, so a full-height nav drawer/overlay must set its own h-dvh (the default mobile drawer already does).',
      },
      {
        id: 'fx-scrollspy',
        syntax: 'Website settings → ScrollSpy · data-sw-scrollspy · <a href="#id"> → <section id="id">',
        name: 'ScrollSpy (highlight section in view)',
        keywords:
          'scrollspy scroll spy active current section in view one-page landing anchor nav navigation highlight aria-current table of contents toc data-sw-scrollspy',
        description:
          'Highlights the nav link whose in-page section is currently scrolled into view — for one-page / landing layouts. It toggles the SAME active state the nav uses (.active + aria-current="true"), so pair it with a Nav effect (or any .active styling) to see the highlight. Turn it on site-wide in Website settings → ScrollSpy (it governs the main + mobile nav), OR add the data-sw-scrollspy attribute to any custom on-page nav (e.g. a sidebar table of contents). Links target sections by id: a link to #about activates when <section id="about"> is in view. Path-prefixed anchors work (/#about, /en/#about) — they spy only on the page that has #about, so a global header can link home sections from anywhere. A nav with in-page sections takes over its own active state (it clears .active from every link, then lights the in-view one); a nav without any is left alone (normal route highlighting). Above the first section a hashless "Home" link lights; at the page bottom the last section lights. The trigger line auto-offsets by the sticky header (--sw-header-h).',
        example:
          '{{! Custom on-page nav (table of contents) — add data-sw-scrollspy to the list: }}\n' +
          '<ul class="menu sw-nav-line-bottom" data-sw-scrollspy>\n' +
          '  <li><a href="#intro">Intro</a></li>\n' +
          '  <li><a href="#features">Features</a></li>\n' +
          '  <li><a href="#pricing">Pricing</a></li>\n' +
          '</ul>\n' +
          '<section id="intro">…</section>\n' +
          '<section id="features">…</section>\n' +
          '<section id="pricing">…</section>\n' +
          '\n{{! Or turn ScrollSpy on in Website settings to spy the main + mobile nav site-wide. }}\n' +
          '{{! A global header can use path-prefixed anchors so they work from any page: }}\n' +
          '<a href="/#features">Features</a>',
        note: 'ScrollSpy only toggles the class — give .active a visible style via a Nav effect or Custom CSS. It is highlight-only; the smooth-scroll on click is handled separately. Without JavaScript the links still work, just with no auto-highlight; under reduced motion scrollspy still highlights (it toggles classes, not animation — the indicator’s own transition is gated by the nav effect’s reduced-motion CSS).',
      },
    ],
  },
];
