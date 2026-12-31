// Shared by image, backup, slideshow and video exports. Keeps letters, digits and
// the vowel/tone marks attached to them in any script (Hindi and Thai need them),
// and drops characters that are unsafe on Windows/macOS/iOS file systems.
// public/recover/recover.js mirrors this rule.
export function fileName(name: string, fallback: string) {
  return name.normalize('NFC').replace(/[\uFE00-\uFE0F]|[^\p{L}\p{N}\p{Mn}\p{Mc} _-]/gu, '').replace(/(^|[ _-])[\p{Mn}\p{Mc}]+/gu, '$1').trim().replace(/\s+/g, '-').slice(0, 70).replace(/[\uD800-\uDBFF]$/, '') || fallback;
}
