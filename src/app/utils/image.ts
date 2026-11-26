import sharp from 'sharp';
import { detectImageType } from './imageType';
import { looksLikeSvg, sanitizeSvg, InvalidSvgError } from './svgSanitizer';

export class InvalidImageError extends Error {}

// Displayed size: EXIF orientations 5–8 swap width and height.
export const readImageSize = async (buf: Buffer) => {
  try {
    const meta = await sharp(buf).metadata();
    const [width, height] =
      (meta.orientation ?? 1) >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
    if (!width || !height) throw new Error('no size');
    return { width, height };
  } catch {
    throw new InvalidImageError('The image could not be read');
  }
};

// Meditation cover: JPG/PNG, at least 1200×1500, centre-cropped to 4:5 and
// stored as a 1200×1500 JPEG without metadata.
export const COVER_MIN = { width: 1200, height: 1500 } as const;

export const processCover = async (buf: Buffer) => {
  if (!detectImageType(buf)) throw new InvalidImageError('The cover must be a JPG or PNG image');
  const { width, height } = await readImageSize(buf);
  if (width < COVER_MIN.width || height < COVER_MIN.height) {
    throw new InvalidImageError(
      `The cover must be at least ${COVER_MIN.width}×${COVER_MIN.height} (this one is ${width}×${height})`,
    );
  }

  const body = await sharp(buf)
    .rotate()
    .resize(COVER_MIN.width, COVER_MIN.height, { fit: 'cover', position: 'centre' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();

  return { body, extension: 'jpg', contentType: 'image/jpeg' };
};

// Breathing and category icons: SVG (sanitized) or PNG, square, PNG at
// least 96 px. PNGs keep transparency; larger ones are scaled to 512 px.
export const ICON_MIN_PX = 96;
const ICON_MAX_PX = 512;

export const processIcon = async (buf: Buffer) => {
  if (looksLikeSvg(buf)) {
    try {
      const { svg } = sanitizeSvg(buf);
      return { body: Buffer.from(svg, 'utf8'), extension: 'svg', contentType: 'image/svg+xml' };
    } catch (err) {
      if (err instanceof InvalidSvgError) throw new InvalidImageError(err.message);
      throw err;
    }
  }

  if (detectImageType(buf) !== 'png') throw new InvalidImageError('The icon must be an SVG or PNG image');

  const { width, height } = await readImageSize(buf);
  if (width !== height) throw new InvalidImageError(`The icon must be square (this one is ${width}×${height})`);
  if (width < ICON_MIN_PX) {
    throw new InvalidImageError(`The icon must be at least ${ICON_MIN_PX}×${ICON_MIN_PX}`);
  }

  const body = await sharp(buf)
    .rotate()
    .resize(Math.min(width, ICON_MAX_PX), Math.min(height, ICON_MAX_PX))
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { body, extension: 'png', contentType: 'image/png' };
};
