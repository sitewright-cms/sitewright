import { describe, it, expect } from 'vitest';
import { ownMediaRequest, ownMediaResult } from '../src/http/own-media.js';

const ORIGINS = ['https://cms.example.test', 'https://edit.example.test:8443'];

describe('ownMediaRequest — which import URLs are this instance’s own media', () => {
  it('reads a flat media URL of a platform origin as its ORIGINAL, named without the asset id', () => {
    expect(ownMediaRequest('https://cms.example.test/media/plumbers/A4oqjO-hero-copper-piping.jpg', ORIGINS)).toEqual({
      path: '/media/plumbers/A4oqjO-hero-copper-piping.jpg?size=original',
      filename: 'hero-copper-piping.jpg',
      stored: { slug: 'plumbers', assetId: 'A4oqjO', file: 'hero-copper-piping.jpg' },
    });
  });

  it('keeps a size the URL asks for, and every other query parameter', () => {
    expect(ownMediaRequest('https://cms.example.test/media/plumbers/A4oqjO-a.jpg?size=md&format=avif', ORIGINS)?.path).toBe(
      '/media/plumbers/A4oqjO-a.jpg?size=md&format=avif',
    );
  });

  it('matches an additional origin on its own port, and the default port written out', () => {
    expect(ownMediaRequest('https://edit.example.test:8443/media/p/A4oqjO-a.png', ORIGINS)).not.toBeNull();
    expect(ownMediaRequest('https://cms.example.test:443/media/p/A4oqjO-a.png', ORIGINS)).not.toBeNull();
    expect(ownMediaRequest('https://CMS.Example.Test/media/p/A4oqjO-a.png', ORIGINS)).not.toBeNull();
  });

  it('keeps a legacy nested name whole (no flat id to drop) and decodes it', () => {
    expect(
      ownMediaRequest('https://cms.example.test/media/p/0b7e3c1a-5f7e-4c51-9a55-1f1a2d3c4b5e/Team%20photo.jpg', ORIGINS)?.filename,
    ).toBe('Team photo.jpg');
    // A hyphen that does not follow a short asset id is part of the name, and a nested name is never cut.
    expect(ownMediaRequest('https://cms.example.test/media/p/x/my-logo.svg', ORIGINS)?.filename).toBe('my-logo.svg');
    expect(ownMediaRequest('https://cms.example.test/media/p/x/screen-shot.png', ORIGINS)?.filename).toBe('screen-shot.png');
  });

  it('names the stored file an ORIGINAL is read from, so its size can be checked before it is read', () => {
    const at = (path: string) => ownMediaRequest(`https://cms.example.test${path}`, ORIGINS)?.stored;
    expect(at('/media/plumbers/A4oqjO-hero.jpg')).toEqual({ slug: 'plumbers', assetId: 'A4oqjO', file: 'hero.jpg' });
    expect(at('/media/p/0b7e3c1a-5f7e-4c51-9a55-1f1a2d3c4b5e/Team%20photo.jpg')).toEqual({
      slug: 'p',
      assetId: '0b7e3c1a-5f7e-4c51-9a55-1f1a2d3c4b5e',
      file: 'Team photo.jpg',
    });
    expect(at('/media/p/0b7e3c1a-5f7e-4c51-9a55-1f1a2d3c4b5e/file/brochure.pdf')).toEqual({
      slug: 'p',
      assetId: '0b7e3c1a-5f7e-4c51-9a55-1f1a2d3c4b5e',
      file: 'brochure.pdf',
    });
    // A thumbnail is smaller than its original: no stored file to hold it to. Nor an ambiguous size.
    expect(at('/media/p/A4oqjO-hero.jpg?size=md')).toBeUndefined();
    expect(at('/media/p/A4oqjO-hero.jpg?size=original&size=xl')).toBeUndefined();
    expect(at('/media/p/A4oqjO-hero.jpg?size=original')).toEqual({ slug: 'p', assetId: 'A4oqjO', file: 'hero.jpg' });
    // No shape the public routes serve: nothing to stat, and the route answers 404.
    expect(at('/media/p/not-a-short-id.jpg')).toBeUndefined();
    expect(at('/media/p/a/b/c')).toBeUndefined();
  });

  it('treats an equivalent spelling of an own URL as the same URL', () => {
    // Credentials mean nothing to the in-process read; a backslash is a slash to the URL parser.
    expect(ownMediaRequest('https://user:pw@cms.example.test/media/p/A4oqjO-a.jpg', ORIGINS)?.path).toBe('/media/p/A4oqjO-a.jpg?size=original');
    expect(ownMediaRequest('https://cms.example.test\\media\\p\\A4oqjO-a.jpg', ORIGINS)?.path).toBe('/media/p/A4oqjO-a.jpg?size=original');
  });

  it('is null for any other host — those go through the guarded network fetch', () => {
    expect(ownMediaRequest('https://cdn.example.com/media/p/A4oqjO-a.jpg', ORIGINS)).toBeNull();
    expect(ownMediaRequest('https://edit.example.test/media/p/A4oqjO-a.jpg', ORIGINS)).toBeNull(); // wrong port
    expect(ownMediaRequest('http://cms.example.test/media/p/A4oqjO-a.jpg', ORIGINS)).toBeNull(); // wrong scheme
    expect(ownMediaRequest('https://cms.example.test/media/p/A4oqjO-a.jpg', [])).toBeNull(); // no origin configured
  });

  it('is null for every path that is not a public media file of the instance', () => {
    for (const path of [
      '/projects/p1/media/A4oqjO',
      '/media/p',
      '/media/p/',
      '/media//A4oqjO-a.jpg',
      '/api/media/p/A4oqjO-a.jpg',
      // Dot segments are resolved by the URL parser before the prefix is judged.
      '/media/../projects/p1/export',
      '/media/%2e%2e/auth/me',
    ]) {
      expect(ownMediaRequest(`https://cms.example.test${path}`, ORIGINS), path).toBeNull();
    }
    expect(ownMediaRequest('not a url', ORIGINS)).toBeNull();
    expect(ownMediaRequest('https://cms.example.test/media/p/%E0%A4%A', ORIGINS)).toBeNull(); // undecodable name
  });
});

describe('ownMediaResult — the in-process answer in the network fetcher’s terms', () => {
  const answer = (statusCode: number, body: string, type?: string) => ({
    statusCode,
    headers: type ? { 'content-type': type } : {},
    rawPayload: Buffer.from(body),
  });

  it('passes the bytes and the bare, lower-cased media type of a 200', () => {
    const r = ownMediaResult(answer(200, 'abc', 'Image/JPEG; charset=binary'), 10);
    expect(r).toMatchObject({ ok: true, status: 200, contentType: 'image/jpeg' });
    expect(r.ok && Buffer.from(r.bytes).toString()).toBe('abc');
    // A view of the answer, not a copy: a 200MB video must not be held twice more.
    const body = Buffer.from('xyz');
    const v = ownMediaResult({ statusCode: 200, headers: {}, rawPayload: body }, 10);
    expect(v.ok && v.bytes.buffer === body.buffer && v.bytes.byteOffset === body.byteOffset).toBe(true);
    expect(ownMediaResult(answer(200, 'abc'), 10)).toMatchObject({ ok: true, contentType: 'application/octet-stream' });
  });

  it('reports any other status as the download failure it is', () => {
    expect(ownMediaResult(answer(404, '{"error":"not found"}', 'application/json'), 10)).toEqual({ ok: false, reason: 'status', status: 404 });
    expect(ownMediaResult(answer(503, ''), 10)).toEqual({ ok: false, reason: 'status', status: 503 });
  });

  it('holds the answer to the same byte cap as a fetched file', () => {
    expect(ownMediaResult(answer(200, 'abcd', 'image/png'), 3)).toEqual({ ok: false, reason: 'oversize' });
    expect(ownMediaResult(answer(200, 'abc', 'image/png'), 3).ok).toBe(true);
  });
});
