import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const maxSlideBytes = 16 * 1024 * 1024;

const unsafe = /<script\b|<foreignObject\b|\b(?:xlink:)?href=["'](?!#|data:image\/png;base64,)/i;
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function vectorPage(markup) {
  const box = /<svg\b[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(markup);
  if (!box || unsafe.test(markup)) return null;
  const size = box.slice(1).map(Number);
  if (!size.every(value => Number.isFinite(value) && value > 0)) return null;
  // Older Poppler/Cairo exports can collapse Type 3 glyph masks to a few
  // opaque SVG rectangles. Modern exports preserve their original PNG masks.
  const unsafeBitmap = [...markup.matchAll(/<symbol\b[^>]*>([\s\S]*?)<\/symbol>/gi)]
    .some(match => /<g\b[^>]*>\s*<rect\b/i.test(match[1]));
  return { size, unsafeBitmap };
}

export async function exportPage(tool, folder, page) {
  const index = String(page);
  const pageArgs = ['-f', index, '-l', index];
  const name = index + '.svg';
  let vector;
  let size;
  try {
    await tool('pdftocairo', ['-svg', ...pageArgs, 'deck.pdf', name], folder);
    vector = await readFile(join(folder, name));
  } catch (vectorError) {
    const { stdout } = await tool('pdftotext', [...pageArgs, '-bbox', 'deck.pdf', '-'], folder)
      .catch(() => { throw vectorError; });
    const box = /<page\s+width="([\d.]+)"\s+height="([\d.]+)"/.exec(stdout);
    size = box?.slice(1).map(Number);
    if (!size?.every(value => Number.isFinite(value) && value > 0)) throw vectorError;
  }
  if (vector) {
    const info = vectorPage(vector.toString('utf8'));
    if (!info) throw new Error('The vector export of page ' + page + ' is invalid.');
    size = info.size;
    if (!info.unsafeBitmap && vector.length <= maxSlideBytes) return { bytes: vector, size };
  }

  // Render the same compiled page at 300 dpi if Cairo fails to emit SVG,
  // the vector is too large, or an older build mishandles bitmap glyphs.
  const prefix = 'raster-' + index;
  await tool('pdftocairo', ['-png', '-singlefile', '-r', '300', ...pageArgs, 'deck.pdf', prefix], folder);
  const png = await readFile(join(folder, prefix + '.png'));
  if (!png.subarray(0, pngHeader.length).equals(pngHeader)) {
    throw new Error('The bitmap-safe export of page ' + page + ' is invalid.');
  }
  const [width, height] = size;
  const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + 'pt" height="' +
    height + 'pt" viewBox="0 0 ' + width + ' ' + height + '"><image width="' + width + '" height="' + height +
    '" href="data:image/png;base64,' + png.toString('base64') + '"/></svg>');
  if (bytes.length > maxSlideBytes) throw new Error('The bitmap-safe export of page ' + page + ' is too large.');
  return { bytes, size };
}
