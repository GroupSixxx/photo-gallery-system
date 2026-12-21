import multer from 'multer';
import { config } from '../config';

/**
 * In-memory multipart upload parser capped at MAX_UPLOAD_BYTES (D-09 default: 20 MB).
 * Accepts exactly one file under field name `file`. MIME/content validation is
 * performed on magic bytes inside `validateImageBuffer`, never from extension.
 */
export const uploadSingleImage = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_UPLOAD_BYTES,
    files: 1,
    fields: 5,
    fieldSize: 4096,
  },
}).single('file');
