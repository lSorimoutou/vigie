// Le journal du réseau : qui dit quoi, à toute la maison ou à cette machine. Une minute de messages tient en quelques lignes.
package main

import (
	"net/netip"
	"strconv"
	"sync"
	"time"
)

const (
	groupesDitsMax = 200   // appareils et protocoles différents en attente
	motsMax        = 1024  // choses différentes comptées dans un groupe
	motsTotalMax   = 20000 // et dans tout le journal : le réseau ne peut pas remplir la mémoire de l'agent
	detailMax      = 12    // au-delà, on les compte sans les citer
	lignesMax      = 200   // par relevé
)

// dit : un appareil cherche, annonce, demande… quelque chose.
type dit struct{ sens, quoi string }

type cleGroupeDit struct {
	mac         MAC
	ip          netip.Addr
	proto, sens string
}
type compte struct {
	de, a time.Time
	fois  int
}

func (c *compte) plus(x compte) {
	if c.fois == 0 || x.de.Before(c.de) {
		c.de = x.de
	}
	if x.a.After(c.a) {
		c.a = x.a
	}
	c.fois += x.fois
}

type groupesDits map[cleGroupeDit]map[string]compte

// Ligne du journal. `Nombre` : beaucoup de choses différentes, comptées sans être citées.
type Ligne struct {
	MAC    string     `json:"mac"`
	IP     netip.Addr `json:"ip,omitzero"`
	Proto  string     `json:"proto"`
	Sens   string     `json:"sens"`
	Quoi   string     `json:"quoi,omitempty"`
	Nombre int        `json:"nombre,omitempty"`
	Fois   int        `json:"fois"`
	Debut  int64      `json:"debut"`
	Fin    int64      `json:"fin"`
	compte compte
}

type Registre struct {
	mu   sync.Mutex
	g    groupesDits
	mots int // en tout, dans g
}

func (r *Registre) noter(k cleGroupeDit, quoi string, t time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.ajouter(k, quoi, compte{t, t, 1})
}

// ajouter : plein, il refuse les nouveaux venus et continue de compter les autres.
func (r *Registre) ajouter(k cleGroupeDit, quoi string, c compte) {
	mots := r.g[k]
	x, deja := mots[quoi]
	if !deja && (len(mots) >= motsMax || r.mots >= motsTotalMax) {
		return
	}
	if mots == nil {
		if len(r.g) >= groupesDitsMax {
			return
		}
		if r.g == nil {
			r.g = groupesDits{}
		}
		mots = map[string]compte{}
		r.g[k] = mots
	}
	if !deja {
		r.mots++
	}
	x.plus(c)
	mots[quoi] = x
}

// prendre sort de quoi remplir un relevé. Le reste attend le suivant.
func (r *Registre) prendre() (g groupesDits, l []Ligne) {
	r.mu.Lock()
	defer r.mu.Unlock()
	g = groupesDits{}
	for k, mots := range r.g {
		if len(l)+min(len(mots), detailMax) > lignesMax {
			break
		}
		x := Ligne{MAC: k.mac.String(), IP: k.ip, Proto: k.proto, Sens: k.sens}
		if len(mots) > detailMax {
			x.Nombre = len(mots)
			for _, c := range mots {
				x.compte.plus(c)
			}
			l = append(l, x)
		} else {
			for quoi, c := range mots {
				x.Quoi, x.compte = quoi, c
				l = append(l, x)
			}
		}
		g[k] = mots
		delete(r.g, k)
		r.mots -= len(mots)
	}
	return g, l
}

// rendre remet ce qui n'est pas parti.
func (r *Registre) rendre(g groupesDits) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for k, mots := range g {
		for quoi, c := range mots {
			r.ajouter(k, quoi, c)
		}
	}
}

// inscrire note une trame dans le journal. Les réponses envoyées à cette machine n'y ont rien à faire : c'est elle qui a posé la question.
func (d *Detecteur) inscrire(t Trame, quand time.Time) {
	if d.registre == nil {
		return
	}
	k := cleGroupeDit{mac: t.mac}
	if d.plage.Contains(t.de) {
		k.ip = t.de
	}
	switch {
	case t.annonce != nil:
		k.proto = t.annonce.Par[0]
		for _, x := range t.annonce.dits {
			k.sens = x.sens
			d.registre.noter(k, x.quoi, quand)
		}
	case t.dhcp:
		k.proto, k.sens = "dhcp", "distribue"
		d.registre.noter(k, "", quand)
	case t.tcp:
		if k.ip.IsValid() && d.plage.Contains(t.autre) {
			k.proto, k.sens = "tcp", "frappe"
			d.registre.noter(k, strconv.Itoa(int(t.port)), quand)
		}
	case t.de == t.autre && k.ip.IsValid(): // il dit son adresse à tout le monde
		k.proto, k.sens = "arp", "annonce"
		d.registre.noter(k, t.de.String(), quand)
	case !t.reponse && d.plage.Contains(t.autre) && t.autre != d.moi:
		k.proto, k.sens = "arp", "cherche"
		d.registre.noter(k, t.autre.String(), quand)
	}
}
