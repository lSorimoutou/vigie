'use client';
import { TriangleAlert } from 'lucide-react';
// Réglages, un lieu, « La box » : le seul endroit où elle se relie, ce que Vigie a le droit d'y lire, et ce qu'elle dit.
import { useEffect, useState } from 'react';
import { BOITES, demanderBoite } from '@/lib/boites';
import { duree } from '@/lib/regles';
import { Reglage } from './fiche';
import type { PageProps } from './pages';
import { Button, buttonVariants } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

export const etatBox = (l: PageProps['lieu']) =>
  l.acces === 'agent'
    ? 'Indisponible'
    : !l.livebox
      ? 'À relier'
      : { essai: 'Essai en cours', active: 'Reliée', erreur: 'En erreur', arret: 'Arrêtée' }[l.livebox.etat];
const Info = ({ nom, detail, valeur, al }: { nom: string; detail?: string; valeur?: string; al?: boolean }) => (
  <div className="rang">
    <span className="corps">
      {nom}
      {detail && <small>{detail}</small>}
    </span>
    {valeur && <span className={`text-right ${al ? 'act-al' : 'doux'}`}>{valeur}</span>}
  </div>
);

function Relier({ l, agir }: PageProps & { l: PageProps['lieu'] }) {
  const [envoi, setEnvoi] = useState(false),
    [clair, setClair] = useState(false),
    [choix, setChoix] = useState(l.livebox?.boite ?? ''),
    boite = BOITES.find((b) => b.id === choix),
    demander = !!l.livebox?.demanderClair;
  return (
    <form
      className="bloc marge grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        setEnvoi(true);
        if (
          (await agir('reglerLivebox', {
            id: l.id,
            boite: choix,
            motDePasse: String(new FormData(f).get('motDePasse')),
            clair: demander && clair,
            fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })) !== false
        )
          f.reset();
        setEnvoi(false);
      }}
    >
      <label className="grid gap-1.5 text-[13px] text-muted-foreground">
        Quelle box as-tu ?
        <NativeSelect className="w-full" required value={choix} onChange={(e) => setChoix(e.target.value)}>
          <NativeSelectOption value="" disabled>
            Choisis dans la liste
          </NativeSelectOption>
          {BOITES.map((b) => (
            <NativeSelectOption key={b.id} value={b.id}>
              {b.lue || b.id === 'autre' ? b.nom : `${b.nom}, pas encore lue`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      {boite && !boite.lue && (
        <>
          <p className="text-sm">
            Vigie ne sait pas encore lire cette box. La carte, les alertes et l’audit marchent quand même. Il manque
            seulement le volume par objet et ce que la box dit de ses réglages.
          </p>
          <a
            className={buttonVariants({ variant: 'outline', className: 'justify-self-start' })}
            href={demanderBoite(boite)}
            target="_blank"
            rel="noreferrer"
          >
            Demander cette box sur GitHub
          </a>
          <p className="doux petit">Un compte GitHub est nécessaire. La demande est publique.</p>
        </>
      )}
      {boite?.lue && (
        <>
          <label className="grid gap-1.5 text-[13px] text-muted-foreground">
            Mot de passe de la box
            <Input name="motDePasse" type="password" required maxLength={200} autoComplete="off" />
            <span>{boite.aide}</span>
          </label>
          {demander && (
            <Reglage
              titre="Accepter sans chiffrement"
              detail="Le mot de passe passerait en clair dans la maison, jusqu’à la box. Un appareil piraté de la maison pourrait le lire."
              actif={clair}
              onChange={setClair}
            />
          )}
          <Button type="submit" className="justify-self-start" disabled={envoi || (demander && !clair)}>
            Relier la box
          </Button>
        </>
      )}
    </form>
  );
}

export function PageBox({ l, ...p }: PageProps & { l: PageProps['lieu'] }) {
  const b = l.livebox,
    s = l.protections,
    essai = b?.etat === 'essai',
    arret = !b || b.etat === 'arret',
    { relire, agir, etat } = p;
  useEffect(() => {
    if (!essai) return;
    const i = setInterval(relire, 2000);
    return () => clearInterval(i);
  }, [essai, relire]); // le collecteur répond en quelques secondes
  if (l.acces === 'agent')
    return (
      <p className="avis">
        Pour lire la box, Vigie doit la joindre directement. Ce lieu passe par un agent : ce n’est pas disponible.
      </p>
    );
  const ilYa = (t: number) => (etat.maintenant - t < 60_000 ? 'à l’instant' : `il y a ${duree(etat.maintenant - t)}`);
  const lecture = (quoi: string) => (actif: boolean) => {
    agir('reglerLectures', { id: l.id, quoi, actif });
  };
  const wps = s?.wifi?.some((w) => w.wps),
    modes = [...new Set(s?.wifi?.map((w) => w.mode).filter(Boolean))].join(', ');
  return (
    <>
      <p className="doux">
        {l.nom}.{' '}
        {arret
          ? 'Reliée, la box dit à Vigie ce qui est ouvert vers Internet, comment le Wi-Fi est protégé, et ce que chaque objet envoie.'
          : essai
            ? p.muette
              ? 'La surveillance est arrêtée : l’essai se fera à son retour.'
              : 'Vigie se connecte à la box.'
            : `Dernière lecture ${ilYa(b.luA ?? etat.maintenant)}. Une par heure.`}
      </p>
      <div role="status" className="empty:hidden">
        {b?.erreur && (
          <p className="avis al">
            <TriangleAlert size={18} className="mt-0.5 flex-none" aria-hidden />
            <span>{b.erreur}</span>
          </p>
        )}
      </div>
      {arret && <Relier {...p} l={l} />}

      {s && (
        <section className="grid gap-2.5">
          <h2>Ce que dit la box</h2>
          <div className="bloc">
            {s.ouvertures.map((o, i) => (
              <Info
                key={i}
                nom={o.appareil ? p.nom(o.appareil) : o.qui}
                detail={`${o.quoi[0].toUpperCase()}${o.quoi.slice(1)}. ${o.cause[0].toUpperCase()}${o.cause.slice(1)}.`}
                valeur="Ouvert à Internet"
                al
              />
            ))}
            {!s.ouvertures.length && (
              <Info
                nom="Ouvert à Internet"
                detail={s.manque.length ? `Sans réponse pour ${s.manque.join(', ')}.` : 'Ports, IPv6 et DMZ.'}
                valeur={s.portsLus ? 'Rien' : 'Inconnu'}
              />
            )}
            <Info nom="Pare-feu" valeur={s.niveau || 'Inconnu'} al={/^low$/i.test(s.parefeu)} />
            <Info nom="Chiffrement du Wi-Fi" valeur={modes || 'Inconnu'} />
            <Info
              nom="Connexion rapide (WPS)"
              valeur={!s.wifi?.some((w) => w.wps !== null) ? 'Inconnu' : wps ? 'Active' : 'Coupée'}
              al={wps}
            />
            {l.branche && (
              <Info
                nom="Wi-Fi invité"
                detail={l.branche.invites.length ? l.branche.invites.map((x) => x.nom).join(', ') : undefined}
                valeur={
                  l.branche.invites.length
                    ? `${l.branche.invites.length} connecté${l.branche.invites.length > 1 ? 's' : ''}`
                    : l.branche.inviteOuvert === null
                      ? 'Inconnu'
                      : l.branche.inviteOuvert
                        ? 'Allumé, personne'
                        : 'Coupé'
                }
              />
            )}
            {s.origine && (
              <Info nom="Mot de passe de réglage" detail="C’est encore celui d’usine." valeur="À changer" al />
            )}
            <Info nom="Logiciel" detail={s.modele || undefined} valeur={s.logiciel || 'Inconnu'} />
          </div>
          <p className="doux petit">
            Les gestes à faire sont dans l’
            <a className="underline underline-offset-3" href="#/audit">
              audit
            </a>
            . Une nouvelle ouverture te prévient.
          </p>
        </section>
      )}

      {b && !arret && (
        <section className="grid gap-2.5">
          <h2>Ce que Vigie lit</h2>
          <div className="bloc divide-y divide-border px-4">
            <Reglage
              titre="Protections de la box"
              detail="Ouvertures vers Internet, pare-feu, Wi-Fi, version du logiciel. La clé du Wi-Fi arrive avec la réponse : Vigie la jette aussitôt."
              actif={b.secu}
              onChange={lecture('secu')}
            />
            <Reglage
              titre="Branchements"
              detail="Wi-Fi, câble, Wi-Fi invité, téléphones fixes et USB, pour la vue « Box » de la carte. L’état du moment seulement, sans historique."
              actif={b.branche}
              onChange={lecture('branche')}
            />
            <Reglage
              titre="Volume par objet"
              detail="Un total par jour. Jamais pour un téléphone, une tablette ou un ordinateur."
              actif={b.volume}
              onChange={lecture('volume')}
            />
          </div>
          <p className="doux petit">
            Toujours lus : la liste des appareils, pour suivre ceux qui ignorent les tests, et depuis quand la box est
            allumée. Jamais lus : les appels téléphoniques et les sites visités.
          </p>
        </section>
      )}

      <section className="grid gap-2.5">
        <h2>Le mot de passe</h2>
        <div className="bloc">
          <Info
            nom="Sur le chemin"
            detail={
              arret
                ? 'Vigie essaie d’abord une connexion chiffrée. Sans elle, rien ne part sans ton accord.'
                : essai
                  ? undefined
                  : b.chiffree
                    ? 'Le certificat de la box est retenu. S’il change, Vigie s’arrête et te prévient.'
                    : 'La box n’a pas répondu en chiffré.'
            }
            valeur={arret || essai ? undefined : b.chiffree ? 'Chiffré' : 'En clair'}
            al={!arret && !essai && !b.chiffree}
          />
          {!arret && (
            <Info
              nom="Dans Vigie"
              detail={
                b.enferme
                  ? 'Une copie de la base ne suffit pas pour le lire.'
                  : 'Le serveur n’a pas donné de clé à Vigie (VIGIE_CLE).'
              }
              valeur={b.enferme ? 'Chiffré' : 'En clair'}
              al={!b.enferme}
            />
          )}
          <Info
            nom="Sur la box"
            detail="Vigie ne sait que lire. Elle ne change, ne coupe et ne redémarre rien."
            valeur="Lecture seule"
          />
          <Info nom="S’il est refusé" detail="Un seul essai, puis il est effacé : insister pourrait bloquer la box." />
        </div>
        <p className="doux petit">
          Il n’est jamais réaffiché.{' '}
          <a className="underline underline-offset-3" href="#/reglages/securite">
            Comment Vigie se protège
          </a>
        </p>
      </section>

      {!arret && (
        <Button
          variant="ghost"
          className="-ml-3 self-start act-al"
          onClick={() =>
            p.demander({
              titre: 'Délier la box ?',
              detail:
                'Son mot de passe est effacé de Vigie : il faudra le redonner pour reprendre. Les chiffres déjà notés restent.',
              bouton: 'Délier',
              faire: () => {
                agir('arreterLivebox', { id: l.id }, { texte: 'La box est déliée.' });
              },
            })
          }
        >
          Délier la box
        </Button>
      )}
    </>
  );
}
