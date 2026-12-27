/**
 * Local operator script to promote a synthetic test user to ADMIN role.
 * Never hardcodes credentials; uses DATABASE_URL from the environment.
 *
 * Usage (inside Docker Compose):
 *   docker compose exec auth-service node scripts/promote-admin.mjs admin@example.com
 */
import { PrismaClient } from '@prisma/client';

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email) {
  console.error('Usage: node scripts/promote-admin.mjs <user-email>');
  process.exit(1);
}

const prisma = new PrismaClient();
try {
  const updated = await prisma.user.update({
    where: { email },
    data: { role: 'ADMIN' },
    select: { id: true, email: true, role: true },
  });
  console.log('Promoted user to ADMIN:', updated);
} finally {
  await prisma.$disconnect();
}
