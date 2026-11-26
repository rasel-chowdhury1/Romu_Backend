import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { RequestHandler } from 'express';
import multer from 'multer';

export const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'romu-uploads');

// Streams one large upload (audio) to a temp file instead of memory
// (req.file.path). The temp file is deleted when the response ends, in every
// case: success, validation error, crash or client abort. Multer itself
// removes it if the size limit is hit mid-upload.
const diskUpload = (field: string, maxBytes: number): RequestHandler => {
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdir(UPLOAD_TMP_DIR, { recursive: true }, (err) => cb(err, UPLOAD_TMP_DIR));
      },
      // Random name: the client's file name never touches the filesystem.
      filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: { fileSize: maxBytes, files: 1, fields: 10 },
  }).single(field);

  return (req, res, next) => {
    const cleanup = () => {
      const filePath = req.file?.path;
      if (filePath) fs.rm(filePath, { force: true }, () => undefined);
    };
    res.once('finish', cleanup);
    res.once('close', cleanup);
    upload(req, res, next);
  };
};

export default diskUpload;
