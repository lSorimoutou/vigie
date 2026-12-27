'use client';
// Le panneau de la carte. Sur ordinateur, une colonne. Sur téléphone, une feuille qui suit le doigt, se lance et se rattrape en plein vol.
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { crans, elastique, pasRessort, visee } from '@/lib/ressort';

const calme = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden;

export function Feuille({
  ouvert,
  haute,
  cle,
  entete,
  children,
  onHaute,
  onFermer,
}: {
  ouvert: boolean;
  haute: boolean;
  cle: string;
  entete: ReactNode;
  children: ReactNode;
  onHaute: (h: boolean) => void;
  onFermer: () => void;
}) {
  const el = useRef<HTMLElement>(null),
    m = useRef({ y: NaN, v: 0, cible: 0, raf: 0 }),
    doigt = useRef<{ y0: number; base: number; pris: boolean; trace: [number, number][] } | null>(null),
    glisse = useRef(false);
  // Fermée, elle garde son contenu le temps de redescendre par où elle est venue.
  const [vue, setVue] = useState({ entete, children }),
    [monte, setMonte] = useState(ouvert);
  if (ouvert && (vue.children !== children || vue.entete !== entete)) setVue({ entete, children });
  if (ouvert && !monte) setMonte(true);

  const mobile = () => !!el.current && getComputedStyle(el.current).position === 'absolute',
    h = () => el.current!.offsetHeight;
  const poser = (y: number) => {
    m.current.y = y;
    el.current!.style.transform = `translateY(${y}px)`;
  };
  /** Repart toujours de la position et de la vitesse du moment. */
  const aller = (cible: number, amorti = 1, fin?: () => void) => {
    const e = m.current;
    cancelAnimationFrame(e.raf);
    e.cible = cible;
    el.current!.style.setProperty('--sous', `${cible < h() ? cible : 0}px`); // la partie cachée sous l'écran reste atteignable en défilant
    if (calme()) {
      e.v = 0;
      poser(cible);
      fin?.();
      return;
    }
    let avant = performance.now();
    const pas = (t: number) => {
      let r = Math.min(64, t - avant) / 1000;
      avant = t;
      for (; r > 0; r -= 0.004) Object.assign(e, pasRessort(e, cible, amorti, Math.min(r, 0.004)));
      if (Math.abs(e.y - cible) < 0.5 && Math.abs(e.v) < 20) {
        e.v = 0;
        poser(cible);
        fin?.();
        return;
      }
      poser(e.y);
      e.raf = requestAnimationFrame(pas);
    };
    e.raf = requestAnimationFrame(pas);
  };
  useLayoutEffect(() => {
    if (!monte) return;
    if (!mobile()) {
      if (!ouvert) setMonte(false);
      return;
    }
    if (Number.isNaN(m.current.y)) poser(h());
    if (ouvert) aller(crans(h())[haute ? 0 : 1], m.current.v ? 0.85 : 1);
    else aller(h(), 1, () => setMonte(false));
  }, [ouvert, monte, haute]);
  useEffect(() => {
    if (monte) el.current?.scrollTo(0, 0);
    else m.current = { y: NaN, v: 0, cible: 0, raf: 0 };
  }, [monte, cle]);
  useEffect(() => {
    // rotation de l'écran, clavier : on se replace sans animer
    if (!monte) return;
    const ro = new ResizeObserver(() => {
      if (mobile() && !doigt.current && ouvert) {
        cancelAnimationFrame(m.current.raf);
        if (m.current.v === 0 || Number.isNaN(m.current.y)) {
          const y = crans(h())[haute ? 0 : 1];
          if (Math.abs(m.current.cible - y) > 1 || Number.isNaN(m.current.y)) poser(y);
          el.current!.style.setProperty('--sous', `${y}px`);
        } else aller(crans(h())[haute ? 0 : 1]);
      }
    });
    ro.observe(el.current!.parentElement!);
    return () => ro.disconnect();
  }, [monte, ouvert, haute]);
  useEffect(() => () => cancelAnimationFrame(m.current.raf), []);

  const saisir = (e: PointerEvent) => {
    if (e.button || !mobile() || !ouvert) return;
    cancelAnimationFrame(m.current.raf);
    glisse.current = false;
    doigt.current = { y0: e.clientY, base: m.current.y, pris: false, trace: [] };
  };
  const suivre = (e: PointerEvent) => {
    const d = doigt.current;
    if (!d) return;
    if (!d.pris) {
      if (Math.abs(e.clientY - d.y0) < 8) return;
      d.pris = glisse.current = true;
      d.y0 = e.clientY;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const y = d.base + e.clientY - d.y0;
    d.trace = [...d.trace.filter((p) => e.timeStamp - p[0] < 80), [e.timeStamp, e.clientY]];
    poser(y < 0 ? -elastique(-y, h()) : y);
  };
  const lacher = (e: PointerEvent) => {
    const d = doigt.current;
    if (!d) return;
    doigt.current = null;
    if (!d.pris) {
      if (Math.abs(m.current.y - m.current.cible) > 0.5) aller(m.current.cible);
      return;
    }
    const [a, b] = [d.trace[0], d.trace.at(-1)!]; // doigt arrêté avant de lâcher : pas d'élan
    m.current.v = a && b[0] > a[0] && e.timeStamp - b[0] < 80 ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : 0;
    const c = crans(h()),
      i = c.indexOf(visee(m.current.y, m.current.v, c));
    if (i === 2) {
      onFermer();
      return;
    }
    aller(c[i], Math.abs(m.current.v) > 200 ? 0.85 : 1);
    onHaute(i === 0);
  };

  if (!monte) return null;
  return (
    <aside ref={el} className="fiche" aria-label="Fiche et journaux" inert={!ouvert}>
      <div
        className="fiche-haut"
        onPointerDown={saisir}
        onPointerMove={suivre}
        onPointerUp={lacher}
        onPointerCancel={lacher}
        onClickCapture={(e) => {
          if (glisse.current) {
            glisse.current = false;
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <button
          type="button"
          className="poignee"
          onClick={() => onHaute(!haute)}
          aria-label={haute ? 'Réduire le panneau' : 'Agrandir le panneau'}
        />
        {vue.entete}
      </div>
      {vue.children}
    </aside>
  );
}
