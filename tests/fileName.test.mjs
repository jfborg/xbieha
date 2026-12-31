import test from 'node:test';
import assert from 'node:assert/strict';
import { fileName } from '../src/fileName.ts';

test('export filenames retain Arabic, Greek and accented letters with NFC normalization', () => {
  assert.equal(fileName('صيف ٢٠٢٦', 'image'), 'صيف-٢٠٢٦');
  assert.equal(fileName('Ġurnata sabiħa', 'image'), 'Ġurnata-sabiħa');
  assert.equal(fileName('Καλοκαίρι', 'image'), 'Καλοκαίρι');
  assert.equal(fileName('Cafe\u0301', 'image'), 'Café');
});
test('export filenames keep Hindi, Thai and other vowel or tone marks', () => {
  for (const name of ['हिन्दी', 'ภาพที่บ้าน', 'தமிழ்', 'বাংলা']) assert.equal(fileName(name, 'image'), name.normalize('NFC'));
  assert.equal(fileName('हिन्दी फोटो', 'image'), 'हिन्दी-फोटो'.normalize('NFC'));
});
test('emoji selectors and stray marks never survive on their own', () => {
  assert.equal(fileName('❤️', 'image'), 'image'); assert.equal(fileName('\u0301', 'image'), 'image');
  assert.equal(fileName('Trip ❤️ 1️⃣', 'image'), 'Trip-1');
  assert.ok(fileName('a' + '𠀀'.repeat(50), 'image').isWellFormed());
});
test('the recovery page uses the same filename rule', async () => {
  const { readFile } = await import('node:fs/promises');
  const rule = text => text.slice(text.indexOf(".normalize('NFC')"), text.indexOf(' || ', text.indexOf(".normalize('NFC')")));
  assert.equal(rule(await readFile(new URL('../public/recover/recover.js', import.meta.url), 'utf8')), rule(await readFile(new URL('../src/fileName.ts', import.meta.url), 'utf8')));
});
test('export filenames trim and collapse spaces while retaining underscores and hyphens', () => {
  assert.equal(fileName('  Summer   by the_sea-2026  ', 'image'), 'Summer-by-the_sea-2026');
});
test('export filenames remove path separators, quotes, emoji, dots and unsafe controls', () => {
  assert.equal(fileName('a/\\b:"<>|?*\u0000😀.jpg.', 'image'), 'abjpg');
  assert.equal(fileName('../Summer "trip" 📷', 'image'), 'Summer-trip');
});
test('empty or entirely unsafe names use the caller’s fallback', () => {
  for (const name of ['', '   ', '../😀']) assert.equal(fileName(name, 'xbieha-image'), 'xbieha-image');
  assert.equal(fileName('', 'My movie'), 'My movie');
});
test('export filenames are capped at seventy characters', () => {
  assert.equal(fileName('é'.repeat(80), 'image'), 'é'.repeat(70));
});
