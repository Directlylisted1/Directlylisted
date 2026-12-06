// Reset any user's password (and unarchive them) from the production
// container. Render dashboard -> web service -> Shell:
//   node scripts/reset-admin.mjs admin@directlylisted.com "NewPassword123!"
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
  console.error('Usage: node scripts/reset-admin.mjs <email> "<new password, 8+ chars>"');
  process.exit(1);
}

const db = new PrismaClient();
try {
  const user = await db.user.update({
    where: { email: email.toLowerCase().trim() },
    data: { passwordHash: bcrypt.hashSync(password, 10), archivedAt: null },
  });
  console.log(`Password reset for ${user.email} (role ${user.role}). Account unarchived.`);
} catch (e) {
  console.error(`Could not reset ${email}: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
} finally {
  await db.$disconnect();
}
