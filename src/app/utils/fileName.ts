import path from 'path';

// The uploader's file name, for display only ("letting-go-of-the-day.m4a").
// Multer decodes multipart file names as latin1; path parts and control
// characters are dropped. Never used to build a storage path.
export const displayFileName = (originalName: string | undefined, fallback: string) => {
  const name = path
    .basename(Buffer.from(originalName ?? '', 'latin1').toString('utf8'))
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 200);
  return name || fallback;
};
