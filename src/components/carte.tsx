'use client';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  type FinalConnectionState,
  getSmoothStepPath,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
} from '@xyflow/react';
import { Phone, Star, Usb, Wifi } from 'lucide-react';
// La carte. React Flow ne sert qu'ici : il dessine, il ne mesure rien.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Branche, Simple } from '@/lib/box';
import { type AppareilCalcule, ETATS, FAMILLES, TYPES, type Vue } from '@/lib/regles';
import { ICO_ETAT, ICO_TYPE } from './icones';

const L = 236,
  H = 64;
type NA = Node<
  { a: AppareilCalcule; compact: boolean; gris: boolean; choisi: boolean; prise: string; fixe: boolean },
  'appareil'
>;
type NG = Node<{ nom: string; nb: number; vide?: string }, 'groupe'>;
type NS = Node<Simple & { ou: OuSimple }, 'simple'>;
type N = NA | NG | NS;
type OuSimple = 'invite' | 'tel' | 'usb';
type LienT = Edge<{ compact: boolean; touche: boolean; discret: boolean; gris: boolean; detacher: () => void }, 'lien'>;
type XY = { x: number; y: number };

function Appareil({ data: { a, compact, gris, choisi, prise, fixe } }: NodeProps<NA>) {
  const Type = ICO_TYPE[a.type],
    EtatIco = ICO_ETAT[a.etat];
  return (
    <div
      className={`nd nd-${gris ? 'gris' : a.etat}${a.important ? ' nd-important' : ''}${choisi ? ' nd-choisi' : ''}${fixe ? ' nd-fixe' : ''}`}
    >
      {a.type !== 'internet' && (
        <Handle type="target" position={Position.Left} title="Tirer pour changer « dépend de »" />
      )}
      <span className="nd-ico">
        <Type size={18} strokeWidth={1.75} aria-hidden />
      </span>
      <span className="nd-txt">
        <span className="nd-nom">{a.nom}</span>
        <span className="nd-etat">
          {gris ? (
            'Dernier état connu'
          ) : (
            <>
              <EtatIco size={13} aria-hidden />
              {ETATS[a.etat]}
              {a.isole && ', isolé'}
              {a.etat === 'ligne' && prise && `, ${prise}`}
            </>
          )}
        </span>
      </span>
      {a.nouveau ? (
        <span className="nd-neuf">Nouveau</span>
      ) : (
        a.important && (
          <span className="nd-imp" title="Appareil important">
            <Star size={13} fill="currentColor" aria-hidden />
          </span>
        )
      )}
      <Handle
        type="source"
        position={compact ? Position.Bottom : Position.Right}
        style={compact ? { left: 12 } : undefined}
        title="Tirer vers un appareil qui en dépend"
      />
    </div>
  );
}
const Groupe = ({ data }: NodeProps<NG>) => (
  <div className="gr">
    <span>
      {data.nom}
      {!data.nb && data.vide && <small>{data.vide}</small>}
    </span>
    <span className="gr-nb">{data.nb}</span>
  </div>
);
/** Ce que seule la box connaît : pas de fiche, donc rien à ouvrir. */
const ICO_SIMPLE = { invite: Wifi, tel: Phone, usb: Usb };
function Bloc({ data }: NodeProps<NS>) {
  const I = ICO_SIMPLE[data.ou];
  return (
    <div className="nd nd-simple">
      <span className="nd-ico">
        <I size={18} strokeWidth={1.75} aria-hidden />
      </span>
      <span className="nd-txt">
        <span className="nd-nom">{data.nom}</span>
        <span className="nd-etat">{data.detail}</span>
      </span>
    </div>
  );
}

function Lien({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<LienT>) {
  let [chemin, x, y] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 14,
  });
  // Sur téléphone, l'arbre descend : un simple coude, comme une liste de dossiers.
  if (data?.compact && targetY > sourceY + 10 && targetX > sourceX + 10) {
    chemin = `M${sourceX} ${sourceY}V${targetY - 10}Q${sourceX} ${targetY} ${sourceX + 10} ${targetY}H${targetX}`;
    x = sourceX + 30;
    y = targetY - 24;
  }
  return (
    <>
      <BaseEdge
        id={id}
        path={chemin}
        className={`li ${data?.touche ? 'li-touche' : ''} ${data?.discret ? 'li-discret' : ''} ${selected ? 'li-choisi' : ''}`}
        interactionWidth={24}
      />
      {selected && !data?.gris && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="li-couper nodrag nopan"
            style={{ transform: `translate(-50%,-50%) translate(${x}px,${y}px)` }}
            onClick={(e) => {
              e.stopPropagation();
              data?.detacher();
            }}
          >
            Détacher
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
const typesNoeud = { appareil: Appareil, groupe: Groupe, simple: Bloc },
  typesLien = { lien: Lien };

type Tas = { nom: string; apps: AppareilCalcule[]; simples?: Simple[]; ou?: OuSimple; vide?: string };
/** Les mêmes groupes que la page de la box. Un groupe vide reste affiché : « personne sur le Wi-Fi invité » est une réponse. */
function tasDeLaBox(autres: AppareilCalcule[], b: Branche | null): Tas[] {
  if (!b) return [{ nom: 'Branchement pas encore lu', apps: autres }];
  const ou = (x: string) => autres.filter((a) => b.de[a.id]?.ou === x),
    reste = autres.filter((a) => !b.de[a.id]);
  return [
    { nom: 'Wi-Fi', apps: ou('wifi'), vide: 'Aucun appareil' },
    { nom: 'Câble (Ethernet)', apps: ou('cable'), vide: 'Rien de branché' },
    {
      nom: 'Wi-Fi invité',
      apps: ou('invite'),
      simples: b.invites,
      ou: 'invite',
      vide: b.inviteOuvert === false ? 'Coupé' : b.inviteOuvert ? 'Allumé, personne dessus' : 'Personne dessus',
    },
    ...(b.tel ? [{ nom: 'Téléphone', apps: [], simples: b.tel, ou: 'tel' as const, vide: 'Rien de branché' }] : []),
    ...(b.usb ? [{ nom: 'USB', apps: [], simples: b.usb, ou: 'usb' as const, vide: 'Rien de branché' }] : []),
    ...(reste.length ? [{ nom: 'Inconnus de la box', apps: reste }] : []),
  ];
}
function placer(apps: AppareilCalcule[], vue: Vue, compact: boolean, branche: Branche | null) {
  const pos: Record<string, XY> = {},
    groupes: { nom: string; nb: number; vide?: string; x: number; y: number; w: number; h: number }[] = [],
    simples: (Simple & XY & { ou: OuSimple; id: string })[] = [];
  if (vue === 'dependance') {
    let rang = 0;
    const poser = (a: AppareilCalcule, prof: number): number => {
      const fils = apps.filter((x) => x.parent === a.id);
      if (compact) {
        pos[a.id] = { x: prof * 30, y: rang++ * (H + 14) };
        for (const f of fils) poser(f, prof + 1);
        return pos[a.id].y;
      }
      const ys = fils.map((f) => poser(f, prof + 1)),
        y = ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : rang++ * (H + 11);
      pos[a.id] = { x: prof * (L + 62), y };
      return y;
    };
    apps
      .filter((a) => !apps.some((p) => p.id === a.parent))
      .sort((a, b) => Number(b.type === 'internet') - Number(a.type === 'internet'))
      .forEach((r) => {
        poser(r, 0);
      });
    return { pos, groupes, simples };
  }
  // La vue « Box » part de la box elle-même : elle se place à gauche, sous Internet.
  const seuls = apps
      .filter((a) => a.type === 'internet' || (vue === 'box' && a.type === 'box'))
      .sort((a, b) => Number(b.type === 'internet') - Number(a.type === 'internet')),
    autres = apps.filter((a) => !seuls.includes(a));
  const noms =
    vue === 'famille'
      ? FAMILLES.map((f) => f[1])
      : [...new Set(autres.map((a) => a.piece).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, 'fr'))
          .concat('Sans pièce');
  const tas =
    vue === 'box'
      ? tasDeLaBox(autres, branche)
      : noms
          .map(
            (nom): Tas => ({
              nom,
              apps: autres.filter(
                (a) =>
                  (vue === 'famille'
                    ? FAMILLES.find((f) => f[0] === TYPES[a.type].famille)![1]
                    : a.piece || 'Sans pièce') === nom,
              ),
            }),
          )
          .filter((x) => x.apps.length);
  seuls.forEach((a, i) => {
    pos[a.id] = compact ? { x: 14, y: i * (H + 14) } : { x: 0, y: 44 + i * (H + 40) };
  });
  const bas: number[] = Array(compact ? 1 : 3).fill(compact && seuls.length ? seuls.length * (H + 14) + 10 : 0);
  for (const { nom, apps: liste, simples: s = [], ou, vide } of tas) {
    const c = bas.indexOf(Math.min(...bas)),
      x = compact ? 0 : L + 64 + c * (L + 52),
      y = bas[c],
      nb = liste.length + s.length,
      h = nb ? 50 + nb * (H + 10) : vide ? 66 : 50,
      place = (i: number) => ({ x: x + 14, y: y + 42 + i * (H + 10) });
    groupes.push({ nom, nb, vide, x, y, w: L + 28, h });
    liste.forEach((a, i) => {
      pos[a.id] = place(i);
    });
    s.forEach((d, i) => {
      simples.push({ ...d, ...place(liste.length + i), ou: ou!, id: `s:${ou}:${i}` });
    });
    bas[c] = y + h + 24;
  }
  return { pos, groupes, simples };
}

const calme = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden;
const ARIA = {
  'controls.ariaLabel': 'Commandes de la carte',
  'controls.zoomIn.ariaLabel': 'Agrandir',
  'controls.zoomOut.ariaLabel': 'Réduire',
  'controls.fitView.ariaLabel': 'Voir toute la carte',
  'handle.ariaLabel': 'Point de lien',
  'node.a11yDescription.default': 'Entrée pour ouvrir la fiche, flèches pour déplacer.',
  'edge.a11yDescription.default': 'Entrée pour choisir ce lien, Suppr pour le détacher.',
};

export type CarteProps = {
  apps: AppareilCalcule[];
  branche: Branche | null;
  vue: Vue;
  selection: string | null;
  lieu: string;
  cleRanger: number;
  gris: boolean;
  onChoisir: (id: string | null) => void;
  onLier: (enfant: string, parent: string) => void;
  onDetacher: (enfant: string) => void;
  peutLier: (enfant: string, parent: string) => boolean;
  onDeplacer: (id: string, p: XY) => void;
};

function Interieur(p: CarteProps) {
  const { apps, branche, vue, selection, lieu, cleRanger, gris } = p;
  const rf = useReactFlow<N, LienT>(),
    pret = useNodesInitialized();
  const boite = useRef<HTMLDivElement>(null),
    anim = useRef(0),
    cadre = useRef(false),
    fns = useRef(p),
    refait = useRef(false);
  useEffect(() => {
    fns.current = p;
  });
  const [largeur, setLargeur] = useState(0),
    [noeuds, setNoeuds] = useState<N[]>([]),
    [lienChoisi, setLienChoisi] = useState<string | null>(null),
    [monte, setMonte] = useState(false);
  const compact = largeur > 0 && largeur < 520,
    plan = `${lieu}|${vue}|${compact}`;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setLargeur(Math.round(e.contentRect.width)));
    ro.observe(boite.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!largeur) return;
    const { pos, groupes, simples } = placer(apps, vue, compact, branche);
    const cible: N[] = [
      ...groupes.map(
        (g): NG => ({
          id: `g:${g.nom}`,
          type: 'groupe',
          position: { x: g.x, y: g.y },
          data: g,
          width: g.w,
          height: g.h,
          draggable: false,
          selectable: false,
          focusable: false,
          connectable: false,
          zIndex: -1,
        }),
      ),
      ...simples.map(
        (s): NS => ({
          id: s.id,
          type: 'simple',
          position: { x: s.x, y: s.y },
          data: s,
          width: L,
          height: H,
          draggable: false,
          selectable: false,
          focusable: false,
          connectable: false,
          deletable: false,
          zIndex: 1,
        }),
      ),
      ...apps.map(
        (a): NA => ({
          id: a.id,
          type: 'appareil',
          position: (!compact && a.positions[vue]) || pos[a.id],
          width: L,
          height: H,
          draggable: vue === 'box' ? false : undefined,
          deletable: false,
          zIndex: 1,
          data: {
            a,
            compact,
            gris,
            choisi: a.id === selection,
            prise: (vue === 'box' && branche?.de[a.id]?.detail) || '',
            fixe: compact || gris || vue === 'box',
          },
          ariaLabel: `${a.nom}, ${gris ? 'dernier état connu' : ETATS[a.etat]}${a.important ? ', important' : ''}${a.nouveau ? ', nouveau' : ''}`,
        }),
      ),
    ];
    const depart = new Map<string, XY>();
    const maj = (t: number) =>
      setNoeuds((avant) => {
        const old = new Map(avant.map((n) => [n.id, n]));
        return cible.map((n) => {
          const o = old.get(n.id);
          if (!o) return n;
          if (!depart.has(n.id)) depart.set(n.id, o.position);
          const de = depart.get(n.id)!;
          // Un rafraîchissement ne doit pas arracher un bloc de sous le doigt.
          const position = o.dragging
            ? o.position
            : t >= 1
              ? n.position
              : { x: de.x + (n.position.x - de.x) * t, y: de.y + (n.position.y - de.y) * t };
          return { ...o, ...n, selected: o.selected, dragging: o.dragging, position } as N;
        });
      });
    if (calme() || !cadre.current) {
      maj(1);
      return;
    }
    const t0 = performance.now(),
      D = 260;
    const pas = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - t0) / D));
      maj(1 - (1 - k) ** 3);
      if (k < 1) anim.current = requestAnimationFrame(pas);
    };
    anim.current = requestAnimationFrame(pas);
    const fin = setTimeout(() => {
      cancelAnimationFrame(anim.current);
      maj(1);
    }, D + 80); // onglet en arrière-plan : on arrive quand même
    return () => {
      clearTimeout(fin);
      cancelAnimationFrame(anim.current);
    };
  }, [apps, branche, vue, compact, largeur > 0, selection, cleRanger, plan, gris]);

  const hautDe = (id: string | null) => {
    const n = noeuds.find((x) => x.id === id);
    return n && n.position.y > 150 ? 60 - n.position.y : 14;
  };
  useEffect(() => {
    if (!cadre.current || !selection) return;
    // Sur téléphone, la fiche couvre le bas : le bloc choisi remonte en haut.
    if (compact) {
      rf.setViewport({ x: 14, y: hautDe(selection), zoom: 1 }, { duration: calme() ? 0 : 240 });
      return;
    }
    const n = noeuds.find((x) => x.id === selection);
    if (!n) return;
    const v = rf.getViewport(),
      b = boite.current!,
      x = n.position.x * v.zoom + v.x,
      y = n.position.y * v.zoom + v.y;
    if (x < 0 || y < 60 || x + L * v.zoom > b.clientWidth || y + H * v.zoom > b.clientHeight)
      rf.setCenter(n.position.x + L / 2, n.position.y + H / 2, { zoom: v.zoom, duration: calme() ? 0 : 240 });
  }, [selection]);

  // Cadrage : au changement de vue, de lieu, de largeur, de liens ou après « Ranger ». Renommer ne bouge rien.
  const liaisons = apps.map((a) => `${a.id}>${a.parent}`).join();
  useEffect(() => {
    if (!pret || !monte || !largeur) return;
    const premier = !cadre.current;
    const t = setTimeout(
      () => {
        cadre.current = true;
        const duration = premier || calme() ? 0 : 240;
        if (compact) rf.setViewport({ x: 14, y: hautDe(selection), zoom: 1 }, { duration });
        else
          rf.fitView({
            padding: { top: '76px', bottom: '44px', left: '44px', right: '44px' },
            maxZoom: 1.05,
            duration,
          });
      },
      premier ? 0 : 300,
    );
    return () => clearTimeout(t);
  }, [pret, monte, plan, largeur, cleRanger, liaisons]);

  // Dans la vue « Box », ce sont les groupes qui disent par où passe un appareil : les liens de dépendance diraient autre chose.
  const liens = useMemo(
    () =>
      apps
        .filter((a) => apps.some((b) => b.id === a.parent && (vue !== 'box' || b.type === 'internet')))
        .map(
          (a): LienT => ({
            id: `l:${a.id}`,
            source: a.parent!,
            target: a.id,
            type: 'lien',
            selected: lienChoisi === a.id,
            reconnectable: gris || vue === 'box' ? false : 'source',
            ariaLabel: `${a.nom} dépend de ${apps.find((b) => b.id === a.parent)!.nom}`,
            data: {
              compact,
              touche: !!a.cause && !gris,
              discret: vue !== 'dependance',
              gris,
              detacher: () => {
                setLienChoisi(null);
                fns.current.onDetacher(a.id);
              },
            },
          }),
        ),
    [apps, lienChoisi, vue, gris, compact],
  );

  const valide = useCallback(
    (c: { source: string | null; target: string | null }) =>
      !!c.source && !!c.target && fns.current.peutLier(c.target, c.source),
    [],
  );
  // Un lien refusé passe quand même par onLier : c'est lui qui explique pourquoi.
  const refus = (e: FinalConnectionState) => {
    if (e.isValid !== false || !e.fromNode || !e.toNode) return false;
    const inverse = e.fromHandle?.type === 'target';
    p.onLier(inverse ? e.fromNode.id : e.toNode.id, inverse ? e.toNode.id : e.fromNode.id);
    return true;
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: le clavier agit sur les appareils de la carte, déjà focalisables
    <div
      ref={boite}
      className="carte-rf"
      onKeyDown={(e) => {
        const n =
          e.key === 'Enter' ? (e.target as HTMLElement).closest<HTMLElement>('.react-flow__node-appareil') : null;
        if (n?.dataset.id) p.onChoisir(n.dataset.id);
      }}
    >
      <ReactFlow<N, LienT>
        nodes={noeuds}
        edges={liens}
        nodeTypes={typesNoeud}
        edgeTypes={typesLien}
        onInit={() => setMonte(true)}
        onNodesChange={(c) => setNoeuds((avant) => c.applyTo(avant))}
        onNodeDragStop={(_, n) => {
          if (n.type === 'appareil') p.onDeplacer(n.id, n.position);
        }}
        onNodeClick={(_, n) => {
          setLienChoisi(null);
          if (n.type === 'appareil') p.onChoisir(n.id);
        }}
        onEdgeClick={(_, l) => setLienChoisi(l.target)}
        onPaneClick={() => {
          setLienChoisi(null);
          p.onChoisir(null);
        }}
        onEdgesDelete={(ls) => {
          setLienChoisi(null);
          for (const l of ls) p.onDetacher(l.target);
        }}
        onConnect={(c) => {
          if (c.source && c.target) p.onLier(c.target, c.source);
        }}
        onConnectEnd={(_, e) => refus(e)}
        onReconnectStart={() => {
          refait.current = false;
        }}
        onReconnect={(l, c) => {
          refait.current = true;
          if (c.source && c.source !== l.source) p.onLier(l.target, c.source);
        }}
        onReconnectEnd={(_, l, __, e) => {
          if (!refait.current && !refus(e)) p.onDetacher(l.target);
        }}
        isValidConnection={valide}
        nodesDraggable={!gris && !compact}
        nodesConnectable={!gris && !compact && vue !== 'box'}
        connectionRadius={34}
        reconnectRadius={14}
        deleteKeyCode={['Backspace', 'Delete']}
        multiSelectionKeyCode={null}
        selectionKeyCode={null}
        minZoom={0.35}
        maxZoom={1.8}
        ariaLabelConfig={ARIA}
        zoomOnDoubleClick={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} />
        {!compact && <Controls showInteractive={false} position="bottom-left" />}
      </ReactFlow>
    </div>
  );
}
export const Carte = (p: CarteProps) => (
  <ReactFlowProvider>
    <Interieur {...p} />
  </ReactFlowProvider>
);
