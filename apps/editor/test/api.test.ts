import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { api, ApiError, downloadProjectExport, downloadStatsCsv, eventsUrl, previewDocUrl, snippetPreviewUrl, setPasswordChangeRequiredHandler, setUnauthorizedHandler } from '../src/api';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(undefined);
  setPasswordChangeRequiredHandler(undefined);
});

/**
 * A stand-in Response.
 *
 * ★ It carries `headers`. A real Response always does, and the client reads `retry-after` off an error
 * to decide how long to wait before re-sending — a double without headers throws a TypeError there and
 * the failure reads as "the error path is broken" rather than "the double is incomplete".
 */
function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'x',
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}

describe('api client', () => {
  it('POSTs register with a JSON body and credentials (no org)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { userId: 'u' }));
    const res = await api.register('a@b.co', 'Pw-secret-1');
    expect(res).toEqual({ userId: 'u' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/auth/register');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body)).toEqual({ email: 'a@b.co', password: 'Pw-secret-1' });
  });

  // ── custom domains ────────────────────────────────────────────────────────────────────────────────
  // Each wrapper is asserted on its METHOD + URL: these are the six calls the domains panel makes, and a
  // wrong verb or a missing path segment would fail only at runtime against a real server.

  it('GETs a project\u2019s custom domains', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    expect(await api.listProjectDomains('p1')).toEqual({ items: [] });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/domains');
    expect(init.method).toBe('GET');
  });

  it('POSTs a domain claim with the host in the body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { domain: { host: 'www.client.com' } }));
    await api.claimProjectDomain('p1', 'www.client.com');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/domains');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ host: 'www.client.com' });
  });

  it('POSTs a verify check and returns the pending answer as data, not an error', async () => {
    // `verified: false` is a 200 with a reason — the panel shows it as status. If the client treated it
    // as a failure the operator would be told their correct DNS record was wrong.
    fetchMock.mockResolvedValue(jsonResponse(200, { verified: false, state: 'pending', detail: 'not yet', domain: {} }));
    const res = await api.verifyProjectDomain('p1', 'd1');
    expect(res).toMatchObject({ verified: false, state: 'pending' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/domains/d1/verify');
  });

  it('POSTs a staff force-verify to its own path (not the DNS-checked one)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { verified: true, domain: {} }));
    await api.forceVerifyProjectDomain('p1', 'd1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/domains/d1/force-verify');
  });

  it('PUTs the primary-domain change and DELETEs a release', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.setPrimaryProjectDomain('p1', 'd1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/domains/d1/primary');
    expect(fetchMock.mock.calls[0]![1].method).toBe('PUT');

    fetchMock.mockResolvedValue(jsonResponse(204, null));
    await api.releaseProjectDomain('p1', 'd1');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p1/domains/d1');
    expect(fetchMock.mock.calls[1]![1].method).toBe('DELETE');
  });

  it('percent-encodes ids in a domain path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.setPrimaryProjectDomain('p/1', 'd 1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p%2F1/domains/d%201/primary');
  });

  it('throws ApiError with the server error message on failure', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'forbidden' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 403, message: 'forbidden' });
    await expect(api.projects()).rejects.toBeInstanceOf(ApiError);
  });

  it('returns undefined for 204 responses', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.logout()).toBeUndefined();
  });

  it('★ carries the server’s retry-after, so a refused bulk upload can be resumed', async () => {
    // Without this the batch uploader has nothing to wait on and a 429 becomes a lost file.
    fetchMock.mockResolvedValue(jsonResponse(429, { error: 'rate limit exceeded — slow down' }, { 'retry-after': '17' }));
    await expect(api.listMedia('p')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 17 });
  });

  it('★ reads WHICH resource refused a capacity 503 — a busy renderer is not a memory shortage', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(503, { code: 'capacity', transient: true, reason: 'busy', error: 'the headless-render queue is busy' }, { 'retry-after': '15' }),
    );
    await expect(api.listMedia('p')).rejects.toMatchObject({ status: 503, isCapacity: true, reason: 'busy', retryAfterSeconds: 15, transient: true });

    fetchMock.mockResolvedValue(jsonResponse(503, { code: 'capacity', transient: true, error: 'too many large imports in progress' }));
    await expect(api.listMedia('p')).rejects.toMatchObject({ isCapacity: true, reason: undefined }); // not said → not guessed
  });

  it('leaves retryAfterSeconds undefined when the server sent none', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'internal error' }));
    await expect(api.listMedia('p')).rejects.toMatchObject({ status: 500, retryAfterSeconds: undefined });
  });

  it('falls back to statusText when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue({
      headers: new Headers(),
      ok: false,
      status: 500,
      statusText: 'Server Error',
      json: async () => {
        throw new Error('not json');
      },
    } as unknown as Response);
    await expect(api.me()).rejects.toMatchObject({ status: 500, message: 'Server Error' });
  });

  it('lists accessible projects at the flat route', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { projects: [] }));
    await api.projects();
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects');
  });

  it('builds content paths correctly', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listPages('proj1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/proj1/content/page');
  });

  it('locale management wrappers hit the dedicated endpoints', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { locale: 'de', created: 1, removed: 0, pages: [], kept: [] }));

    await api.addLocale('p1', 'de');
    let [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/locales');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ locale: 'de' });

    await api.removeLocale('p1', 'pt-BR');
    [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/projects/p1/locales/pt-BR');
    expect(init.method).toBe('DELETE');

    await api.translatePage('p1', 'about');
    [url, init] = fetchMock.mock.calls[2]!;
    expect(url).toBe('/projects/p1/pages/about/translate');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({});

    await api.translatePage('p1', 'about', ['de', 'fr']);
    expect(JSON.parse(fetchMock.mock.calls[3]![1].body)).toEqual({ locales: ['de', 'fr'] });

    await api.deletePageGroup('p1', 'about');
    [url, init] = fetchMock.mock.calls[4]!;
    expect(url).toBe('/projects/p1/pages/about/delete-group');
    expect(init.method).toBe('POST');
  });

  it('snippet + template wrappers hit the generic content routes (list/put/delete)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listSnippets('p1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/snippet');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'hero', name: 'hero', source: 'x' } }));
    await api.putSnippet('p1', { id: 'hero', name: 'hero', source: 'x' });
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p1/content/snippet/hero');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body as string)).toEqual({ id: 'hero', name: 'hero', source: 'x' });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteSnippet('p1', 'hero');
    const [delUrl, delInit] = fetchMock.mock.calls[2]!;
    expect(delUrl).toBe('/projects/p1/content/snippet/hero');
    expect(delInit.method).toBe('DELETE');

    await api.deleteTemplate('p1', 'base');
    const [tplUrl, tplInit] = fetchMock.mock.calls[3]!;
    expect(tplUrl).toBe('/projects/p1/content/template/base');
    expect(tplInit.method).toBe('DELETE');
  });

  it('global library wrappers hit /global/:kind (read) and /admin/global/:kind/:id (admin write)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listGlobalSnippets();
    expect(fetchMock.mock.calls[0]![0]).toBe('/global/snippet');
    await api.listGlobalTemplates();
    expect(fetchMock.mock.calls[1]![0]).toBe('/global/template');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'navbar', name: 'navbar', source: '<nav/>' } }));
    await api.putGlobalSnippet({ id: 'navbar', name: 'navbar', source: '<nav/>' });
    const [snipUrl, snipInit] = fetchMock.mock.calls[2]!;
    expect(snipUrl).toBe('/admin/global/snippet/navbar');
    expect(snipInit.method).toBe('PUT');
    expect(JSON.parse(snipInit.body as string)).toEqual({ id: 'navbar', name: 'navbar', source: '<nav/>' });

    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'landing', name: 'Landing', source: '<main/>' } }));
    await api.putGlobalTemplate({ id: 'landing', name: 'Landing', source: '<main/>' });
    const [tplUrl, tplInit] = fetchMock.mock.calls[3]!;
    expect(tplUrl).toBe('/admin/global/template/landing');
    expect(tplInit.method).toBe('PUT');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteGlobalSnippet('navbar');
    expect(fetchMock.mock.calls[4]![0]).toBe('/admin/global/snippet/navbar');
    expect(fetchMock.mock.calls[4]![1].method).toBe('DELETE');
    await api.deleteGlobalTemplate('landing');
    expect(fetchMock.mock.calls[5]![0]).toBe('/admin/global/template/landing');
    expect(fetchMock.mock.calls[5]![1].method).toBe('DELETE');
  });

  it('builds the stock search URL with an encoded query + page', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { provider: 'openverse', page: 2, results: [] }));
    await api.searchStock('p', 'openverse', 'cats & dogs', 2);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/stock/search?provider=openverse&q=cats+%26+dogs&page=2');
  });

  it('POSTs a stock import with provider/id/alt and returns the item', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { item: { id: 'asset1' } }));
    const res = await api.importStock('p', 'openverse', 'ov1', 'a cat');
    expect(res).toEqual({ item: { id: 'asset1' } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/stock/import');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ provider: 'openverse', id: 'ov1', alt: 'a cat' });
  });

  it('importMediaUrl POSTs the url + folder and returns the new asset', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { item: { id: 'm1', kind: 'image' } }));
    const res = await api.importMediaUrl('p', 'https://cdn.test/a.png', 'Logos');
    expect(res.item.id).toBe('m1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/media/import-url');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ url: 'https://cdn.test/a.png', folder: 'Logos' });
  });

  it('selectFont POSTs the family + weights → a kind:font library asset', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'inter', kind: 'font' } }));
    const res = await api.selectFont('p', 'Inter', [400, 700]);
    expect(res.item.id).toBe('inter');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/fonts/select');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ family: 'Inter', weights: [400, 700], folder: '' });
  });

  it('uploadFont POSTs a multipart file to /media with font metadata as query params', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'up-1', kind: 'font' } }));
    const file = new File([new Uint8Array([0x77, 0x4f, 0x46, 0x32])], 'boombox.woff2', { type: 'font/woff2' });
    const res = await api.uploadFont('p', file, { family: 'Boombox', weight: 700, style: 'italic', fallback: 'serif' });
    expect(res.item.id).toBe('up-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/media?family=Boombox&weight=700&style=italic&fallback=serif');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('uploadFont throws on a non-ok response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { error: 'unrecognized font file' }));
    const file = new File([new Uint8Array([1, 2, 3])], 'x.ttf', { type: 'font/ttf' });
    await expect(api.uploadFont('p', file, { family: 'X', weight: 400, style: 'normal', fallback: 'serif' })).rejects.toBeTruthy();
  });

  it('gets a single page and builds the SSE events URL', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'home' } }));
    const res = await api.getPage('p', 'home');
    expect(res.item.id).toBe('home');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/page/home');
    expect(eventsUrl('p')).toBe('/projects/p/events');
  });

  // The slot editor previews chrome that is being TYPED, which rides as an override ALONGSIDE the
  // page. Both shapes matter: an override must reach the server, and a normal page preview must not
  // grow a stray `slots` key that the route would then have to reason about.
  it('POSTs a preview with, and without, a chrome-slot override', async () => {
    const page = { id: 'home', path: '', title: 'Home', source: '<h1>x</h1>' };
    fetchMock.mockResolvedValue(jsonResponse(200, { html: '<x>', token: 't', slug: 'acme' }));
    await api.preview('p1', page);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual(page);

    fetchMock.mockResolvedValue(jsonResponse(200, { html: '<x>', token: 't2', slug: 'acme' }));
    await api.preview('p1', page, { mainNav: '<div class="draft">n</div>' });
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/projects/p1/preview');
    expect(JSON.parse(init.body)).toEqual({ ...page, slots: { mainNav: '<div class="draft">n</div>' } });
  });

  it('builds the sandboxed preview-document and snippet-preview URLs', () => {
    expect(previewDocUrl('acme', 'tok123')).toBe('/preview/acme/tok123');
    expect(snippetPreviewUrl('p', 'hero', 'project')).toBe('/projects/p/snippets/hero/preview?scope=project');
    expect(snippetPreviewUrl('p', 'hero/x', 'global')).toBe('/projects/p/snippets/hero%2Fx/preview?scope=global');
  });

  it('creates a project (POST with body, no org)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { project: { id: 'p', name: 'P', slug: 's', role: 'owner' } }));
    await api.createProject('P', 's');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ name: 'P', slug: 's' });
  });

  it('deletes a project', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.deleteProject('p')).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p');
    expect(init.method).toBe('DELETE');
  });

  it('PUTs a page to its content path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: {} }));
    const page = { id: 'home', path: '/', title: 'Home', root: { id: 'r', type: 'Section' } };
    await api.putPage('p', page);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/content/page/home');
    expect(init.method).toBe('PUT');
  });

  it('DELETEs a page (204 → undefined)', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.deletePage('p', 'home')).toBeUndefined();
    expect(fetchMock.mock.calls[0]![1].method).toBe('DELETE');
  });

  it('GETs the current user (flat shape, incl. email)', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { userId: 'u', email: 'u@acme.test', platformRole: null, isInstanceAdmin: false, projects: [] }),
    );
    expect(await api.me()).toEqual({ userId: 'u', email: 'u@acme.test', platformRole: null, isInstanceAdmin: false, projects: [] });
    expect(fetchMock.mock.calls[0]![0]).toBe('/me');
  });

  it('reads the unauth login config (providers) and builds the OIDC start URL', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { oidcProviders: [{ id: 'google', label: 'Google' }] }));
    const cfg = await api.loginConfig();
    expect(cfg.oidcProviders).toEqual([{ id: 'google', label: 'Google' }]);
    expect(fetchMock.mock.calls[0]![0]).toBe('/auth/config');
    // The start URL is a navigable path (encoded id).
    expect(api.oidcStartUrl('acme sso')).toBe('/auth/oidc/acme%20sso/start');
  });

  it('surfaces a Zod validation body as a field-specific message and keeps the raw details', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        error: 'invalid request',
        details: { formErrors: [], fieldErrors: { password: ['One uppercase letter', 'One number'] } },
      }),
    );
    try {
      await api.register('a@b.co', 'weak');
      throw new Error('expected the register call to reject');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      // The generic "invalid request" is replaced by the joined, de-duped field messages.
      expect(apiErr.message).toBe('One uppercase letter, One number');
      expect(apiErr.details?.fieldErrors?.password).toEqual(['One uppercase letter', 'One number']);
    }
  });

  it('keeps a specific server error message even when details are present', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'registration is by invitation only' }));
    await expect(api.register('a@b.co', 'Str0ng-Pw!')).rejects.toMatchObject({
      status: 403,
      message: 'registration is by invitation only',
    });
  });

  it('sets an initial password (no current) for an OIDC-only account', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.changePassword(undefined, 'brand-new-pw-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/account/password');
    expect(JSON.parse(init.body)).toEqual({ newPassword: 'brand-new-pw-1' }); // currentPassword omitted
  });

  it('changes account email + password via the session-only /account routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { email: 'new@acme.test' }));
    const res = await api.updateEmail('new@acme.test', 'Pw-secret-1');
    expect(res).toEqual({ email: 'new@acme.test' });
    let [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/account/email');
    expect(init.method).toBe('PUT');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body)).toEqual({ email: 'new@acme.test', currentPassword: 'Pw-secret-1' });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.changePassword('Pw-secret-1', 'new-pw-9876')).toBeUndefined();
    [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/account/password');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ currentPassword: 'Pw-secret-1', newPassword: 'new-pw-9876' });
  });

  it('sends the member’s answer about their member tokens with a password change — both answers, and only when given', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.changePassword('Pw-secret-1', 'new-pw-9876', false);
    await api.changePassword('Pw-secret-1', 'new-pw-9876', true);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ currentPassword: 'Pw-secret-1', newPassword: 'new-pw-9876', revokeMemberTokens: false });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ currentPassword: 'Pw-secret-1', newPassword: 'new-pw-9876', revokeMemberTokens: true });
  });

  it('begins a passkey confirmation on the session-only account route (not the sign-in one)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { options: { challenge: 'c' }, handle: 'h1' }));
    const res = await api.passkeyConfirmOptions();
    expect(res.handle).toBe('h1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/account/passkeys/confirm/options');
    expect(init.method).toBe('POST');
  });

  it('drives the TOTP two-factor endpoints (login step 2 + setup/confirm/disable/regenerate)', async () => {
    // Login step 2.
    fetchMock.mockResolvedValue(jsonResponse(200, { userId: 'u' }));
    await api.loginTotp('tkt-1', '123456');
    let [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/auth/login/totp');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ ticket: 'tkt-1', code: '123456' });

    // Begin enrolment.
    fetchMock.mockResolvedValue(jsonResponse(200, { secret: 'S', otpauthUri: 'otpauth://totp/x' }));
    expect((await api.mfaSetupTotp()).secret).toBe('S');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/account/mfa/totp/setup');

    // Confirm → recovery codes.
    fetchMock.mockResolvedValue(jsonResponse(200, { recoveryCodes: ['A-B'] }));
    expect((await api.mfaConfirmTotp('123456')).recoveryCodes).toEqual(['A-B']);
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/account/mfa/totp/confirm');
    expect(JSON.parse(init.body)).toEqual({ code: '123456' });

    // Disable (DELETE with a password body).
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.mfaDisableTotp('Pw-secret-1')).toBeUndefined();
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/account/mfa/totp');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body)).toEqual({ currentPassword: 'Pw-secret-1' });

    // Regenerate recovery codes.
    fetchMock.mockResolvedValue(jsonResponse(200, { recoveryCodes: ['C-D'] }));
    expect((await api.mfaRegenerateRecoveryCodes('Pw-secret-1')).recoveryCodes).toEqual(['C-D']);
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/account/mfa/recovery-codes');
  });

  it('drives the passkey (WebAuthn) endpoints', async () => {
    // Register options + verify.
    fetchMock.mockResolvedValue(jsonResponse(200, { options: { challenge: 'c' }, handle: 'h1' }));
    expect((await api.passkeyRegisterOptions()).handle).toBe('h1');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/account/passkeys/register/options');
    // Nothing to confirm with → no body. Otherwise the confirmation rides along: a password, or a passkey.
    expect(fetchMock.mock.calls.at(-1)![1].body).toBeUndefined();
    await api.passkeyRegisterOptions({ currentPassword: 'Pw-secret-1' });
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ currentPassword: 'Pw-secret-1' });
    await api.passkeyRegisterOptions({ passkey: { handle: 'h0', response: { id: 'cred-0' } as never } });
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ passkey: { handle: 'h0', response: { id: 'cred-0' } } });

    fetchMock.mockResolvedValue(jsonResponse(201, { id: 'cred-1', name: 'Laptop' }));
    await api.passkeyRegisterVerify('h1', { id: 'cred-1' } as never, 'Laptop');
    let [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/account/passkeys/register/verify');
    expect(JSON.parse(init.body)).toEqual({ handle: 'h1', response: { id: 'cred-1' }, name: 'Laptop' });

    // List / rename / delete.
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listPasskeys();
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/account/passkeys');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.renamePasskey('cred 1', 'New');
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/account/passkeys/cred%201'); // id URL-encoded
    expect(init.method).toBe('PATCH');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deletePasskey('cred-1');
    expect(fetchMock.mock.calls.at(-1)![1].method).toBe('DELETE');

    // Passwordless login options + verify.
    fetchMock.mockResolvedValue(jsonResponse(200, { options: { challenge: 'c' }, handle: 'h2' }));
    expect((await api.passkeyLoginOptions()).handle).toBe('h2');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/auth/passkey/options');

    fetchMock.mockResolvedValue(jsonResponse(200, { userId: 'u' }));
    const res = await api.passkeyLoginVerify('h2', { id: 'cred-1' } as never);
    expect(res).toEqual({ userId: 'u' });
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/auth/passkey/verify');
  });

  it('lists and removes platform-staff via the admin routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { members: [] }));
    await api.listMembers();
    expect(fetchMock.mock.calls[0]![0]).toBe('/admin/users');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.removeMember('u-1')).toBeUndefined();
    const [delUrl, delInit] = fetchMock.mock.calls[1]!;
    expect(delUrl).toBe('/admin/users/u-1');
    expect(delInit.method).toBe('DELETE');
  });

  it('creates developer + client invites, lists/revokes, peeks, and accepts (flat)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { invite: { id: 'i' }, token: 'swi_x' }));
    const dev = await api.inviteDeveloper('dev@a.co');
    expect(dev.token).toBe('swi_x');
    expect(fetchMock.mock.calls[0]![0]).toBe('/admin/invites');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ email: 'dev@a.co' });

    await api.inviteClient('p', 'client@a.co');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/invites');

    fetchMock.mockResolvedValue(jsonResponse(200, { invites: [] }));
    await api.listProjectInvites('p');
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/invites');
    await api.listInvites();
    expect(fetchMock.mock.calls[3]![0]).toBe('/admin/invites');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.revokeInvite('i-1');
    expect(fetchMock.mock.calls[4]![0]).toBe('/invites/i-1');
    expect(fetchMock.mock.calls[4]![1].method).toBe('DELETE');

    fetchMock.mockResolvedValue(jsonResponse(200, { invite: { email: 'c@a.co', role: 'member', projectName: 'Site', expired: false, accepted: false } }));
    await api.peekInvite('swi_x');
    expect(fetchMock.mock.calls[5]![0]).toBe('/invites/peek?token=swi_x');

    fetchMock.mockResolvedValue(jsonResponse(200, { projectId: 'p', role: 'member' }));
    const accepted = await api.acceptInvite('swi_x');
    expect(accepted.projectId).toBe('p');
    expect(fetchMock.mock.calls[6]![0]).toBe('/invites/accept');
    expect(JSON.parse(fetchMock.mock.calls[6]![1].body)).toEqual({ token: 'swi_x' });
  });

  it('lists and removes project clients (project-scoped members)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { members: [] }));
    await api.listProjectMembers('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/members');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.removeProjectMember('p', 'u-1');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/members/u-1');
    expect(fetchMock.mock.calls[1]![1].method).toBe('DELETE');
  });

  it('approves a pending STAFF invite and issues a staff password', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { email: 's@x.test', userId: 'u-3', created: true, password: 'Ht4@nBv6-Cx1zRq9' }));
    const approved = await api.approveStaffInvite('i 2');
    expect(approved.created).toBe(true);
    expect(fetchMock.mock.calls[0]![0]).toBe('/admin/invites/i%202/approve');

    fetchMock.mockResolvedValue(jsonResponse(200, { email: 's@x.test', password: 'Pl2^kZw8-Nf5uGe7' }));
    const reset = await api.resetStaffPassword('u/3');
    expect(reset.password).toBe('Pl2^kZw8-Nf5uGe7');
    expect(fetchMock.mock.calls[1]![0]).toBe('/admin/users/u%2F3/password');
    // Said nothing about member tokens → no body at all, and the server takes the cautious reading.
    expect(fetchMock.mock.calls[1]![1].body).toBeUndefined();

    await api.resetStaffPassword('u3', false);
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body)).toEqual({ revokeMemberTokens: false });
  });

  it('approves a pending invite and issues a member password', async () => {
    // Both mint credentials, so the ids must be encoded into the path rather than concatenated raw.
    fetchMock.mockResolvedValue(jsonResponse(200, { email: 'c@x.test', userId: 'u-2', created: true, password: 'Sw3!tPq7-Ln2xVd8' }));
    const approved = await api.approveProjectInvite('p', 'i 1');
    expect(approved.password).toBe('Sw3!tPq7-Ln2xVd8');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/invites/i%201/approve');
    expect(fetchMock.mock.calls[0]![1].method).toBe('POST');

    fetchMock.mockResolvedValue(jsonResponse(200, { email: 'c@x.test', password: 'Zq9#rMk4-Bt6yWs3' }));
    const reset = await api.resetProjectMemberPassword('p', 'u/1');
    expect(reset.password).toBe('Zq9#rMk4-Bt6yWs3');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/members/u%2F1/password');
    expect(fetchMock.mock.calls[1]![1].method).toBe('POST');
  });

  it('GETs the version/update status', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { current: '1.0.0', latest: '1.1.0', updateAvailable: true, releaseUrl: 'u' }),
    );
    const res = await api.version();
    expect(res.updateAvailable).toBe(true);
    expect(fetchMock.mock.calls[0]![0]).toBe('/version');
  });

  it('POSTs a page to the preview endpoint and returns the html', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { html: '<!doctype html>…' }));
    const page = { id: 'home', path: '/', title: 'Home', root: { id: 'r', type: 'Section' } };
    const res = await api.preview('p', page);
    expect(res.html).toContain('<!doctype html>');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/preview');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({ id: 'home' });
  });

  it('drives the media operation endpoints (patch/copy asset, folder CRUD, stock folder)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: {}, items: [], ok: true }));

    await api.patchMedia('p', 'a1', { folder: 'Docs', filename: 'x.pdf' });
    let [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/a1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ folder: 'Docs', filename: 'x.pdf' });

    await api.copyMedia('p', 'a1', 'Copies');
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/a1/copy');
    expect(JSON.parse(init.body)).toEqual({ folder: 'Copies' });

    // Image EDIT — rotate/crop, in place by default. The id is path-encoded and the body carries only
    // the operations asked for, so an in-place edit never accidentally requests a format change.
    await api.transformMedia('p', 'a 1', { rotate: 90 });
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/a%201/transform');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ rotate: 90 });

    // …and SAVE AS, which may also re-encode, because a new asset has no URL to keep stable.
    await api.transformMedia('p', 'a1', {
      crop: { left: 1, top: 2, width: 3, height: 4 },
      format: 'webp',
      saveAs: { filename: 'cut.webp', folder: 'Crops' },
    });
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/a1/transform');
    expect(JSON.parse(init.body)).toEqual({
      crop: { left: 1, top: 2, width: 3, height: 4 },
      format: 'webp',
      saveAs: { filename: 'cut.webp', folder: 'Crops' },
    });

    await api.listMediaFolders('p');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/projects/p/media/folders');

    await api.createMediaFolder('p', 'Brand');
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/folders');
    expect(JSON.parse(init.body)).toEqual({ path: 'Brand' });

    await api.renameMediaFolder('p', 'Old', 'New');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/projects/p/media/folders/rename');
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ from: 'Old', to: 'New' });

    await api.copyMediaFolder('p', 'Src', 'Dst');
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/projects/p/media/folders/copy');

    fetchMock.mockResolvedValue(jsonResponse(204, {}));
    await api.deleteMediaFolder('p', 'Trash');
    [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe('/projects/p/media/folders');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body)).toEqual({ path: 'Trash' });

    fetchMock.mockResolvedValue(jsonResponse(201, { item: {} }));
    await api.importStock('p', 'openverse', 'ov1', 'a cat', 'Stock');
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ provider: 'openverse', id: 'ov1', alt: 'a cat', folder: 'Stock' });
  });

  it('lists templates and gets one (id URL-encoded) at the content path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listTemplates('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/template');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'promo', name: 'Promo', source: '<p/>' } }));
    const res = await api.getTemplate('p', 'promo');
    expect(res.item.id).toBe('promo');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/content/template/promo');
  });

  it('lists and PUTs datasets at the content path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listDatasets('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/dataset');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: {} }));
    await api.putDataset('p', { id: 'posts', name: 'Posts', slug: 'posts', fields: [] });
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/projects/p/content/dataset/posts');
    expect(init.method).toBe('PUT');
  });

  it('lists, PUTs and DELETEs entries', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listEntries('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/entry');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: {} }));
    await api.putEntry('p', { id: 'e1', dataset: 'posts', status: 'draft', values: {} });
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/content/entry/e1');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteEntry('p', 'e1', 'posts');
    // An entry id is only unique per-dataset, so delete carries the owning dataset as `?dataset=`.
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/content/entry/e1?dataset=posts');
    expect(fetchMock.mock.calls[2]![1].method).toBe('DELETE');
  });

  it('DELETEs a dataset', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteDataset('p', 'posts');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/content/dataset/posts');
    expect(init.method).toBe('DELETE');
  });

  it('lists media and uploads a file as multipart FormData', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listMedia('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/media');

    fetchMock.mockResolvedValue(jsonResponse(201, { item: { id: 'm1' } }));
    const file = new File([new Uint8Array([1, 2, 3])], 'x.png', { type: 'image/png' });
    const res = await api.uploadMedia('p', file);
    expect(res.item.id).toBe('m1');
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/projects/p/media');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.headers).toBeUndefined(); // browser sets the multipart boundary
  });

  it('throws ApiError when an upload fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { error: 'unsupported or invalid image' }));
    const file = new File([new Uint8Array([0])], 'x.txt', { type: 'text/plain' });
    await expect(api.uploadMedia('p', file)).rejects.toMatchObject({
      status: 400,
      message: 'unsupported or invalid image',
    });
  });

  it('DELETEs media', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteMedia('p', 'm1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/media/m1');
    expect(init.method).toBe('DELETE');
  });

  it('drives the media Recycle Bin: list deleted, restore, purge', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [{ id: 'm1', deletedAt: 123 }] }));
    expect((await api.listDeletedMedia('p')).items[0]!.id).toBe('m1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/media/deleted');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.restoreMedia('p', 'm1');
    const [rUrl, rInit] = fetchMock.mock.calls[1]!;
    expect(rUrl).toBe('/projects/p/media/m1/restore');
    expect(rInit.method).toBe('POST');

    await api.purgeMedia('p', 'm1');
    const [pUrl, pInit] = fetchMock.mock.calls[2]!;
    expect(pUrl).toBe('/projects/p/media/m1/purge');
    expect(pInit.method).toBe('DELETE');
  });

  it('manages saved deploy targets', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listDeployTargets('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/deploy-targets');

    fetchMock.mockResolvedValue(jsonResponse(201, { target: { id: 't1' } }));
    await api.createDeployTarget('p', {
      name: 'Prod',
      protocol: 'sftp',
      host: 'h',
      user: 'u',
      password: 'pw',
    });
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/projects/p/deploy-targets');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({ name: 'Prod', host: 'h' });

    fetchMock.mockResolvedValue(jsonResponse(200, { deployed: { protocol: 'sftp', files: 4 } }));
    await api.deployToTarget('p', 't1');
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/deploy-targets/t1/deploy');

    fetchMock.mockResolvedValue(jsonResponse(200, { target: { id: 't1' } }));
    await api.updateDeployTarget('p', 't1', { name: 'Prod 2', minifyHtml: true });
    const [putUrl, putInit] = fetchMock.mock.calls[3]!;
    expect(putUrl).toBe('/projects/p/deploy-targets/t1');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toMatchObject({ name: 'Prod 2', minifyHtml: true });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteDeployTarget('p', 't1');
    expect(fetchMock.mock.calls[4]![1].method).toBe('DELETE');
  });

  it('deployTargetStream POSTs to the SSE endpoint and dispatches progress + done frames', async () => {
    const enc = new TextEncoder();
    const frames = [
      'event: progress\ndata: {"phase":"connecting","index":0,"total":2}\n\n',
      'event: progress\ndata: {"phase":"uploading","index":1,"total":2,"file":"index.html"}\n\n',
      'event: done\ndata: {"deployed":{"protocol":"sftp","files":2}}\n\n',
    ];
    let i = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) },
    } as unknown as Response);

    const progress: unknown[] = [];
    let done: unknown;
    await api.deployTargetStream('p', 't1', { onProgress: (e) => progress.push(e), onDone: (d) => (done = d) });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/deploy-targets/t1/deploy/stream');
    expect(init.method).toBe('POST');
    expect(progress).toEqual([
      { phase: 'connecting', index: 0, total: 2 },
      { phase: 'uploading', index: 1, total: 2, file: 'index.html' },
    ]);
    expect(done).toEqual({ protocol: 'sftp', files: 2 });
  });

  it('deployTargetStream surfaces a preflight JSON error (e.g. 409) via onError', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, statusText: 'Conflict', json: async () => ({ error: 'publish the site before deploying' }) } as Response);
    let err: string | undefined;
    await api.deployTargetStream('p', 't1', { onError: (m) => (err = m) });
    expect(err).toMatch(/publish the site/);
  });

  it('deployTargetStream emits an error frame as onError', async () => {
    const enc = new TextEncoder();
    const frames = ['event: error\ndata: {"message":"deploy failed: could not connect or transfer to the target"}\n\n'];
    let i = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) },
    } as unknown as Response);
    let err: string | undefined;
    await api.deployTargetStream('p', 't1', { onError: (m) => (err = m) });
    expect(err).toMatch(/deploy failed/);
  });

  it('publishes and reads publish status', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { release: { routes: 2 }, url: '/sites/p/' }));
    const res = await api.publish('p');
    expect(res.url).toBe('/sites/p/');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/publish');
    expect(fetchMock.mock.calls[0]![1].method).toBe('POST');

    fetchMock.mockResolvedValue(jsonResponse(200, { release: null, url: '/sites/p/' }));
    const status = await api.publishStatus('p');
    expect(status.release).toBeNull();
    expect(fetchMock.mock.calls[1]![1].method ?? 'GET').toBe('GET');
  });

  it('builds the archive download URL and POSTs a deploy config', async () => {
    expect(api.archiveUrl('p')).toBe('/projects/p/publish/archive');

    fetchMock.mockResolvedValue(jsonResponse(200, { deployed: { protocol: 'sftp', files: 3 } }));
    const res = await api.deploy('p', {
      protocol: 'sftp',
      host: 'example.com',
      user: 'u',
      password: 'pw',
      remoteDir: '/var/www',
    });
    expect(res.deployed.files).toBe(3);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/publish/deploy');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({ protocol: 'sftp', host: 'example.com' });
  });

  it('lists, creates (token once) and revokes project API keys', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listApiKeys('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/api-keys');

    fetchMock.mockResolvedValue(jsonResponse(201, { token: 'swk_x', key: { id: 'k1', name: 'CI' } }));
    const created = await api.createApiKey('p', {
      name: 'CI',
      role: 'owner',
      capabilities: ['content:read', 'content:write'],
      expiresInDays: 30,
    });
    expect(created.token).toBe('swk_x');
    const [createUrl, createInit] = fetchMock.mock.calls[1]!;
    expect(createUrl).toBe('/projects/p/api-keys');
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(createInit.body)).toMatchObject({ name: 'CI', role: 'owner', expiresInDays: 30 });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteApiKey('p', 'k1');
    const [delUrl, delInit] = fetchMock.mock.calls[2]!;
    expect(delUrl).toBe('/projects/p/api-keys/k1');
    expect(delInit.method).toBe('DELETE');
  });

  it('lists, creates (token once) and revokes MEMBER tokens — account routes, no project in the path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], dailyProjectMax: 50 }));
    const list = await api.listMemberTokens();
    expect(list.dailyProjectMax).toBe(50);
    expect(fetchMock.mock.calls[0]![0]).toBe('/account/member-tokens');

    fetchMock.mockResolvedValue(jsonResponse(201, { token: 'swm_x', key: { id: 't1', name: 'Fleet' } }));
    const created = await api.createMemberToken({ currentPassword: 'pw', name: 'Fleet', capabilities: ['content:read', 'projects:create'], expiresInDays: 30 });
    expect(created.token).toBe('swm_x');
    const [createUrl, createInit] = fetchMock.mock.calls[1]!;
    expect(createUrl).toBe('/account/member-tokens');
    expect(createInit.method).toBe('POST');
    // No `role`: a member token acts at whatever role its owner holds on the project it addresses.
    expect(JSON.parse(createInit.body)).toEqual({ currentPassword: 'pw', name: 'Fleet', capabilities: ['content:read', 'projects:create'], expiresInDays: 30 });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteMemberToken('t/1');
    const [delUrl, delInit] = fetchMock.mock.calls[2]!;
    expect(delUrl).toBe('/account/member-tokens/t%2F1');
    expect(delInit.method).toBe('DELETE');
  });

  it('mints a member token confirmed by a passkey, with a daily limit of its own', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { token: 'swm_x', key: { id: 't1', name: 'Fleet' } }));
    const passkey = { handle: 'h1', response: { id: 'cred' } as never };
    await api.createMemberToken({ passkey, name: 'Fleet', capabilities: ['projects:create'], expiresInDays: 30, dailyProjectLimit: 5 });
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      passkey: { handle: 'h1', response: { id: 'cred' } },
      name: 'Fleet',
      capabilities: ['projects:create'],
      expiresInDays: 30,
      dailyProjectLimit: 5,
    });
  });

  it('lists every member token on the instance and revokes one — the ADMIN routes, not the account ones', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [{ id: 't1', status: 'active', owner: { email: 'dev@x.test' } }], dailyProjectMax: 50 }));
    const all = await api.listAllMemberTokens();
    expect(all.items[0]!.owner.email).toBe('dev@x.test');
    expect(all.dailyProjectMax).toBe(50);
    expect(fetchMock.mock.calls[0]![0]).toBe('/admin/member-tokens');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.revokeMemberTokenAsAdmin('t/1');
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/admin/member-tokens/t%2F1');
    expect(init.method).toBe('DELETE');
  });

  it('lists agent connections and disconnects one (URL-encoding the opaque oauth id)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [{ id: 'oauth:u1', kind: 'oauth' }] }));
    const list = await api.listAgentConnections('p');
    expect(list.items[0]!.kind).toBe('oauth');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/agent-connections');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.disconnectAgent('p', 'oauth:u1');
    const [discUrl, discInit] = fetchMock.mock.calls[1]!;
    expect(discUrl).toBe('/projects/p/agent-connections/oauth%3Au1'); // colon encoded
    expect(discInit.method).toBe('DELETE');
  });

  it('reads project settings (locales) from the settings singleton', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { item: { settings: { defaultLocale: 'en', locales: ['en', 'de'] } } }),
    );
    const res = await api.getSettings('p');
    expect(res.item.settings.locales).toEqual(['en', 'de']);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/settings/settings');
    expect(fetchMock.mock.calls[0]![1].method ?? 'GET').toBe('GET');
  });

  it('reads and replaces the booking set-up singleton, guarding the write with the version it was built from', async () => {
    const config = { resources: [], offerings: [], pow: false, captcha: false };
    fetchMock.mockResolvedValue(jsonResponse(200, { item: config, version: 'v1' }));
    const got = await api.getBooking('p');
    expect(got.item).toEqual(config);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/booking/booking');
    expect(fetchMock.mock.calls[0]![1].method ?? 'GET').toBe('GET');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: config, version: 'v2' }));
    await api.putBooking('p', config, 'v1');
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/content/booking/booking');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body as string)).toEqual(config);
    expect((putInit.headers as Record<string, string>)['if-match']).toBe('v1');
  });

  it('lists the project’s bookings by view, and sends the business’s answers', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { bookings: [], total: 0, requests: 2, undelivered: { failed: 0, retrying: 0 } }));
    expect((await api.listBookings('p')).requests).toBe(2);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/bookings?view=upcoming');
    await api.listBookings('p', 'past');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/bookings?view=past');

    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, booking: null }));
    for (const answer of ['accept', 'decline', 'cancel'] as const) await api.answerBooking('p', 'c/1', answer);
    expect(fetchMock.mock.calls.slice(2).map(([url, init]) => [url, init.method])).toEqual([
      ['/projects/p/bookings/c%2F1/accept', 'POST'],
      ['/projects/p/bookings/c%2F1/decline', 'POST'],
      ['/projects/p/bookings/c%2F1/cancel', 'POST'],
    ]);
  });

  it('lists, connects, reads again and removes a resource’s outside calendars', async () => {
    const calendar = { id: 'c/1', resourceId: 'anna', kind: 'ics', name: 'Google', host: 'calendar.google.com', lastOkAt: 1, lastError: null, lastEvents: 3, createdAt: 1 };
    fetchMock.mockResolvedValue(jsonResponse(200, { calendars: [calendar] }));
    expect((await api.listBookingCalendars('p')).calendars).toEqual([calendar]);
    fetchMock.mockResolvedValue(jsonResponse(201, { calendar, reading: { ok: true } }));
    expect((await api.connectBookingCalendar('p', { resourceId: 'anna', name: 'Google', url: 'https://cal.example/a.ics' })).reading.ok).toBe(true);
    fetchMock.mockResolvedValue(jsonResponse(200, { calendar, reading: { ok: false, error: 'the calendar answered 404' } }));
    expect((await api.testBookingCalendar('p', 'c/1')).reading.error).toBe('the calendar answered 404');
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));
    await api.removeBookingCalendar('p', 'c/1');
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
      ['/projects/p/booking/calendars', 'GET'],
      ['/projects/p/booking/calendars', 'POST'],
      ['/projects/p/booking/calendars/c%2F1/test', 'POST'],
      ['/projects/p/booking/calendars/c%2F1', 'DELETE'],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toEqual({ resourceId: 'anna', name: 'Google', url: 'https://cal.example/a.ics' });
  });

  it('reads, renews and switches off the bookings feed', async () => {
    const feed = { url: 'https://site.example/b/p/feed/t.ics', webcalUrl: 'webcal://site.example/b/p/feed/t.ics', createdAt: 1, lastFetchedAt: null };
    fetchMock.mockResolvedValue(jsonResponse(200, { feed: null }));
    expect((await api.getBookingFeed('p')).feed).toBeNull();
    fetchMock.mockResolvedValue(jsonResponse(201, { feed }));
    expect((await api.renewBookingFeed('p')).feed).toEqual(feed);
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));
    await api.disableBookingFeed('p');
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
      ['/projects/p/booking/feed', 'GET'],
      ['/projects/p/booking/feed', 'POST'],
      ['/projects/p/booking/feed', 'DELETE'],
    ]);
  });

  it('finds a CalDAV account’s calendars, and connects one with its credentials', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { calendars: [{ url: 'https://dav.example/cal/', name: 'Work' }] }));
    expect((await api.discoverBookingCalDav('p', { url: 'https://dav.example', username: 'a', password: 'b' })).calendars[0]!.name).toBe('Work');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/booking/calendars/discover');
    expect(fetchMock.mock.calls[0]![1].method).toBe('POST');
    fetchMock.mockResolvedValue(jsonResponse(201, { calendar: { id: 'c1' }, reading: { ok: true } }));
    await api.connectBookingCalendar('p', { kind: 'caldav', resourceId: 'anna', name: 'Work', url: 'https://dav.example/cal/', username: 'a', password: 'b' });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toMatchObject({ kind: 'caldav', username: 'a', password: 'b' });
    fetchMock.mockResolvedValue(jsonResponse(200, { calendar: { id: 'c1', writes: true } }));
    expect((await api.setBookingCalendarWrites('p', 'c/1', true)).calendar.writes).toBe(true);
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/booking/calendars/c%2F1');
    expect(fetchMock.mock.calls[2]![1].method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body as string)).toEqual({ writes: true });
  });

  it('reads the address a Google calendar is shared with', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { serviceAccount: 'booking@x.iam.gserviceaccount.com' }));
    expect((await api.getBookingGoogle('p')).serviceAccount).toBe('booking@x.iam.gserviceaccount.com');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/booking/google');
  });

  it('reads and writes instance admin settings', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { settings: { formModes: { globalSmtp: false, userSmtp: false, contactPhp: false, thirdParty: false } } }),
    );
    const got = await api.getInstanceSettings();
    expect(got.settings.formModes.globalSmtp).toBe(false);
    const [getUrl, getInit] = fetchMock.mock.calls[0]!;
    expect(getUrl).toBe('/admin/settings');
    expect(getInit.method).toBe('GET');
    expect(getInit.credentials).toBe('include');

    fetchMock.mockResolvedValue(
      jsonResponse(200, { settings: { formModes: { globalSmtp: true, userSmtp: false, contactPhp: false, thirdParty: false }, smtp: { host: 'h', port: 587, secure: false, fromEmail: 'a@b.co', hasPassword: true } } }),
    );
    const saved = await api.putInstanceSettings({
      formModes: { globalSmtp: true },
      smtp: { host: 'h', port: 587, secure: false, fromEmail: 'a@b.co', password: 'pw' },
    });
    expect(saved.settings.smtp?.hasPassword).toBe(true);
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/admin/settings');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toMatchObject({ smtp: { host: 'h', password: 'pw' } });
  });

  it('reads cookieSecretPinned and rotates the session signing key', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { settings: { formModes: { globalSmtp: false, userSmtp: false, contactPhp: false, thirdParty: false } }, cookieSecretPinned: true }),
    );
    const got = await api.getInstanceSettings();
    expect(got.cookieSecretPinned).toBe(true);

    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));
    const rot = await api.rotateCookieSecret();
    expect(rot.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/admin/cookie-secret/rotate');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
  });

  it('lists, puts and deletes forms on the content/form route', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listForms('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/form');

    const form = {
      id: 'contact',
      name: 'Contact',
      fields: [{ name: 'email', label: 'Email', type: 'email' as const, required: false }],
      recipient: 'a@b.co',
      submitLabel: 'Send',
      successMessage: 'ok',
      errorMessage: 'err',
      mode: 'globalSmtp' as const,
      captcha: false, pow: false,
    };
    fetchMock.mockResolvedValue(jsonResponse(200, { item: form }));
    await api.putForm('p', form);
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/content/form/contact');
    expect(putInit.method).toBe('PUT');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteForm('p', 'contact');
    expect(fetchMock.mock.calls[2]![1].method).toBe('DELETE');

    fetchMock.mockResolvedValue(jsonResponse(200, { formModes: { globalSmtp: true, userSmtp: false, contactPhp: true, thirdParty: false } }));
    const fm = await api.formModes('p');
    expect(fm.formModes.contactPhp).toBe(true);
    expect(fetchMock.mock.calls[3]![0]).toBe('/projects/p/form-modes');
  });

  it('reads, writes, and deletes the per-project SMTP config', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { smtp: null }));
    expect((await api.getProjectSmtp('p')).smtp).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/smtp');

    fetchMock.mockResolvedValue(jsonResponse(200, { smtp: { host: 'h', port: 587, secure: false, fromEmail: 'a@b.co', hasPassword: true } }));
    await api.putProjectSmtp('p', { host: 'h', port: 587, secure: false, fromEmail: 'a@b.co', password: 'pw' });
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/smtp');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toMatchObject({ host: 'h', password: 'pw' });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteProjectSmtp('p');
    expect(fetchMock.mock.calls[2]![1].method).toBe('DELETE');
  });

  it('reads the unused-media scan and the per-project storage reading', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { items: [{ id: 'aaaaaa', filename: 'x.png' }], scanned: { assets: 1, contentRows: 2, globalRows: 0, revisionRows: 5 } }),
    );
    const scan = await api.unusedMedia('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/media/unused');
    expect(scan.items).toHaveLength(1);
    // The scan reports its own reach — the UI shows it rather than asking to be trusted.
    expect(scan.scanned.revisionRows).toBe(5);

    fetchMock.mockResolvedValue(jsonResponse(200, { media: 10, build: 20, preview: 30, sourceRefs: 40, total: 100, derived: 90 }));
    const storage = await api.projectStorage('p');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/storage');
    expect(storage.derived).toBe(90);
  });

  it('reads, writes, tests, and deletes the per-project captcha config', async () => {
    const KEY = '10000000-ffff-ffff-ffff-000000000001';
    fetchMock.mockResolvedValue(jsonResponse(200, { captcha: null }));
    expect((await api.getProjectCaptcha('p')).captcha).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/captcha');

    fetchMock.mockResolvedValue(jsonResponse(200, { captcha: { provider: 'hcaptcha', siteKey: KEY, hasSecret: true } }));
    const saved = await api.putProjectCaptcha('p', { provider: 'hcaptcha', siteKey: KEY, secret: 's3cret' });
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/captcha');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toMatchObject({ provider: 'hcaptcha', siteKey: KEY, secret: 's3cret' });
    // The secret comes back as a presence flag only — never the value that was just sent.
    expect(saved.captcha.hasSecret).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('s3cret');

    fetchMock.mockResolvedValue(jsonResponse(200, { ok: false, error: 'The provider rejected the secret key.' }));
    expect((await api.testProjectCaptcha('p')).ok).toBe(false);
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/captcha/test');
    expect(fetchMock.mock.calls[2]![1].method).toBe('POST');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteProjectCaptcha('p');
    expect(fetchMock.mock.calls[3]![1].method).toBe('DELETE');
  });

  it('reads, writes, and deletes the per-project AI config', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { aiConfig: null }));
    expect((await api.getAiConfig('p')).aiConfig).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/ai-config');

    fetchMock.mockResolvedValue(jsonResponse(200, { aiConfig: { id: 'ai-config', enabled: true, provider: 'openai', model: 'gpt-4o-mini', hasKey: true } }));
    await api.putAiConfig('p', { enabled: true, provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk' });
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/ai-config');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toMatchObject({ provider: 'openai', apiKey: 'sk' });

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteAiConfig('p');
    expect(fetchMock.mock.calls[2]![1].method).toBe('DELETE');
  });

  it('reads/sets the agent consent grant and reads agent status', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { configured: false, capabilities: ['content:read', 'content:write'], autonomy: 'full' }));
    const g = await api.getAgentGrant('p');
    expect(g.configured).toBe(false);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/agent/grant');

    fetchMock.mockResolvedValue(jsonResponse(200, { configured: true, capabilities: ['content:read'], autonomy: 'ask' }));
    await api.putAgentGrant('p', { capabilities: ['content:read'], autonomy: 'ask' });
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/agent/grant');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toEqual({ capabilities: ['content:read'], autonomy: 'ask' });

    fetchMock.mockResolvedValue(jsonResponse(200, { enabled: true }));
    expect((await api.agentStatus('p')).enabled).toBe(true);
    expect(fetchMock.mock.calls[2]![0]).toBe('/projects/p/agent/status');
  });

  it('streamAgentMessage POSTs to /agent/messages and dispatches all named SSE events', async () => {
    const enc = new TextEncoder();
    const frames = [
      'event: start\ndata: {"conversationId":"c1","model":"m"}\n\n',
      'event: text\ndata: {"delta":"Hel"}\n\n',
      'event: text\ndata: {"delta":"lo"}\n\n',
      'event: tool\ndata: {"id":"t1","name":"put_page","input":{}}\n\n',
      'event: tool_result\ndata: {"id":"t1","name":"put_page","ok":true,"summary":"done"}\n\n',
      'event: usage\ndata: {"inputTokens":5,"outputTokens":2,"projectMonthToDate":7}\n\n',
      'event: done\ndata: {"message":"Hello"}\n\n',
    ];
    let i = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) },
    } as unknown as Response);

    const events: string[] = [];
    let convId = '';
    let text = '';
    let done = '';
    await api.streamAgentMessage(
      'p',
      { message: 'hi', context: { path: '/' } },
      {
        onStart: (e) => {
          convId = e.conversationId;
          events.push('start');
        },
        onText: (d) => (text += d),
        onTool: (t) => events.push(`tool:${t.name}`),
        onToolResult: (r) => events.push(`tool_result:${r.ok}`),
        onUsage: (u) => events.push(`usage:${u.projectMonthToDate}`),
        onDone: (m) => {
          done = m;
          events.push('done');
        },
      },
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p/agent/messages');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({ message: 'hi', context: { path: '/' } });
    expect(convId).toBe('c1');
    expect(text).toBe('Hello');
    expect(done).toBe('Hello');
    expect(events).toEqual(['start', 'tool:put_page', 'tool_result:true', 'usage:7', 'done']);
  });

  it('streamAgentMessage surfaces a preflight error and an error frame via onError', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 429, statusText: 'Too Many', json: async () => ({ error: 'AI project quota exhausted for this month' }) } as Response);
    let err = '';
    await api.streamAgentMessage('p', { message: 'hi' }, { onError: (m) => (err = m) });
    expect(err).toMatch(/quota exhausted/);

    const enc = new TextEncoder();
    const frames = ['event: error\ndata: {"code":"provider","message":"boom"}\n\n'];
    let i = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < frames.length ? { done: false, value: enc.encode(frames[i++]) } : { done: true }) }) },
    } as unknown as Response);
    let err2 = '';
    await api.streamAgentMessage('p', { message: 'hi' }, { onError: (m) => (err2 = m) });
    expect(err2).toBe('boom');
  });

  it('lists and deletes submissions, passing the formId filter', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], total: 0 }));
    await api.listSubmissions('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/submissions');

    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], total: 0 }));
    await api.listSubmissions('p', 'contact');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p/submissions?formId=contact');

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteSubmission('p', 's1');
    const [delUrl, delInit] = fetchMock.mock.calls[2]!;
    expect(delUrl).toBe('/projects/p/submissions/s1');
    expect(delInit.method).toBe('DELETE');
  });

  it('lists, puts and deletes page translations on the generic content/translation route', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listTranslations('p');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p/content/translation');

    const tr = { id: 'home__de', pageId: 'home', locale: 'de', root: { id: 'r', type: 'Section' } };
    fetchMock.mockResolvedValue(jsonResponse(200, { item: tr }));
    await api.putTranslation('p', tr);
    const [putUrl, putInit] = fetchMock.mock.calls[1]!;
    expect(putUrl).toBe('/projects/p/content/translation/home__de');
    expect(putInit.method).toBe('PUT');
    expect(JSON.parse(putInit.body)).toEqual(tr);

    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    await api.deleteTranslation('p', 'home__de');
    const [delUrl, delInit] = fetchMock.mock.calls[2]!;
    expect(delUrl).toBe('/projects/p/content/translation/home__de');
    expect(delInit.method).toBe('DELETE');
  });
});

describe('unauthorized (401) handling', () => {
  it('invokes the registered handler on a 401 (expired/invalid session), still throwing the ApiError', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Not authenticated' }));
    await expect(api.me()).rejects.toMatchObject({ status: 401, message: 'Not authenticated' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does NOT invoke the handler on other failures or on success', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'forbidden' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 403 });
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'boom' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 500 });
    fetchMock.mockResolvedValue(jsonResponse(200, { projects: [] }));
    await api.projects();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('★ tells the app when a request is refused because the password has to be replaced first', async () => {
    const onHeld = vi.fn();
    const onUnauthorized = vi.fn();
    setPasswordChangeRequiredHandler(onHeld);
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'password-change-required' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 403, message: 'password-change-required' });
    expect(onHeld).toHaveBeenCalledTimes(1);
    expect(onUnauthorized, 'it is not a sign-out').not.toHaveBeenCalled();

    // Only that exact answer: an ordinary 403 is somebody not being allowed something.
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'forbidden' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 403 });
    fetchMock.mockResolvedValue(jsonResponse(400, { error: 'password-change-required' }));
    await expect(api.projects()).rejects.toMatchObject({ status: 400 });
    expect(onHeld).toHaveBeenCalledTimes(1);

    // …and with no handler registered it still just throws.
    setPasswordChangeRequiredHandler(undefined);
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'password-change-required' }));
    await expect(api.projects()).rejects.toBeInstanceOf(ApiError);
  });

  it('is a no-op when no handler is registered (401 still throws normally)', async () => {
    setUnauthorizedHandler(undefined);
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Not authenticated' }));
    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
  });

  it('revision-history wrappers hit the content/<kind>/<id>/revisions endpoints', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listRevisions('p1', 'page', 'home');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/page/home/revisions');

    fetchMock.mockResolvedValue(jsonResponse(200, { revision: {} }));
    await api.getRevision('p1', 'dataset', 'team', 'rev9');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p1/content/dataset/team/revisions/rev9');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: {} }));
    await api.restoreRevision('p1', 'settings', 'settings', 'rev3');
    const [url, init] = fetchMock.mock.calls[2]!;
    expect(url).toBe('/projects/p1/content/settings/settings/revisions/rev3/restore');
    expect(init.method).toBe('POST');
  });

  it('listProjectRevisions builds the project-wide feed URL with optional filters, search and cursor', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], nextCursor: null }));
    await api.listProjectRevisions('p1', { kind: 'entry', op: 'create', q: 'Team & co', limit: 25, cursor: 'MTc6YWJj' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/revisions?kind=entry&op=create&q=Team+%26+co&limit=25&cursor=MTc6YWJj');

    await api.listProjectRevisions('p1');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p1/revisions'); // no opts → bare path
  });

  it('builds the thin preview / dataset / entry / stock / authoring GET URLs', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.previewLocate('p1', 'page:home');
    await api.previewBase('p1');
    await api.agentPresence('p1');
    await api.listDatasets('p1');
    await api.getDataset('p1', 'team');
    await api.listEntries('p1');
    await api.getEntry('p1', 'e1', 'team');
    await api.stockProviders('p1');
    await api.listMediaFolders('p1');
    await api.buttonPreviewCss();
    await api.listEffectForks();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/projects/p1/preview-locate?entity=page%3Ahome',
      '/projects/p1/preview-url',
      '/projects/p1/agent-presence',
      '/projects/p1/content/dataset',
      '/projects/p1/content/dataset/team',
      '/projects/p1/content/entry',
      '/projects/p1/content/entry/e1?dataset=team',
      '/projects/p1/stock/providers',
      '/projects/p1/media/folders',
      '/authoring/button-preview-css',
      '/authoring/effect-forks',
    ]);
  });

  it('builds the media-mutation + media-folder request URLs with the right verbs', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.importMediaUrl('p1', 'https://x/y.png', 'logos');
    await api.patchMedia('p1', 'm1', { folder: 'logos' });
    await api.copyMedia('p1', 'm1', 'dup');
    await api.createMediaFolder('p1', 'a/b');
    await api.renameMediaFolder('p1', 'a', 'c');
    await api.copyMediaFolder('p1', 'a', 'd');
    await api.deleteMediaFolder('p1', 'a/b');
    expect(fetchMock.mock.calls.map((c) => [c[1].method, c[0]])).toEqual([
      ['POST', '/projects/p1/media/import-url'],
      ['PATCH', '/projects/p1/media/m1'],
      ['POST', '/projects/p1/media/m1/copy'],
      ['POST', '/projects/p1/media/folders'],
      ['POST', '/projects/p1/media/folders/rename'],
      ['POST', '/projects/p1/media/folders/copy'],
      ['DELETE', '/projects/p1/media/folders'],
    ]);
  });

  it('posts the credential connectivity tests (AI instance/project + stock)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, model: 'claude-haiku-4-5' }));
    const ai = await api.testInstanceAi({ provider: 'anthropic', model: 'claude-haiku-4-5', apiKey: 'sk-x' });
    expect(ai).toEqual({ ok: true, model: 'claude-haiku-4-5' });
    await api.testAiConfig('p1', { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' });
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: false, error: 'invalid key' }));
    const stock = await api.testStockKey({ provider: 'unsplash', key: 'uk' });
    expect(stock).toEqual({ ok: false, error: 'invalid key' });
    expect(fetchMock.mock.calls.map((c) => [c[1].method, c[0]])).toEqual([
      ['POST', '/admin/settings/ai/test'],
      ['POST', '/projects/p1/ai-config/test'],
      ['POST', '/admin/settings/stock/test'],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ provider: 'anthropic', model: 'claude-haiku-4-5', apiKey: 'sk-x' });
  });
});

describe('project transfer api', () => {
  it('duplicateProject POSTs to the duplicate route', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { project: { id: 'p2', name: 'X (copy)', slug: 'x-2', role: 'owner' } }));
    const { project } = await api.duplicateProject('p1');
    expect(project.slug).toBe('x-2');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/duplicate');
    expect(init.method).toBe('POST');
  });

  it('importProjectZipStream uploads a FormData file and surfaces a preflight error', async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { error: 'invalid project bundle' }));
    const onError = vi.fn();
    const file = new File([new Uint8Array([1, 2, 3])], 'p.zip', { type: 'application/zip' });
    await api.importProjectZipStream(file, { onError });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/import/zip');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect(onError).toHaveBeenCalledWith('invalid project bundle');
  });

  it('downloadProjectExport points a transient anchor at the export route', async () => {
    const clicks: string[] = [];
    const realCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag) as HTMLAnchorElement;
      if (tag === 'a') el.click = () => clicks.push(el.href);
      return el;
    });
    downloadProjectExport('p1');
    spy.mockRestore();
    expect(clicks.some((href) => href.endsWith('/projects/p1/export.zip'))).toBe(true);
  });

  it('"Use Built-In Agent" is its own PUT, separate from the project\'s own agent', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { aiConfig: { useBuiltIn: true } }));
    await api.setAiBuiltIn('p1', true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/ai-config/built-in');
    expect((init as RequestInit).method).toBe('PUT');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ useBuiltIn: true });
  });

  it('getStats asks for a range of days, with the filters only when set', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { enabled: true }));
    await api.getStats('p1', { from: '2026-10-01', to: '2026-10-19' });
    await api.getStats('p1', { from: '2026-10-01', to: '2026-10-19', device: 'mobile', country: 'DE' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/stats?from=2026-10-01&to=2026-10-19');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p1/stats?from=2026-10-01&to=2026-10-19&device=mobile&country=DE');
  });

  it('rank tracking: reads with an optional range, and each staff and admin call hits its route and method', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getRankings('p1');
    await api.getRankings('p1', { from: '2026-07-01', to: '2026-10-20' });
    await api.putRankSettings('p1', { domain: 'plumbers.na', schedule: 'weekly', depth: 30 });
    await api.addRankKeywords('p1', { keywords: ['a'], location: { name: 'Namibia', countryCode: 'NA' }, languageCode: 'en' });
    await api.setRankKeywordPaused('p1', 'k/1', true);
    await api.removeRankKeyword('p1', 'k/1');
    await api.checkRankingsNow('p1');
    await api.searchRankLocations('NA', 'wind hoek');
    await api.getRankTracking();
    await api.putRankTracking({ monthlyBudgetUsd: 25 });
    await api.testApiProvider('dataforseo');
    await api.putApiProvider('brightdata', { purposes: ['social'] });
    await api.getSocialFeeds('p1');
    await api.putSocialFeed('p1', 'facebook', { sourceUrl: 'https://www.facebook.com/Page/' });
    await api.fetchSocialFeed('p1', 'facebook');
    await api.deleteSocialFeed('p1', 'rss');
    await api.getApiProviders();
    await api.deleteApiProvider('apify');
    await api.getSocialFeedsAdmin();
    await api.putSocialFeedsAdmin({ monthlyBudgetUsd: 7 });
    const calls = fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url as string}`);
    expect(calls).toEqual([
      'GET /projects/p1/rankings',
      'GET /projects/p1/rankings?from=2026-07-01&to=2026-10-20',
      'PUT /projects/p1/rankings/settings',
      'POST /projects/p1/rankings/keywords',
      'PATCH /projects/p1/rankings/keywords/k%2F1',
      'DELETE /projects/p1/rankings/keywords/k%2F1',
      'POST /projects/p1/rankings/check',
      'GET /rank-tracking/locations?country=NA&q=wind+hoek',
      'GET /admin/rank-tracking',
      'PUT /admin/rank-tracking',
      'POST /admin/api-providers/dataforseo/test',
      'PUT /admin/api-providers/brightdata',
      'GET /projects/p1/social-feeds',
      'PUT /projects/p1/social-feeds/facebook',
      'POST /projects/p1/social-feeds/facebook/fetch',
      'DELETE /projects/p1/social-feeds/rss',
      'GET /admin/api-providers',
      'DELETE /admin/api-providers/apify',
      'GET /admin/social-feeds',
      'PUT /admin/social-feeds',
    ]);
    expect(JSON.parse((fetchMock.mock.calls[4]![1] as RequestInit).body as string)).toEqual({ paused: true });
    expect(JSON.parse((fetchMock.mock.calls[11]![1] as RequestInit).body as string)).toEqual({ purposes: ['social'] });
  });

  it('search performance: the site, one page and one search, with every row the server read', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getSearchPerformanceAvailability('p1');
    await api.getSearchPerformance('p1', 'google', 28);
    await api.getSearchPerformanceDetails('p1', 'google', 7, { by: 'page', key: 'https://www.example.com/a?b=1&c=2' });
    await api.getSearchPerformanceDetails('p1', 'bing', 90, { by: 'query', key: 'roof & gutter' });
    expect(fetchMock.mock.calls.map(([url]) => url as string)).toEqual([
      '/projects/p1/search-performance/available',
      '/projects/p1/search-performance?service=google&days=28&limit=250',
      '/projects/p1/search-performance/details?service=google&days=7&limit=250&page=https%3A%2F%2Fwww.example.com%2Fa%3Fb%3D1%26c%3D2',
      '/projects/p1/search-performance/details?service=bing&days=90&limit=250&query=roof+%26+gutter',
    ]);
  });

  it('agent notes, preview links and scheduled deploys hit their routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getAgentNotes('p1');
    await api.putAgentNotes('p1', { text: 'Use formal German.' }, 'v1');
    await api.listPreviewShares('p1');
    await api.createPreviewShare('p1', 'For the client', { expiryDays: 7 });
    await api.deletePreviewShare('p1', 's1');
    await api.getSchedule('p1');
    await api.retryScheduleRun('p1', 'run/1');
    const calls = fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url as string}`);
    expect(calls).toEqual([
      'GET /projects/p1/content/agent_notes/agent_notes',
      'PUT /projects/p1/content/agent_notes/agent_notes',
      'GET /projects/p1/preview-shares',
      'POST /projects/p1/preview-shares',
      'DELETE /projects/p1/preview-shares/s1',
      'GET /projects/p1/schedule',
      'POST /projects/p1/schedule/runs/run%2F1/retry',
    ]);
    expect(JSON.parse((fetchMock.mock.calls[3]![1] as RequestInit).body as string)).toEqual({ label: 'For the client', expiryDays: 7 });
  });

  it('AI images: the admin set-up and the project switch hit their routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getImageGenAdmin();
    await api.putImageGenAdmin({ cloudflare: { accountId: 'ab'.repeat(16) }, dailyLimits: { draft: 5, final: 1 } });
    await api.getImageGenModels();
    await api.testImageGen('openrouter');
    await api.getProjectImageGen('p1');
    await api.setProjectImageGen('p1', true);
    const calls = fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url as string}`);
    expect(calls).toEqual([
      'GET /admin/image-generation',
      'PUT /admin/image-generation',
      'GET /admin/image-generation/models',
      'POST /admin/image-generation/test',
      'GET /projects/p1/image-generation',
      'PUT /projects/p1/image-generation',
    ]);
    expect(JSON.parse((fetchMock.mock.calls[3]![1] as RequestInit).body as string)).toEqual({ provider: 'openrouter' });
    expect(JSON.parse((fetchMock.mock.calls[5]![1] as RequestInit).body as string)).toEqual({ enabled: true });
  });

  it('search engine accounts: read, save and test hit the admin routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getWebmasterAccounts();
    await api.putWebmasterAccounts({ google: null, bing: { apiKey: '0123456789abcdef0123456789abcdef' } });
    await api.testWebmasterAccount('google');
    const calls = fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url as string}`);
    expect(calls).toEqual(['GET /admin/webmaster-accounts', 'PUT /admin/webmaster-accounts', 'POST /admin/webmaster-accounts/test']);
    expect(JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string)).toEqual({ google: null, bing: { apiKey: '0123456789abcdef0123456789abcdef' } });
    expect(JSON.parse((fetchMock.mock.calls[2]![1] as RequestInit).body as string)).toEqual({ service: 'google' });
  });

  it('site registration: read, switch, get the tags, verify, the sitemap and the owners hit the project routes', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getSiteRegistration('p1');
    await api.setSiteRegistration('p1', { google: true });
    await api.prepareSiteRegistration('p1');
    await api.verifySiteRegistration('p1', 'bing');
    await api.submitSitemap('p1', 'google');
    await api.setSearchConsoleOwners('p1', ['ana@agency.example']);
    const calls = fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url as string}`);
    expect(calls).toEqual([
      'GET /projects/p1/search-engines',
      'PUT /projects/p1/search-engines',
      'POST /projects/p1/search-engines/prepare',
      'POST /projects/p1/search-engines/bing/verify',
      'POST /projects/p1/search-engines/google/sitemap',
      'PUT /projects/p1/search-engines/google/owners',
    ]);
    expect(JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string)).toEqual({ google: true });
    expect(JSON.parse((fetchMock.mock.calls[5]![1] as RequestInit).body as string)).toEqual({ owners: ['ana@agency.example'] });
  });

  it('downloadStatsCsv points a transient anchor at the CSV route for one table', async () => {
    const clicks: string[] = [];
    const realCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag) as HTMLAnchorElement;
      if (tag === 'a') el.click = () => clicks.push(el.href);
      return el;
    });
    downloadStatsCsv('p1', '2026-10-01', '2026-10-19', 'pages');
    spy.mockRestore();
    expect(clicks.some((href) => href.endsWith('/projects/p1/stats.csv?from=2026-10-01&to=2026-10-19&table=pages'))).toBe(true);
  });

  it('builds the SVG studio preview URL and overwrites an SVG media asset in place', async () => {
    expect(api.svgStudioPreviewUrl()).toBe('/authoring/svg-studio-preview');
    fetchMock.mockResolvedValue(jsonResponse(200, { item: { id: 'm1' } }));
    await api.overwriteSvgMedia('p1', 'm1', '<svg/>');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/media/m1/svg');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ svg: '<svg/>' });
  });

  it('PATCHes updateProject with the name/slug patch body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { project: { id: 'p1', name: 'New', slug: 'new-slug' } }));
    const res = await api.updateProject('p1', { name: 'New', slug: 'new-slug' });
    expect(res).toEqual({ project: { id: 'p1', name: 'New', slug: 'new-slug' } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'New', slug: 'new-slug' });
  });

  it('POSTs restoreProject to the admin restore route (id-encoded)', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.restoreProject('p 1')).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/deleted-projects/p%201/restore');
    expect(init.method).toBe('POST');
  });

  it('DELETEs reapProject (permanent) at the admin route', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
    expect(await api.reapProject('p1')).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/deleted-projects/p1');
    expect(init.method).toBe('DELETE');
  });

  it('DELETEs reapAllDeletedProjects and returns the reaped count', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { reaped: 3 }));
    expect(await api.reapAllDeletedProjects()).toEqual({ reaped: 3 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/deleted-projects');
    expect(init.method).toBe('DELETE');
  });

  it('GETs listDeletedProjects from the admin surface', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { projects: [{ id: 'p1' }] }));
    expect(await api.listDeletedProjects()).toEqual({ projects: [{ id: 'p1' }] });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/deleted-projects');
    expect(init.method).toBe('GET');
  });
});

describe('SMTP connection test helpers', () => {
  // These POST with no body: the endpoints deliberately test what is STORED, not what is on screen,
  // so there is nothing to send and nothing that could leak a password into a request log.
  it('POSTs the instance SMTP test to the admin endpoint', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));
    expect(await api.testInstanceSmtp()).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/settings/smtp/test');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
  });

  it('POSTs the project SMTP test under the project, and passes a failure reason through', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: false, error: 'does not offer STARTTLS' }));
    expect(await api.testProjectSmtp('p1')).toEqual({ ok: false, error: 'does not offer STARTTLS' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/smtp/test');
  });
});

describe('SMTP send-test helpers', () => {
  it('omits the body entirely when no recipient is named, so the server picks your own address', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, to: 'admin@acme.test' }));
    expect(await api.sendInstanceSmtpTest()).toEqual({ ok: true, to: 'admin@acme.test' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/admin/settings/smtp/send-test');
    expect(JSON.parse(init.body)).toEqual({});
  });

  it('sends a named recipient through for the instance scope', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, to: 'x@y.co' }));
    await api.sendInstanceSmtpTest('x@y.co');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ to: 'x@y.co' });
  });

  it('posts the project send-test under the project, with and without a recipient', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, to: 'me@acme.test' }));
    await api.sendProjectSmtpTest('p1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/smtp/send-test');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({});

    await api.sendProjectSmtpTest('p1', 'x@y.co');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ to: 'x@y.co' });
  });

  it('surfaces a send failure as an ApiError rather than a silent no-op', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'only agency staff can send the test message to another address' }));
    await expect(api.sendProjectSmtpTest('p1', 'someone@else.example')).rejects.toMatchObject({ status: 403 });
  });
});

describe('undelivered-notification helpers', () => {
  it('reads a project’s undelivered count', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { count: 2, lastError: 'nope' }));
    expect(await api.undeliveredSubmissions('p1')).toEqual({ count: 2, lastError: 'nope' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/submissions/undelivered');
  });

  it('reads the instance-wide count', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { count: 5, lastError: null }));
    expect(await api.undeliveredInstanceSubmissions()).toEqual({ count: 5, lastError: null });
    expect(fetchMock.mock.calls[0]![0]).toBe('/admin/submissions/undelivered');
  });

  it('reads what the bot traps filtered, project-wide and per form', async () => {
    // The inbox only ever shows what got THROUGH, so this is the one place a filtered submission is
    // visible at all — and the per-form scoping matters because the Forms tab renders per form.
    fetchMock.mockResolvedValue(jsonResponse(200, { total: 3, items: [{ formId: 'contact', reason: 'honeypot', count: 3, lastAt: 1 }] }));
    expect((await api.filteredSubmissions('p1')).total).toBe(3);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/submissions/filtered');

    fetchMock.mockResolvedValue(jsonResponse(200, { total: 0, items: [] }));
    await api.filteredSubmissions('p1', 'contact form');
    expect(fetchMock.mock.calls[1]![0]).toBe('/projects/p1/submissions/filtered?formId=contact%20form');
  });

  it('POSTs a resend for one submission', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { queued: true }));
    expect(await api.resendSubmission('p1', 's1')).toEqual({ queued: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/submissions/s1/resend');
    expect(init.method).toBe('POST');
  });
});


describe('api client — image maps', () => {
  it('lists, reads, writes and deletes maps on the generic content routes', async () => {
    const map = { id: 'floor', general: { name: 'Ground' }, artboards: [] };

    fetchMock.mockResolvedValue(jsonResponse(200, { items: [map] }));
    expect((await api.listImageMaps('p1')).items).toHaveLength(1);
    expect(fetchMock.mock.calls[0]![0]).toContain('/projects/p1/content/imagemap');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: map }));
    await api.getImageMap('p1', 'floor');
    expect(fetchMock.mock.calls[1]![0]).toContain('/content/imagemap/floor');

    fetchMock.mockResolvedValue(jsonResponse(200, { item: map }));
    await api.putImageMap('p1', map as never);
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({ method: 'PUT' });

    fetchMock.mockResolvedValue(jsonResponse(204, undefined));
    await api.deleteImageMap('p1', 'floor');
    expect(fetchMock.mock.calls[3]![1]).toMatchObject({ method: 'DELETE' });
  });

  it('encodes an id that would otherwise break the path', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { item: {} }));
    await api.getImageMap('p1', 'a/b c');
    expect(fetchMock.mock.calls[0]![0]).toContain('a%2Fb%20c');
  });

  it('reads the bundled templates from the platform route, not a project one', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { templates: [{ id: 'business' }] }));
    const { templates } = await api.listImageMapTemplates();
    expect(templates).toHaveLength(1);
    // Platform data — no project in the path.
    expect(fetchMock.mock.calls[0]![0]).toContain('/authoring/imagemaps');
    expect(fetchMock.mock.calls[0]![0]).not.toContain('/projects/');
  });

});

describe('entry list scoping', () => {
  it('scopes listEntries to one dataset when a slug is given, and to the project when not', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listEntries('p1');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/entry');

    fetchMock.mockClear();
    await api.listEntries('p1', 'news_de');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/entry?dataset=news_de');
  });

  it('percent-encodes the dataset slug rather than splicing it into the query', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }));
    await api.listEntries('p1', 'a&b=c');
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/entry?dataset=a%26b%3Dc');
  });

  it('countEntries reads the total without materialising any rows', async () => {
    // `limit=1&summary=1` is the point: a delete confirmation needs the COUNT, not 800 bodies.
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [{ id: 'e1' }], total: 831 }));
    expect(await api.countEntries('p1', 'posts')).toBe(831);
    expect(fetchMock.mock.calls[0]![0]).toBe('/projects/p1/content/entry?dataset=posts&limit=1&summary=1');
  });
});

describe('bulk reorder client', () => {
  it('posts the whole batch to the reorder endpoint for pages', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { updated: 2 }));
    const res = await api.reorderContent('p1', 'page', [
      { id: 'a', order: 100 },
      { id: 'b', order: 200 },
    ]);
    expect(res).toEqual({ updated: 2 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/projects/p1/content/page/reorder');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ items: [{ id: 'a', order: 100 }, { id: 'b', order: 200 }] });
  });

  it('carries the dataset for entries, and omits the key entirely for pages', async () => {
    // An entry id is unique only within its dataset, so the server REQUIRES the scope for entries.
    fetchMock.mockResolvedValue(jsonResponse(200, { updated: 1 }));
    await api.reorderContent('p1', 'entry', [{ id: 'n_1', order: 5 }], 'news');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ items: [{ id: 'n_1', order: 5 }], dataset: 'news' });

    fetchMock.mockClear();
    await api.reorderContent('p1', 'page', [{ id: 'a', order: 5 }]);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).not.toHaveProperty('dataset');
  });

  it('surfaces a server rejection rather than reporting a silent success', async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { error: 'page not found: nope' }));
    await expect(api.reorderContent('p1', 'page', [{ id: 'nope', order: 1 }])).rejects.toMatchObject({
      status: 404,
      message: 'page not found: nope',
    });
  });
});

// ------------------------------------------------------------------------------------------------
// PAYMENTS — the client half.
//
// ★ These go through the gated `api.ts` deliberately: the UI flows are Playwright's job, but the
// REQUEST SHAPES are this file's, and a wrong method or path here is a silent feature failure.
// ------------------------------------------------------------------------------------------------
describe('payments api', () => {
  /** The (method, url, body) the client actually sent. */
  const sent = () => {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
  };

  it('reads the gateways a project may bind to', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { gateways: [{ id: 'stripe', name: 'Stripe', credentialFields: [], refunds: false }] }));
    const res = await api.projectPaymentGateways('p1');
    expect(sent()).toMatchObject({ method: 'GET', url: expect.stringContaining('/projects/p1/payment-gateways') });
    expect(res.gateways[0]?.id).toBe('stripe');
  });

  it('reads every gateway definition — an instance admin’s view, a 403 for anyone else', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { gateways: [{ id: 'acme', name: 'Acme', enabled: true, verified: false, builtin: false }] }));
    const res = await api.listGatewayDefinitions();
    expect(sent()).toMatchObject({ method: 'GET', url: expect.stringContaining('/admin/payment-gateways') });
    expect(res.gateways[0]).toMatchObject({ id: 'acme', verified: false });
    fetchMock.mockResolvedValue(jsonResponse(403, { error: 'forbidden' }));
    await expect(api.listGatewayDefinitions()).rejects.toBeInstanceOf(ApiError);
  });

  it('reads the binding and its webhook URL', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { binding: null, webhookUrl: 'https://sw.test/pay/p1/webhook/stripe' }));
    const res = await api.getProjectPayment('p1');
    expect(sent().method).toBe('GET');
    expect(res.webhookUrl).toContain('/webhook/stripe');
  });

  it('★ saves ONE mode, sending only what was typed', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { binding: { gatewayId: 'stripe', mode: 'test', fields: { test: [], live: [] }, missing: [], orphaned: [], complete: true } }));
    await api.putProjectPayment('p1', { gatewayId: 'stripe', mode: 'test', values: { secretKey: 'sk_test_x' } });
    const s = sent();
    expect(s.method).toBe('PUT');
    // An omitted field must stay omitted: the server reads absence as "keep what is stored", so
    // sending a blank for every field would wipe the ones the form could not show.
    expect(s.body).toEqual({ gatewayId: 'stripe', mode: 'test', values: { secretKey: 'sk_test_x' } });
  });

  it('switches mode, and surfaces the server’s refusal with what is missing', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { mode: 'live' }));
    await api.putProjectPaymentMode('p1', 'live', 'stripe');
    // ★ It names the provider: a project may hold several, and switching an unnamed one is a guess.
    expect(sent()).toMatchObject({ method: 'PUT', body: { mode: 'live', gatewayId: 'stripe' } });

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(409, { error: 'the live credentials are incomplete', details: { missing: ['secretKey'] } }));
    await expect(api.putProjectPaymentMode('p1', 'live', 'stripe')).rejects.toBeInstanceOf(ApiError);
  });

  it('★ the dry run posts to the PROJECT path, never a project id in the body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { verified: true, redirectUrl: 'https://provider.test/s/1' }));
    const res = await api.verifyProjectPayment('p1', 'stripe');
    const s = sent();
    expect(s.method).toBe('POST');
    expect(s.url).toContain('/projects/p1/payment/verify');
    // ★ The project is the PATH. It used to travel in the body, where the server trusted it, which
    // let one caller spend another tenant's stored credentials.
    expect(s.body).toEqual({ gatewayId: 'stripe', mode: 'test' });
    expect(res.redirectUrl).toContain('provider.test');
  });

  it('surfaces the provider’s own refusal from a dry run', async () => {
    fetchMock.mockResolvedValue(jsonResponse(422, { verified: false, reason: 'upstream', message: 'No such price' }));
    await expect(api.verifyProjectPayment('p1', 'stripe')).rejects.toBeInstanceOf(ApiError);
  });

  it('★ a refund with no amount sends no amount — the server owns the "everything outstanding" default', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { transaction: { id: 't1' }, refundedMinor: 2000, refunded: '20.00', restocked: false }));
    const res = await api.refundTransaction('p1', 't1');
    const s = sent();
    expect(s.method).toBe('POST');
    expect(s.url).toContain('/projects/p1/transactions/t1/refund');
    // ★ An empty body, not `{ amountMinor: null }` or a client-computed remainder: one place decides
    // what is outstanding, and it is the one holding the row.
    expect(s.body).toEqual({});
    expect(res.refundedMinor).toBe(2000);
  });

  it('sends a partial amount and the restock choice only when they were made', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { transaction: { id: 't1' }, refundedMinor: 750, refunded: '7.50', restocked: true }));
    await api.refundTransaction('p1', 't1', { amountMinor: 750, restock: true });
    expect(sent().body).toEqual({ amountMinor: 750, restock: true });
  });

  it('surfaces the server’s refusal, including what is left to refund', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, { error: 'that is more than the order has left to refund', details: { outstandingMinor: 500, outstanding: '5.00' } }),
    );
    await expect(api.refundTransaction('p1', 't1', { amountMinor: 9999 })).rejects.toBeInstanceOf(ApiError);
  });

  it('lists transactions, passing only the filters that were set', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], total: 0 }));
    await api.listTransactions('p1', { limit: 50, status: 'paid' });
    const { url } = sent();
    expect(url).toContain('limit=50');
    expect(url).toContain('status=paid');
    // An unset filter must not become `offset=undefined` in the query string.
    expect(url).not.toContain('offset');
  });

  it('lists transactions with no filters at all', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], total: 0 }));
    await api.listTransactions('p1');
    expect(sent().url).toMatch(/\/transactions\?$/);
  });

  it('reads one transaction', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { transaction: { id: 't1' } }));
    await api.getTransaction('p1', 't1');
    expect(sent()).toMatchObject({ method: 'GET', url: expect.stringContaining('/transactions/t1') });
  });

  it('reads the undelivered summary, counted per kind', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { notify: 2, receipt: 1, lastError: 'smtp down' }));
    const res = await api.transactionsUndelivered('p1');
    // Two numbers, because a missed notification and a missed receipt are different problems.
    expect(res).toMatchObject({ notify: 2, receipt: 1 });
  });

  it('★ resends ONE kind of mail, named explicitly', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { queued: true }));
    await api.resendOrderMail('p1', 't1', 'receipt');
    // Not "resend the emails" — retrying one must never re-send the other.
    expect(sent()).toMatchObject({ method: 'POST', body: { kind: 'receipt' } });
  });

  it('moves fulfilment, with an optional note', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { transaction: { id: 't1', fulfilment: 'shipped' } }));
    await api.setOrderFulfilment('p1', 't1', 'shipped', 'sent today');
    expect(sent()).toMatchObject({ method: 'PATCH', body: { to: 'shipped', note: 'sent today' } });

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(200, { transaction: { id: 't1' } }));
    await api.setOrderFulfilment('p1', 't1', 'packed');
    // A blank note is omitted rather than sent as '' — the server reads absence as "leave it".
    expect(sent().body).toEqual({ to: 'packed' });
  });
});
