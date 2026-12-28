import fs from 'fs';
import path from 'path';
import os from 'os';
import { getPool, queryOne } from './db.js';
import { logger } from './logger.js';

// ── Media file persistence ────────────────────────────────────────────────────
// Uploaded files are stored on disk AND as base64 in PostgreSQL.
// On send, if the disk file is missing (e.g. after a fresh deploy or in a
// different container), the file is restored from the database transparently.
// This ensures media survives redeploys and multi-process environments.

function guessMimeType(filePath: string, declared?: string): string {
  if (declared && declared !== 'application/octet-stream') return declared;
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif',  '.webp': 'image/webp',
    '.mp4': 'video/mp4',  '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska', '.3gp': 'video/3gpp',
    '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
    '.wav': 'audio/wav',  '.m4a': 'audio/mp4',  '.webm': 'audio/webm',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return map[ext] ?? 'application/octet-stream';
}

export async function persistUploadedFiles(
  files: Express.Multer.File[],
  tenantId: number,
): Promise<void> {
  for (const file of files) {
    const relativePath = `uploads/${file.filename}`;
    try {
      const data = fs.readFileSync(file.path).toString('base64');
      const mimeType = guessMimeType(file.path, file.mimetype);
      await getPool().query(
        `INSERT INTO media_files (path, tenant_id, data, mime_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (path) DO UPDATE SET data = $3, mime_type = $4, updated_at = NOW()`,
        [relativePath, tenantId, data, mimeType],
      );
      logger.debug({ path: relativePath }, 'Media persisted to DB');
    } catch (err) {
      logger.warn({ err, path: relativePath }, 'Failed to persist media file to DB — disk copy still available');
    }
  }
}

export async function resolveMediaPath(inputPath: string): Promise<string | null> {
  // Normalize to relative path for DB lookup — the scheduler resolves paths to
  // absolute before calling sendMediaMessage, but we store relative in the DB.
  const cwd = process.cwd();
  const relativePath = path.isAbsolute(inputPath)
    ? path.relative(cwd, inputPath)
    : inputPath;

  const absPath = path.resolve(cwd, relativePath);

  if (fs.existsSync(absPath)) return absPath;

  const row = await queryOne<{ data: string; mime_type: string }>(
    'SELECT data, mime_type FROM media_files WHERE path = $1',
    [relativePath],
  );
  if (!row) {
    logger.warn({ path: relativePath }, 'Block media not found on disk or in DB — skipping');
    return null;
  }

  try {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, Buffer.from(row.data, 'base64'));
    logger.info({ path: relativePath }, 'Media file restored from DB to disk');
    return absPath;
  } catch {
    const ext = path.extname(relativePath) || '.bin';
    const tmpPath = path.join(os.tmpdir(), `wa_media_${Date.now()}${ext}`);
    fs.writeFileSync(tmpPath, Buffer.from(row.data, 'base64'));
    logger.info({ tmpPath }, 'Media file restored from DB to temp path');
    return tmpPath;
  }
}
