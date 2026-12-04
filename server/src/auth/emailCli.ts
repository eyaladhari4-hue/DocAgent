import { loadConfig } from '../config.js';
import { createOutboxMailer, createSmtpMailer } from './mailer.js';

const to = process.argv[2] ?? '';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  console.error('Usage : npm run email:test -- destinataire@exemple.com');
  process.exit(2);
}
const config = loadConfig();
if (!config.email) {
  console.error('EMAIL_TRANSPORT=none : aucun transport d’e-mail configuré.');
  process.exit(1);
}
const mailer = config.email.transport === 'smtp' ? createSmtpMailer(config.email.smtpUrl, config.email.from) : createOutboxMailer(config.email.dir, config.email.from);
try {
  await mailer.send({ to, subject: 'DocuHero — e-mail de test', text: 'Ce message confirme que la configuration d’envoi d’e-mails de DocuHero fonctionne.', action: { label: 'Ouvrir DocuHero', url: config.auth.baseUrl } });
  console.log(config.email.transport === 'smtp' ? `E-mail de test accepté par le serveur SMTP pour ${to}. Vérifiez la boîte de réception (et les indésirables).` : `Mode développement : message déposé dans ${config.email.dir} (aucun envoi réel).`);
} catch (error) {
  console.error(`Échec de l’envoi : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
