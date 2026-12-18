import { createPgDatabase, migrate } from './database';
import { bootstrap, seedDemo } from './setup';

/**
 * Command line for database tasks:
 *   migrate                                   apply pending migrations
 *   bootstrap --admin-email you@example.org   create the EGA organisation and invite the first super administrator
 *            [--legal-name "..."] [--country ZA]
 *   seed-demo                                 load clearly labelled demonstration data (development only)
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const command = process.argv[2];
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL.');
  const db = createPgDatabase(url);
  try {
    switch (command) {
      case 'migrate': {
        const applied = await migrate(db);
        console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
        break;
      }
      case 'bootstrap': {
        const email = arg('admin-email');
        if (!email) throw new Error('Pass --admin-email for the first EGA super administrator.');
        const r = await bootstrap(db, { superAdminEmail: email, legalName: arg('legal-name'), countryCode: arg('country') });
        console.log(r.createdOrganisation ? `Created the EGA organisation ${r.egaOrganisationId}.` : `EGA organisation exists: ${r.egaOrganisationId}.`);
        if (r.invitationToken) {
          console.log(`\nInvitation for ${email} (valid 3 days, shown once):\n  ${r.invitationToken}\n`);
          console.log('Sign in as that email, then accept it with POST /v1/invitations/accept or the web app\'s invitation page.');
        } else {
          console.log('A super administrator has already joined. No new invitation was issued.');
        }
        break;
      }
      case 'seed-demo': {
        const r = await seedDemo(db, process.env.NODE_ENV ?? 'development');
        console.log(`Demo data loaded: ${r.organisations} new organisations, ${r.users} demo users (all marked is_demo).`);
        break;
      }
      default:
        throw new Error('Commands: migrate | bootstrap --admin-email <email> | seed-demo');
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
