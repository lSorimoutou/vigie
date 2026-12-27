import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Vigie } from '@/components/vigie';
import { COOKIE, jetonValide } from '@/lib/session';
import paquet from '../../package.json';

export default async function Page() {
  if (!jetonValide((await cookies()).get(COOKIE)?.value)) redirect('/connexion');
  return <Vigie version={paquet.version} />;
}
