import { Connexion } from '@/components/entree';
import { codeInstallation, MINIMUM, origine } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default function Page() {
  const premiere = origine() === 'absent';
  if (premiere) console.log(`Vigie, première ouverture. Code d'installation : ${codeInstallation()}`);
  return <Connexion premiere={premiere} minimum={MINIMUM} />;
}
