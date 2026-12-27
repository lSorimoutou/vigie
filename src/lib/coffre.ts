// Les mots de passe que Vigie doit relire seule : celui de la box et celui d'envoi des e-mails. Chiffrés dans la base (AES-256-GCM).
// La clé vient de VIGIE_CLE, donnée par le serveur et jamais écrite à côté : une copie de la base seule ne les livre pas. Un serveur piraté, si.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const MARQUE = 'coffre1:';
const cle = () => {
  const s = process.env.VIGIE_CLE ?? '';
  return s.length >= 32 ? Buffer.from(hkdfSync('sha256', s, '', 'vigie:coffre', 32)) : null;
};
export const estEnferme = (v: string) => v.startsWith(MARQUE);

/** Sans clé (essai sur un ordinateur), le texte reste tel quel, et l'interface le dit. Deux appels ne donnent jamais le même résultat. */
export function enfermer(clair: string): string {
  const k = cle();
  if (!k) return clair;
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', k, iv),
    corps = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return MARQUE + Buffer.concat([iv, c.getAuthTag(), corps]).toString('base64');
}
/** null : la clé a changé, ou la valeur a été modifiée. Il faut redonner le mot de passe. */
export function sortir(v: string): string | null {
  if (!estEnferme(v)) return v;
  try {
    const b = Buffer.from(v.slice(MARQUE.length), 'base64'),
      d = createDecipheriv('aes-256-gcm', cle()!, b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
