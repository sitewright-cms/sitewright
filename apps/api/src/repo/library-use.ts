import { GLOBAL_TEMPLATE_PREFIX, WIDGET_PARTIALS, reachablePartials, resolveCodeRef } from '@sitewright/core';
import type { Page, Snippet, Template } from '@sitewright/schema';
import { CHROME_SLOTS, type WebsiteDatasetRefs } from './dataset-rename.js';

export interface LibraryUseInput {
  pages: readonly Page[];
  templates: readonly Template[];
  snippets: readonly Snippet[];
  website?: WebsiteDatasetRefs;
  defaultLocale: string;
  library: { templates: readonly Template[]; snippets: readonly Snippet[] };
}

/**
 * The instance-library rows a project renders, by stored id: the `global:` templates its pages use, and the
 * library snippets reached from its pages and chrome slots — directly, or through another snippet.
 *
 * Resolved the way the render resolves them: a project snippet or a widget of the same name wins, so the
 * library's one is not in use, and a snippet nothing includes is not either. A draft page counts, as an edit
 * to one does.
 */
export function libraryRowsInUse(input: LibraryUseInput): { templates: Set<string>; snippets: Set<string> } {
  const partials: Record<string, string> = {};
  for (const s of [...input.library.snippets, ...input.snippets]) partials[s.name] = s.source;
  Object.assign(partials, WIDGET_PARTIALS);
  const sourceByRef = new Map<string, string>([
    ...input.templates.map((t) => [t.id, t.source] as const),
    ...input.library.templates.map((t) => [GLOBAL_TEMPLATE_PREFIX + t.id, t.source] as const),
  ]);

  const templates = new Set<string>();
  const sources: (string | undefined)[] = [];
  for (const page of input.pages) {
    const ref = resolveCodeRef(page, input.pages, input.defaultLocale);
    if (!ref.template) {
      sources.push(ref.source);
      continue;
    }
    if (ref.template.startsWith(GLOBAL_TEMPLATE_PREFIX)) templates.add(ref.template.slice(GLOBAL_TEMPLATE_PREFIX.length));
    sources.push(sourceByRef.get(ref.template));
  }
  for (const slot of CHROME_SLOTS) {
    // eslint-disable-next-line security/detect-object-injection -- slot is one of the fixed CHROME_SLOTS names
    const source = input.website?.[slot];
    if (typeof source === 'string') sources.push(source);
  }

  const reached = reachablePartials(sources, partials);
  const shadowed = new Set([...input.snippets.map((s) => s.name), ...Object.keys(WIDGET_PARTIALS)]);
  const snippets = new Set(input.library.snippets.filter((s) => Object.hasOwn(reached, s.name) && !shadowed.has(s.name)).map((s) => s.id));
  return { templates, snippets };
}
