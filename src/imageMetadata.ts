type Segment = { start: number; end: number; name?: string };
export type MetadataReport = { supported: boolean; labels: string[] };
const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));

// Structural container parsing, not a substring search through compressed pixels.
// This reports containers, not the validity/authenticity of any credential.
function segments(bytes: Uint8Array, complete = false): { format: 'png' | 'jpeg' | 'webp' | 'unknown'; parts: Segment[]; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts: Segment[] = [];
  if (bytes.length >= 8 && bytes[0] === 137 && ascii(bytes, 1, 3) === 'PNG') {
    if (complete && ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) throw new Error('Invalid PNG image.');
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset), type = ascii(bytes, offset + 4, 4), end = offset + length + 12;
      if (end > bytes.length) throw new Error('Incomplete PNG image.');
      const names: Record<string, string> = { eXIf: 'EXIF (may include location/device details)', tEXt: 'Text metadata', iTXt: 'Text / XMP metadata', zTXt: 'Compressed text metadata', caBX: 'Content Credentials container', tIME: 'Image timestamp' };
      parts.push({ start: offset, end, name: names[type] }); offset = end;
      if (type === 'IEND') { if (complete && length !== 0) throw new Error('Invalid PNG image.'); return { format: 'png', parts, end }; }
    }
    throw new Error('Incomplete PNG image.');
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset < bytes.length) {
      const start = offset;
      if (bytes[offset++] !== 255) throw new Error('Invalid JPEG image.');
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || (marker === 0xda && !complete)) return { format: 'jpeg', parts, end: offset };
      if (marker === undefined || marker === 0x00) throw new Error('Incomplete JPEG image.');
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) throw new Error('Incomplete JPEG image.');
      const length = view.getUint16(offset), end = offset + length;
      if (length < 2 || end > bytes.length) throw new Error('Incomplete JPEG image.');
      let name: string | undefined;
      if (marker === 0xe0 && ascii(bytes, offset + 2, 5) === 'JFIF\0') { /* Keep the image density/colour convention. */ }
      else if (marker === 0xe2 && ascii(bytes, offset + 2, 12) === 'ICC_PROFILE\0') { /* Keep display colour information. */ }
      else if (marker === 0xee && ascii(bytes, offset + 2, 5) === 'Adobe') { /* Keep the JPEG colour transform. */ }
      else if (marker === 0xe1) name = ascii(bytes, offset + 2, 4) === 'Exif' ? 'EXIF (may include location/device details)' : 'XMP / application metadata';
      else if (marker === 0xeb) name = 'JUMBF / Content Credentials container';
      else if (marker === 0xed) name = 'IPTC / application metadata';
      else if (marker === 0xfe) name = 'Comment metadata';
      else if (marker >= 0xe0 && marker <= 0xef) name = 'Application metadata';
      parts.push({ start, end, name }); offset = end;
      if (marker === 0xda) {
        // Skip compressed scan bytes, including stuffed FF bytes and restart
        // markers. Progressive images can have metadata between later scans.
        while (offset < bytes.length) {
          if (bytes[offset] !== 255) { offset++; continue; }
          const scanEnd = offset++;
          while (bytes[offset] === 255) offset++;
          const next = bytes[offset];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { offset++; continue; }
          offset = scanEnd; break;
        }
      }
    }
    throw new Error('Incomplete JPEG image.');
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const limit = view.getUint32(4, true) + 8;
    if (limit > bytes.length) throw new Error('Incomplete WebP image.');
    let offset = 12;
    while (offset + 8 <= limit) {
      const type = ascii(bytes, offset, 4), length = view.getUint32(offset + 4, true), end = offset + 8 + length + (length % 2);
      if (end > limit) throw new Error('Incomplete WebP image.');
      const names: Record<string, string> = { EXIF: 'EXIF (may include location/device details)', 'XMP ': 'XMP metadata', C2PA: 'Content Credentials container' };
      parts.push({ start: offset, end, name: names[type] }); offset = end;
    }
    if (offset !== limit) throw new Error('Incomplete WebP image.');
    return { format: 'webp', parts, end: limit };
  }
  return { format: 'unknown', parts, end: bytes.length };
}

export function inspectImageMetadata(bytes: Uint8Array): MetadataReport {
  const parsed = segments(bytes);
  return { supported: parsed.format !== 'unknown', labels: [...new Set(parsed.parts.flatMap(part => part.name ? [part.name] : []))] };
}

// Use only on freshly rendered PNG/JPEG exports. Orientation is already applied
// by the image decoder. No input EXIF, XMP, comments or manifests are copied.
export function verifyCleanExport(bytes: Uint8Array) {
  const parsed = segments(bytes);
  if (parsed.format !== 'png' && parsed.format !== 'jpeg') throw new Error('Choose PNG or JPEG for a fresh image export.');
  if (parsed.parts.some(part => part.name)) throw new Error('The export unexpectedly contains embedded metadata. Try the other format.');
  return bytes;
}

// Only for freshly rendered PNG/JPEG: their pixels already have orientation
// applied. Safari/ImageIO can add new EXIF/text metadata during canvas encoding.
// Remove complete metadata containers losslessly, retaining compressed pixels
// and display colour information, then re-check rather than bypass the guard.
export function cleanImageExport(bytes: Uint8Array) {
  const parsed = segments(bytes, true);
  if (parsed.format !== 'png' && parsed.format !== 'jpeg') throw new Error('Choose PNG or JPEG for a fresh image export.');
  const removed = parsed.parts.filter(part => part.name);
  const cleaned = new Uint8Array(parsed.end - removed.reduce((size, part) => size + part.end - part.start, 0));
  let source = 0, target = 0;
  for (const part of removed) {
    cleaned.set(bytes.subarray(source, part.start), target);
    target += part.start - source; source = part.end;
  }
  cleaned.set(bytes.subarray(source, parsed.end), target);
  if (segments(cleaned, true).parts.some(part => part.name)) throw new Error('Could not clean the image metadata. Your working photo is unchanged.');
  verifyCleanExport(cleaned);
  return cleaned;
}
