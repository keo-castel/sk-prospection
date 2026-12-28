// Outils des tests : fausse boîte IMAP (réception, indésirables, envoyés) et vrais formats d'e-mails. Aucun réseau.
export const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();

// E-mail simple, tel que reçu.
export const courriel = (from, sujet, corps, entetes = []) => [`From: ${from}`, `Subject: ${sujet}`, 'Content-Type: text/plain; charset=UTF-8', ...entetes, '', corps].join('\r\n');

// Avis d'échec standard (multipart/report), comme ceux de Gmail, OVH ou Postfix. id : notre e-mail revenu.
export const rapportEchec = (a, { de = 'contact@sk-automation.fr', id = null, action = 'failed', code = '5.1.1', diagnostic = '550 5.1.1 The email account does not exist', type = 'multipart/report; report-type=delivery-status' } = {}) => [
  'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', `To: ${de}`, 'Subject: Delivery Status Notification (Failure)', 'Auto-Submitted: auto-replied', `Content-Type: ${type}; boundary="avis"`, '',
  '--avis', 'Content-Type: text/plain; charset=UTF-8', '', `Address not found\r\n\r\nYour message wasn't delivered to ${a} because the address couldn't be found.`,
  '--avis', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; googlemail.com', '', `Final-Recipient: rfc822; ${a}`, `Action: ${action}`, `Status: ${code}`, `Diagnostic-Code: smtp; ${diagnostic}`,
  '--avis', 'Content-Type: text/rfc822-headers', '', `From: ${de}`, `To: ${a}`, ...(id ? [`Message-ID: ${id}`] : []), 'Subject: Votre site', '--avis--'].join('\r\n');
export const avis = (uid, a, date, options = {}) => ({ uid, from: 'mailer-daemon@googlemail.com', sujet: 'Delivery Status Notification (Failure)', date, id: `<avis-${uid}-${new Date(date).getTime()}@googlemail.com>`, source: rapportEchec(a, options) });

// messages : [{ uid, from, date, source, sujet, id, enReponse, references }] ; spam et envoyes : autres dossiers.
// Sans « spam » ni « envoyes », la boîte n'a que la réception (comme un serveur qui n'annonce pas ses dossiers).
export function fauxImap(messages, { boite, spam = null, envoyes = null, panne = false, rechercheRefusee = false } = {}) {
  const appels = { search: 0, fetchOne: 0, lus: [] };
  let dossier = messages;
  const client = {
    ...(boite ? { boite } : {}),
    appels,
    async connect() { if (panne) throw new Error('identifiants refusés'); },
    async getMailboxLock(d) { dossier = d === 'Spam' ? spam : d === 'Envoyes' ? envoyes : messages; return { release() { dossier = messages; } }; },
    async logout() {},
    async search(q) {
      appels.search += 1;
      if (rechercheRefusee) return false;
      const depuis = new Date(q.since); depuis.setUTCHours(0, 0, 0, 0);
      return dossier.filter((m) => new Date(m.recu || m.date) >= depuis && (!q.to || m.to === q.to) && (!q.or || q.or.some((x) => m.from.includes(x.from)))).map((m) => m.uid);
    },
    async *fetch(uids, query) {
      for (const m of dossier.filter((x) => uids.includes(x.uid))) {
        yield { uid: m.uid, internalDate: new Date(m.recu || m.date),
          ...(query.envelope ? { envelope: { from: [{ address: m.from }], date: new Date(m.date), subject: m.sujet, messageId: m.id, inReplyTo: m.enReponse } } : {}),
          ...(query.source ? { source: Buffer.from(m.source) } : {}),
          ...(query.headers ? { headers: Buffer.from(m.references ? `References: ${m.references}\r\n` : '') } : {}) };
      }
    },
    async fetchOne(uid) {
      appels.fetchOne += 1; appels.lus.push(+uid);
      const m = dossier.find((x) => String(x.uid) === String(uid));
      return m ? { source: Buffer.from(m.source) } : null;
    },
  };
  if (spam || envoyes) client.list = async () => [{ path: 'INBOX' }, ...(spam ? [{ path: 'Spam', specialUse: '\\Junk' }] : []), ...(envoyes ? [{ path: 'Envoyes', specialUse: '\\Sent' }] : [])];
  return client;
}
