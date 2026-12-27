import { cookies } from 'next/headers';
import { etatComplet } from '@/lib/etat';
import { COOKIE, jetonValide } from '@/lib/session';

export async function GET() {
  if (!jetonValide((await cookies()).get(COOKIE)?.value))
    return Response.json({ erreur: 'Connexion requise.' }, { status: 401 });
  return Response.json(etatComplet(), { headers: { 'cache-control': 'no-store' } });
}
