import { cookies } from 'next/headers';
import { Refus } from '@/lib/base';
import {
  appareilConnu,
  COOKIE,
  COOKIE_APPAREIL,
  choisirMotDePasse,
  creerJeton,
  creerJetonAppareil,
  DUREE,
  deconnecterPartout,
  essayer,
  jetonValide,
  origine,
} from '@/lib/session';

/** Lu morceau par morceau : ici, n'importe qui peut écrire, et un envoi énorme remplirait la mémoire. */
async function lireCorps(req: Request): Promise<Record<string, unknown> | null> {
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) return null;
  const morceaux: Uint8Array[] = [];
  let n = 0;
  for await (const m of req.body as unknown as AsyncIterable<Uint8Array>) {
    if ((n += m.length) > 4096) return null;
    morceaux.push(m);
  }
  try {
    return JSON.parse(Buffer.concat(morceaux).toString('utf8'));
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const corps = await lireCorps(req),
    c = await cookies(),
    connu = appareilConnu(c.get(COOKIE_APPAREIL)?.value);
  try {
    if (origine() === 'absent') await choisirMotDePasse(corps?.motDePasse, corps?.code);
    else if (!(await essayer(corps?.motDePasse, connu)))
      return Response.json({ erreur: 'Ce n’est pas le bon mot de passe.' }, { status: 401 });
  } catch (e) {
    if (e instanceof Refus) return Response.json({ erreur: e.message }, { status: 429 });
    throw e;
  }
  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.headers.get('x-forwarded-proto') === 'https',
    path: '/',
  } as const;
  c.set(COOKIE, creerJeton(), { ...options, maxAge: DUREE });
  if (!connu) c.set(COOKIE_APPAREIL, creerJetonAppareil(), { ...options, maxAge: 400 * 86400 }); // le plus long qu'un navigateur accepte
  return Response.json({ ok: true });
}
export async function DELETE() {
  const c = await cookies();
  if (jetonValide(c.get(COOKIE)?.value)) deconnecterPartout();
  c.delete(COOKIE);
  return Response.json({ ok: true });
}
