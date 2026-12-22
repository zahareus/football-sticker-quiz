// Takes the metadata out of a photo before it becomes public; the picture itself is copied byte for byte.
//
// JPEG, and PNG or WebP that came under a .jpg name. Allowlist: only what a decoder needs is copied (image data, colour
// profile, animation). Left out: EXIF (GPS, time, device), XMP, IPTC, MPF, texts, thumbnails, unknown blocks, stray
// bytes between blocks, and whatever follows the end of the image (phones append more pictures, video and their own
// tags there). From EXIF only the rotation survives, in a new block that holds nothing else, so the photo stays upright.
//
// A file that ends early is closed after its last whole block (a JPEG scan: where the data ends), so it still shows.
// Refused (throws: such a file must not be published): no image data, a PNG or WebP whose only picture block is cut off
// or damaged (its length cannot be trusted, metadata may be inside), and formats not cleaned here (HEIC, AVIF, GIF, ...).
//
// No Deno APIs here: tests/strip-metadata.test.js runs this file in Node.

const PNG_KEEP = ["IHDR", "PLTE", "IDAT", "tRNS", "iCCP", "sRGB", "gAMA", "cHRM", "cICP", "mDCV", "cLLI", "sBIT", "bKGD", "pHYs",
  "acTL", "fcTL", "fdAT"];
const WEBP_KEEP = ["VP8X", "VP8 ", "VP8L", "ALPH", "ANIM", "ANMF", "ICCP"];

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const codes = (s: string) => [...s].map((c) => c.charCodeAt(0));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const noImage = () => new Error("the photo has no readable image data");

function output(b: Uint8Array) {
  const out = new Uint8Array(b.length + 64); // 64 = room for a rotation block and an end marker
  let size = 0;
  return { put: (part: ArrayLike<number>) => { out.set(part, size); size += part.length; }, done: () => out.subarray(0, size) };
}

// EXIF Orientation (IFD0, tag 0x0112), 1-8; 1 = as is, also when the EXIF cannot be read.
function orientation(exif: Uint8Array): number {
  try {
    const v = view(text(exif, 0, 5) === "Exif\0" ? exif.subarray(6) : exif), le = v.getUint16(0) === 0x4949;
    const ifd = v.getUint32(4, le);
    for (let k = 0, n = v.getUint16(ifd, le); k < n; k++) {
      const at = ifd + 2 + k * 12;
      if (v.getUint16(at, le) !== 0x0112) continue;
      const turn = v.getUint16(at + 8, le);
      return v.getUint16(at + 2, le) === 3 && turn >= 1 && turn <= 8 ? turn : 1;
    }
  } catch { /* out of bounds */ }
  return 1;
}
// 26 bytes of EXIF with one entry, the Orientation: big-endian header, IFD0 at 8, SHORT x 1, no next IFD
const rotation = (turn: number) => [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];

function jpeg(b: Uint8Array) {
  const { put, done } = output(b);
  let picture = false, exif = false;
  put([0xff, 0xd8]);
  for (let i = b.indexOf(0xff, 2); i >= 0; i = b.indexOf(0xff, i)) { // from marker to marker, stray bytes skipped, as decoders do
    while (b[i] === 0xff) i++;
    const m = b[i++];
    if (m === 0xd8 || m === 0xd9) break; // the end, or another image
    const len = (b[i] << 8) | b[i + 1];
    if (!(m >= 0xc0) || (m >= 0xd0 && m <= 0xd7) || len < 2) continue; // not the start of a block: stray bytes too
    if (i + len > b.length) break; // no whole block left
    const seg = b.subarray(i - 2, i + len);
    i += len;

    if (m < 0xe0 || (m === 0xe2 && text(seg, 4, 12) === "ICC_PROFILE\0")) put(seg); // tables, frames, scan headers; colours
    else if (m === 0xe0 && len >= 16 && text(seg, 4, 5) === "JFIF\0") put([0xff, 0xe0, 0, 16, ...seg.subarray(4, 16), 0, 0]); // no thumbnail
    else if (m === 0xee && len >= 14 && text(seg, 4, 5) === "Adobe") put([0xff, 0xee, 0, 14, ...seg.subarray(4, 16)]); // colour transform
    else if (m === 0xe1 && !exif && text(seg, 4, 5) === "Exif\0") {
      exif = true;
      const turn = orientation(seg.subarray(4));
      if (turn > 1) put([0xff, 0xe1, 0, 34, ...codes("Exif\0\0"), ...rotation(turn)]);
    }

    if (m === 0xda) { // the scan runs to the next real marker (FF00 is a data byte, FFD0-FFD7 are restarts) or to the end of the file
      const from = i;
      while ((i = b.indexOf(0xff, i)) >= 0) {
        const x = b[i + 1];
        if (x === 0xff) i++;
        else if (x < 0xc0 || (x >= 0xd0 && x <= 0xd7)) i += 2;
        else break;
      }
      if (i < 0) i = b.length;
      put(b.subarray(from, i));
      picture ||= i > from;
    }
  }
  if (!picture) throw noImage();
  put([0xff, 0xd9]);
  return done();
}

function crc32(data: ArrayLike<number>): number {
  let c = -1;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function png(b: Uint8Array) {
  const { put, done } = output(b), v = view(b);
  const chunk = (type: string, data: number[]) => {
    const body = [...codes(type), ...data], c = crc32(body);
    put([0, 0, 0, data.length, ...body, c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]);
  };
  let picture = false, exif = false;
  put(b.subarray(0, 8));
  for (let i = 8, next = 0; i + 12 <= b.length; i = next) {
    next = i + 12 + v.getUint32(i);
    const type = text(b, i + 4, 4);
    if (type === "IEND" || next > b.length) break;
    if (PNG_KEEP.includes(type)) {
      if (crc32(b.subarray(i + 4, next - 4)) !== v.getUint32(next - 4)) break; // damaged: its length may cover other chunks
      put(b.subarray(i, next));
      picture ||= type === "IDAT";
    } else if (type === "eXIf" && !exif) {
      exif = true;
      const turn = orientation(b.subarray(i + 8, next - 4));
      if (turn > 1) chunk("eXIf", rotation(turn));
    }
  }
  if (!picture) throw noImage();
  chunk("IEND", []);
  return done();
}

function webp(b: Uint8Array) {
  const { put, done } = output(b), v = view(b);
  const end = Math.min(b.length, 8 + v.getUint32(4, true));
  let picture = false, exif = false, turn = 1;
  put(b.subarray(0, 12));
  for (let i = 12, next = 0; i + 8 <= end; i = next + (next % 2)) { // chunks start at even offsets
    next = i + 8 + v.getUint32(i + 4, true);
    const type = text(b, i, 4);
    if (next > end) break;
    if (WEBP_KEEP.includes(type)) {
      put(b.subarray(i, next));
      if (next % 2) put([0]);
      picture ||= type === "VP8 " || type === "VP8L" || type === "ANMF";
    } else if (type === "EXIF" && !exif) {
      exif = true;
      turn = orientation(b.subarray(i + 8, next));
      if (turn > 1) put([...codes("EXIF"), 26, 0, 0, 0, ...rotation(turn)]);
    }
  }
  if (!picture) throw noImage();
  const out = done();
  view(out).setUint32(4, out.length - 8, true);
  if (text(out, 12, 4) === "VP8X") out[20] = (out[20] & ~0x0c) | (turn > 1 ? 0x08 : 0); // the "has EXIF" and "has XMP" flags
  return out;
}

export function stripMetadata(b: Uint8Array) {
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (text(b, 0, 8) === "\x89PNG\r\n\x1a\n") return png(b);
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 4) === "WEBP") return webp(b);
  throw new Error("the photo is not a JPEG, PNG or WebP");
}
