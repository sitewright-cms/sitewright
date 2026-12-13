import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import {
  aiProvenanceXmp,
  declaredAiSourceType,
  generateThumbnail,
  markAiGenerated,
  storeOriginal,
  transformImage,
} from '../src/index.js';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

async function png(width = 96, height = 64): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#3a7' } }).png().toBuffer();
}

async function xmpOf(buf: Buffer): Promise<Buffer | undefined> {
  return (await sharp(buf).metadata()).xmp;
}

/** Camera-style XMP that names a person and a place: the kind of metadata a re-encode must keep dropping. */
const PERSONAL_XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="Jane Private" ' +
  'xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="52,31.0N"/></rdf:RDF></x:xmpmeta>';

describe('AI provenance (IPTC DigitalSourceType in XMP)', () => {
  it('reads the declared source type in element and attribute form, and nothing else', () => {
    expect(declaredAiSourceType(aiProvenanceXmp())).toBe('trainedAlgorithmicMedia');
    expect(declaredAiSourceType(aiProvenanceXmp('compositeWithTrainedAlgorithmicMedia'))).toBe(
      'compositeWithTrainedAlgorithmicMedia',
    );
    const attr = '<rdf:Description Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>';
    expect(declaredAiSourceType(attr)).toBe('trainedAlgorithmicMedia');
    // A camera photo's source type is a declaration too — but not an AI one.
    expect(declaredAiSourceType(aiProvenanceXmp().replace('trainedAlgorithmicMedia', 'digitalCapture'))).toBeNull();
    expect(declaredAiSourceType(PERSONAL_XMP)).toBeNull();
    expect(declaredAiSourceType(undefined)).toBeNull();
  });

  it('marks a generated image in its own format and keeps nothing else', async () => {
    const tagged = await sharp(await png()).withXmp(PERSONAL_XMP).png().toBuffer();
    const { buffer, format } = await markAiGenerated(tagged);
    expect(format).toBe('png');
    const xmp = (await xmpOf(buffer))!.toString();
    expect(declaredAiSourceType(xmp)).toBe('trainedAlgorithmicMedia');
    expect(xmp).not.toContain('Jane Private');

    const jpeg = await sharp(await png()).jpeg().toBuffer();
    const marked = await markAiGenerated(jpeg);
    expect(marked.format).toBe('jpeg');
    expect(declaredAiSourceType(await xmpOf(marked.buffer))).toBe('trainedAlgorithmicMedia');
  });

  it('carries the marker into every thumbnail format of a marked original', async () => {
    const { buffer } = await markAiGenerated(await png(400, 300));
    for (const format of ['webp', 'avif'] as const) {
      const thumb = await generateThumbnail(buffer, { width: 200, format });
      expect(declaredAiSourceType(await xmpOf(thumb.buffer)), format).toBe('trainedAlgorithmicMedia');
    }
  });

  it('★ writes NO metadata into a thumbnail of an ordinary photo (the privacy default holds)', async () => {
    const photo = await sharp(await png(400, 300)).withXmp(PERSONAL_XMP).jpeg().toBuffer();
    expect((await xmpOf(photo))?.toString()).toContain('Jane Private'); // presence guard: the source HAS it
    const thumb = await generateThumbnail(photo, { width: 200, format: 'webp' });
    expect(await xmpOf(thumb.buffer)).toBeUndefined();
  });

  it('keeps the marker when a cap re-encodes the stored original, and when a transform crops it', async () => {
    const { buffer } = await markAiGenerated(await png(800, 600));
    const dir = await mkdtemp(join(tmpdir(), 'sw-provenance-'));
    dirs.push(dir);
    const input = join(dir, 'upload.png');
    await writeFile(input, buffer);
    const stored = await storeOriginal(input, dir, { storedName: 'gen.png', cap: 400 });
    expect(stored.format).toBe('webp'); // the cap re-encoded it: the path under test
    expect(declaredAiSourceType(await xmpOf(await readFile(join(dir, stored.storedName))))).toBe('trainedAlgorithmicMedia');

    const cropped = await transformImage(buffer, { crop: { left: 0, top: 0, width: 300, height: 200 } });
    expect(declaredAiSourceType(await xmpOf(cropped.buffer))).toBe('trainedAlgorithmicMedia');
  });
});
