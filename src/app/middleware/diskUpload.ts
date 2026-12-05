import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Request, RequestHandler } from 'express';
import multer from 'multer';

export const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'romu-uploads');
const TMP_SUFFIX = '.upload';

// Temp files of each request, known from the moment they are created.
// multer only sets req.file once a file has fully arrived, and it doesn't
// remove a partial file when the client aborts (cancel, dropped connection,
// 408), so cleanup can't rely on req.file.
const tempFiles = new WeakMap<Request, { path: string; out: fs.WriteStream }[]>();

// multer's diskStorage, but it keeps the write stream so an aborted upload's
// file can be closed and removed.
const tempStorage: multer.StorageEngine = {
  _handleFile(req, file, cb) {
    fs.mkdir(UPLOAD_TMP_DIR, { recursive: true }, (mkdirErr) => {
      if (mkdirErr) return cb(mkdirErr);
      // Random name: the client's file name never touches the filesystem.
      const filename = `${crypto.randomUUID()}${TMP_SUFFIX}`;
      const filePath = path.join(UPLOAD_TMP_DIR, filename);
      const out = fs.createWriteStream(filePath);
      const list = tempFiles.get(req as Request) ?? [];
      list.push({ path: filePath, out });
      tempFiles.set(req as Request, list);

      let done = false;
      const finish = (err: Error | null, info?: Partial<Express.Multer.File>) => {
        if (done) return;
        done = true;
        if (err) cb(err);
        else cb(null, info);
      };
      out.once('error', (err) => finish(err));
      out.once('finish', () =>
        finish(null, { destination: UPLOAD_TMP_DIR, filename, path: filePath, size: out.bytesWritten }),
      );
      file.stream.pipe(out);
    });
  },
  _removeFile(_req, file, cb) {
    fs.rm(file.path, { force: true }, (err) => cb(err));
  },
};

// Closes the request's temp files (if still being written) and deletes them.
const removeTempFiles = (req: Request) => {
  const list = tempFiles.get(req);
  if (!list) return;
  tempFiles.delete(req);
  for (const { path: filePath, out } of list) {
    const rm = () => fs.rm(filePath, { force: true }, () => undefined);
    if (out.closed) rm();
    else {
      out.once('close', rm);
      out.destroy();
    }
  }
};

// Streams one large upload (audio) to a temp file instead of memory
// (req.file.path). The temp file is deleted when the response ends, in every
// case: success, validation error, crash, size limit (413) or client abort.
const diskUpload = (field: string, maxBytes: number): RequestHandler => {
  const upload = multer({
    storage: tempStorage,
    limits: { fileSize: maxBytes, files: 1, fields: 10 },
  }).single(field);

  return (req, res, next) => {
    const cleanup = () => removeTempFiles(req);
    res.once('finish', cleanup);
    res.once('close', cleanup);
    upload(req, res, next);
  };
};

// Safety net, run at startup: removes temp uploads older than `maxAgeMs`
// (an upload is cut off after 5 minutes, so these are leftovers, e.g. from a
// crash). Returns how many were removed.
export const sweepUploadTmpDir = async (maxAgeMs = 60 * 60 * 1000, now = Date.now()): Promise<number> => {
  let names: string[];
  try {
    names = await fs.promises.readdir(UPLOAD_TMP_DIR);
  } catch {
    return 0; // no directory yet
  }
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith(TMP_SUFFIX)) continue;
    const filePath = path.join(UPLOAD_TMP_DIR, name);
    try {
      const { mtimeMs } = await fs.promises.stat(filePath);
      if (now - mtimeMs < maxAgeMs) continue;
      await fs.promises.rm(filePath, { force: true });
      removed += 1;
    } catch {
      // gone already or in use: try again next start
    }
  }
  return removed;
};

export default diskUpload;
