import { handle } from '../../../src/server/api';

export const dynamic = 'force-dynamic';
export function GET(req: Request) {
  return handle(req, {
    SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    CONTACT: process.env.CONTACT,
  });
}
