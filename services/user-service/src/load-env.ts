import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Load environment variables for local development.
 *
 * In Docker Compose all variables are injected directly by the compose file.
 * When running on the host (`npm run dev`) this loads the git-ignored
 * repository-root `.env` first, then a service-local `.env` (if present)
 * which overrides the shared values (for example DATABASE_URL/PORT).
 * Imported first by server.ts so it runs before `config` is evaluated.
 */
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
dotenv.config({
  path: path.resolve(process.cwd(), '.env'),
  override: true,
  quiet: true,
});
