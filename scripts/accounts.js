// Account administration from the terminal (until the admin pages exist):
//   npm run accounts -- seed                          client "puremetics" with store "main"
//   npm run accounts -- add-member <email> <clientId>  give a client user access (create the user in Firebase Authentication first)
//   npm run accounts -- remove-member <email> <clientId>
//   npm run accounts -- list
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { authSettings } from '../accounts/auth.js';
import { createFirestoreRepository } from '../accounts/repository.js';
import { isValidId, normalizeEmail } from '../accounts/access.js';
import { SOURCE } from '../metrics/catalog.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const settings = authSettings();
if (!settings.projectId) { console.error('В .env не задан FIREBASE_PROJECT_ID.'); process.exit(1); }
const repo = await createFirestoreRepository({ projectId: settings.projectId });
const [command, ...args] = process.argv.slice(2);
process.on('unhandledRejection', error => { console.error(error?.message ?? error); if (error?.cause?.details) console.error('Firestore:', error.cause.details); process.exit(1); });

if (command === 'seed') {
  await repo.upsertClient('puremetics', { name: 'Puremetics' });
  // The Shopify keys in .env belong to another store (iLera), so Puremetics has no shop domain yet.
  await repo.upsertStore('puremetics', 'main', { name: 'Puremetics', shop_domain: null, source: SOURCE.id });
  console.log('Готово: клиент puremetics, магазин main (источник BigQuery Puremetics).');
} else if (command === 'add-member' || command === 'remove-member') {
  const [email, clientId] = args;
  if (!email?.includes('@') || !isValidId(clientId)) { console.error(`Использование: npm run accounts -- ${command} <email> <clientId>`); process.exit(1); }
  if (!(await repo.getClient(clientId))) { console.error(`Клиент ${clientId} не найден. Список: npm run accounts -- list`); process.exit(1); }
  const current = await repo.getMember(email);
  const ids = new Set(current?.client_ids ?? []);
  command === 'add-member' ? ids.add(clientId) : ids.delete(clientId);
  await repo.upsertMember(email, { client_ids: [...ids] });
  console.log(`${normalizeEmail(email)}: доступ к ${[...ids].join(', ') || '(нет клиентов)'}`);
} else if (command === 'list') {
  for (const client of await repo.listClients()) {
    const stores = await repo.listStores(client.id);
    console.log(`${client.id} — ${client.name}: ${stores.map(s => `${s.id} (${s.name}, ${s.source ?? 'без источника'})`).join(', ') || 'нет магазинов'}`);
  }
  for (const member of await repo.listMembers()) console.log(`  участник ${member.email}: ${(member.client_ids ?? []).join(', ') || '(нет клиентов)'}`);
  console.log(`Админы (ADMIN_EMAILS): ${process.env.ADMIN_EMAILS || '(не заданы)'}`);
} else {
  console.log('Команды: seed | add-member <email> <clientId> | remove-member <email> <clientId> | list');
}
process.exit(0);
