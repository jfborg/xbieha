type Segment = { start: number; end: number; name?: string };
export type MetadataReport = { supported: boolean; labels: string[] };
const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));

// Structural container parsing, not a substring search through compressed pixels.
// This reports containers, not the validity/authenticity of any credential.
function segments(bytes: Uint8Array): { format: 'png' | 'jpeg' | 'webp' | 'unknown'; parts: Segment[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts: Segment[] = [];
  if (bytes.length >= 8 && bytes[0] === 137 && ascii(bytes, 1, 3) === 'PNG') {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset), type = ascii(bytes, offset + 4, 4), end = offset + length + 12;
      if (end > bytes.length) throw new Error('Incomplete PNG image.');
      const names: Record<string, string> = { eXIf: 'EXIF (may include location/device details)', tEXt: 'Text metadata', iTXt: 'Text / XMP metadata', zTXt: 'Compressed text metadata', caBX: 'Content Credentials container' };
      parts.push({ start: offset, end, name: names[type] }); offset = end;
      if (type === 'IEND') return { format: 'png', parts };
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
      if (marker === 0xda || marker === 0xd9) return { format: 'jpeg', parts };
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) throw new Error('Incomplete JPEG image.');
      const length = view.getUint16(offset), end = offset + length;
      if (length < 2 || end > bytes.length) throw new Error('Incomplete JPEG image.');
      let name: string | undefined;
      if (marker === 0xe1) name = ascii(bytes, offset + 2, 4) === 'Exif' ? 'EXIF (may include location/device details)' : 'XMP / application metadata';
      else if (marker === 0xeb) name = 'JUMBF / Content Credentials container';
      else if (marker === 0xed) name = 'IPTC / application metadata';
      else if (marker === 0xfe) name = 'Comment metadata';
      else if (marker >= 0xe3 && marker <= 0xef) name = 'Application metadata';
      parts.push({ start, end, name }); offset = end;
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
    return { format: 'webp', parts };
  }
  return { format: 'unknown', parts };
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
