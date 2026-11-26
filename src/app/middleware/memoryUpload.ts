import multer from 'multer';

// Keeps one uploaded file in memory (req.file.buffer) so it can be checked
// and processed before anything is stored. Use with storage/saveMedia.
const memoryUpload = (field: string, maxBytes: number) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1 },
  }).single(field);

export default memoryUpload;
