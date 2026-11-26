// Identify an image by its first bytes (magic numbers), not by the declared
// mimetype or file name, which the client controls.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (buf: Buffer, signature: number[]) =>
  buf.length >= signature.length && signature.every((byte, i) => buf[i] === byte);

export const detectImageType = (buf: Buffer): 'png' | 'jpeg' | null => {
  if (startsWith(buf, PNG_SIGNATURE)) return 'png';
  if (startsWith(buf, JPEG_SIGNATURE)) return 'jpeg';
  return null;
};
