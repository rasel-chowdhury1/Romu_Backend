import fs from "fs";
import path from "path";
import { logger } from "./logger";

const UPLOADS_ROOT = path.join(process.cwd(), "public", "uploads");

// Deletes a stored upload given its public path ("/uploads/profile/x.jpg").
// Anything that resolves outside public/uploads is refused.
export const deleteFile = (relativePath: string) => {
  try {
    if (!relativePath) return;

    const filePath = path.resolve(path.join(process.cwd(), "public", relativePath));
    if (!filePath.startsWith(UPLOADS_ROOT + path.sep)) {
      logger.warn(`Refused to delete a file outside public/uploads: ${relativePath}`);
      return;
    }

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    logger.error(`Failed to delete file ${relativePath}: ${(err as Error).message}`);
  }
};
