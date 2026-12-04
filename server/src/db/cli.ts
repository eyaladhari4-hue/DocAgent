import { deleteUserCompletely } from '../account/deleteUser.js';
import { loadConfig } from '../config.js';
import { Quarantine } from '../security/quarantine.js';
import { Store } from '../store/store.js';
import { backupDatabase, openDatabase } from './database.js';
import { appliedVersions, migrate, MIGRATIONS, rollback } from './migrations.js';
import { UserRepository } from './users.js';

async function main(): Promise<void> {
  const [command, arg] = process.argv.slice(2);
  const config = loadConfig();
  const db = openDatabase(config.db.path, { migrate: false });
  const out = (line: string) => process.stdout.write(`${line}\n`);
  try {
    if (command === 'migrate') {
      if (appliedVersions(db).length > 0) out(`Sauvegarde : ${backupDatabase(db, config.db.backupDir)}`);
      const applied = migrate(db);
      out(applied.length ? `Migrations appliquées : ${applied.join(', ')}` : 'Base déjà à jour.');
    } else if (command === 'rollback') {
      const target = arg === undefined ? Math.max(0, (appliedVersions(db).at(-1) ?? 0) - 1) : Number(arg);
      out(`Sauvegarde : ${backupDatabase(db, config.db.backupDir)}`);
      const reverted = rollback(db, target);
      out(reverted.length ? `Migrations annulées : ${reverted.join(', ')} (version actuelle : ${target})` : 'Rien à annuler.');
    } else if (command === 'status') {
      const done = new Set(appliedVersions(db));
      for (const m of MIGRATIONS) out(`${done.has(m.version) ? '[x]' : '[ ]'} ${String(m.version).padStart(3, '0')} ${m.name}`);
    } else if (command === 'delete-user') {
      if (!arg) throw new Error('Usage : npm run db:delete-user -- <email>');
      const user = new UserRepository(db).findByEmail(arg);
      if (!user) throw new Error('Utilisateur introuvable.');
      out(`Sauvegarde : ${backupDatabase(db, config.db.backupDir)}`);
      const store = new Store(config.dataDir);
      await store.init();
      const quarantine = new Quarantine(config.security.quarantineDir);
      const result = await deleteUserCompletely(db, store, quarantine, user.id);
      out(`Utilisateur supprimé avec ${result.documents} document(s) et leurs fichiers.`);
    } else {
      out('Commandes : migrate | rollback [version] | status | delete-user <email>');
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
