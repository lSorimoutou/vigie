// Ce que les appareils crient à toute la maison : leur nom, leur système, leurs services.
// Rien n'est demandé à personne. Les noms viennent du réseau : aucune longueur annoncée n'est crue.
package main

import (
	"bytes"
	"encoding/binary"
	"net/netip"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	annoncesMax = 200
	servicesMax = 12
	oubliApres  = time.Hour
)

// Annonce : ce qu'un appareil a dit de lui-même, tous messages réunis.
type Annonce struct {
	MAC      string     `json:"mac"`
	IP       netip.Addr `json:"ip,omitzero"`
	Par      []string   `json:"par"` // dhcp, mdns, ssdp, llmnr, netbios
	Nom      string     `json:"nom,omitempty"`
	Systeme  string     `json:"systeme,omitempty"`
	Services []string   `json:"services,omitempty"`
	vu       time.Time
	dits     []dit // pour le journal du réseau
}

type Carnet struct {
	mu sync.Mutex
	m  map[MAC]*Annonce
}

func ajouterMot(l []string, mot string, max int) []string {
	if mot == "" || len(l) >= max || slices.Contains(l, mot) {
		return l
	}
	return append(l, mot)
}

func (c *Carnet) noter(mac MAC, ip netip.Addr, x *Annonce, t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	a := c.m[mac]
	if a == nil {
		if len(c.m) >= annoncesMax {
			return
		}
		a = &Annonce{MAC: mac.String()}
		if c.m == nil {
			c.m = map[MAC]*Annonce{}
		}
		c.m[mac] = a
	}
	a.vu = t
	if ip.IsValid() {
		a.IP = ip
	}
	if x.Nom != "" {
		a.Nom = x.Nom
	}
	if x.Systeme != "" {
		a.Systeme = x.Systeme
	}
	for _, p := range x.Par {
		a.Par = ajouterMot(a.Par, p, 5)
	}
	for _, s := range x.Services {
		a.Services = ajouterMot(a.Services, s, servicesMax)
	}
}

// liste rend une copie, et oublie ceux qui se taisent depuis une heure.
func (c *Carnet) liste(t time.Time) (l []Annonce) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for mac, a := range c.m {
		if t.Sub(a.vu) > oubliApres {
			delete(c.m, mac)
			continue
		}
		x := *a
		x.Par, x.Services = slices.Clone(a.Par), slices.Clone(a.Services)
		l = append(l, x)
	}
	return l
}

var (
	formeNom     = regexp.MustCompile(`^[A-Za-z0-9_-]{1,63}$`)
	formeService = regexp.MustCompile(`^[A-Za-z0-9-]{1,40}$`)
	formeUPnP    = regexp.MustCompile(`:(?:device|service):([A-Za-z0-9-]{1,40}):`)
)

// lireAnnonce lit un message envoyé à tout le monde. nil : ce n'en est pas un.
func lireAnnonce(port uint16, d []byte) *Annonce {
	switch port {
	case 67:
		return lireDemandeDHCP(d)
	case 5353:
		return lireMDNS(d)
	case 1900:
		return lireSSDP(d)
	case 5355:
		return lireLLMNR(d)
	case 137:
		return lireNetBIOS(d)
	}
	return nil
}

// optionsDHCP parcourt les options d'un message DHCP du genre voulu (1 demande, 2 réponse). Faux : illisible.
func optionsDHCP(d []byte, genre byte, voir func(code byte, v []byte)) bool {
	if len(d) < 240 || d[0] != genre || [4]byte(d[236:]) != [4]byte{99, 130, 83, 99} {
		return false
	}
	for o := d[240:]; len(o) > 0 && o[0] != 255; {
		if o[0] == 0 {
			o = o[1:]
			continue
		}
		if len(o) < 2 || len(o) < 2+int(o[1]) {
			return false
		}
		voir(o[0], o[2:2+int(o[1])])
		o = o[2+int(o[1]):]
	}
	return true
}

func lireDemandeDHCP(d []byte) *Annonce {
	a := &Annonce{Par: []string{"dhcp"}}
	if !optionsDHCP(d, 1, func(code byte, v []byte) {
		switch code {
		case 12: // le nom que l'appareil se donne
			if n, _, _ := strings.Cut(string(v), "."); formeNom.MatchString(n) {
				a.Nom = n
			}
		case 60: // son système : « android-dhcp-14 », « MSFT 5.0 »
			a.Systeme = propre(string(v), 60)
		}
	}) {
		return nil
	}
	qui := a.Nom
	if a.Systeme != "" {
		qui = strings.TrimSpace(qui + " (" + a.Systeme + ")")
	}
	a.dits = []dit{{"demande", qui}}
	return a
}

// nomDNS lit un nom, avec ses renvois. Dix renvois et 255 caractères au plus : un nom en boucle s'arrête.
func nomDNS(b []byte, o int) (mots []string, suite int, ok bool) {
	for sauts, long := 0, 0; o < len(b); {
		n := int(b[o])
		switch {
		case n == 0:
			if suite == 0 {
				suite = o + 1
			}
			return mots, suite, true
		case n >= 0xc0:
			if o+1 >= len(b) || sauts >= 10 {
				return nil, 0, false
			}
			if suite == 0 {
				suite = o + 2
			}
			sauts++
			o = (n&0x3f)<<8 | int(b[o+1])
		case n > 63 || o+1+n > len(b) || long+n > 255:
			return nil, 0, false
		default:
			mots = append(mots, string(b[o+1:o+1+n]))
			long += n + 1
			o += 1 + n
		}
	}
	return nil, 0, false
}

// serviceDNS : « _googlecast._tcp.local » donne « googlecast ».
func serviceDNS(mots []string) string {
	i := slices.IndexFunc(mots, func(m string) bool { return m == "_tcp" || m == "_udp" })
	if i < 1 {
		return ""
	}
	if s, ok := strings.CutPrefix(mots[i-1], "_"); ok && s != "dns-sd" && formeService.MatchString(s) {
		return strings.ToLower(s)
	}
	return ""
}

func lireMDNS(b []byte) *Annonce {
	a := &Annonce{Par: []string{"mdns"}}
	if len(b) < 12 {
		return a
	}
	// Une question peut citer les services des autres : seule une réponse parle de celui qui l'envoie.
	question := b[2]&0x80 == 0
	defer func() {
		switch {
		case question:
		case len(a.Services) > 0:
			for _, s := range a.Services {
				a.dits = append(a.dits, dit{"annonce", s})
			}
		default:
			a.dits = []dit{{"annonce", a.Nom}}
		}
	}()
	n := func(i int) int { return int(binary.BigEndian.Uint16(b[i:])) }
	o := 12
	for range min(n(4), 32) {
		nom, suite, ok := nomDNS(b, o)
		if !ok {
			return a
		}
		if x := (dit{"cherche", serviceDNS(nom)}); question && !slices.Contains(a.dits, x) {
			a.dits = append(a.dits, x)
		}
		o = suite + 4
	}
	if question {
		return a
	}
	for range min(n(6)+n(8)+n(10), 64) {
		nom, suite, ok := nomDNS(b, o)
		if !ok || suite+10 > len(b) {
			return a
		}
		genre, taille, d := n(suite), n(suite+8), suite+10
		if d+taille > len(b) {
			return a
		}
		switch genre {
		case 1: // son adresse : le nom de la machine
			if len(nom) == 2 && nom[1] == "local" && formeNom.MatchString(nom[0]) {
				a.Nom = nom[0]
			}
		case 12:
			s := serviceDNS(nom)
			if s == "" { // la liste de tous ses services
				if cible, _, ok := nomDNS(b, d); ok {
					s = serviceDNS(cible)
				}
			}
			a.Services = ajouterMot(a.Services, s, servicesMax)
		}
		o = d + taille
	}
	return a
}

func lireSSDP(b []byte) *Annonce {
	a := &Annonce{Par: []string{"ssdp"}}
	switch {
	case bytes.HasPrefix(b, []byte("NOTIFY ")):
		s := typeUPnP(entete(b, "NT"))
		a.Services = ajouterMot(nil, s, 1)
		a.dits = []dit{{"annonce", s}}
	case bytes.HasPrefix(b, []byte("M-SEARCH ")):
		a.dits = []dit{{"cherche", typeUPnP(entete(b, "ST"))}}
	}
	return a
}

func typeUPnP(v []byte) string {
	if m := formeUPnP.FindSubmatch(v); m != nil {
		return strings.ToLower(string(m[1]))
	}
	return ""
}

// lireLLMNR : « qui s'appelle ainsi ? », demandé par Windows quand la box ne connaît pas un nom.
func lireLLMNR(b []byte) *Annonce {
	a := &Annonce{Par: []string{"llmnr"}}
	if len(b) >= 12 && b[2]&0x80 == 0 {
		x := dit{sens: "cherche"}
		if nom, _, ok := nomDNS(b, 12); ok && len(nom) > 0 && formeNom.MatchString(nom[0]) {
			x.quoi = nom[0]
		}
		a.dits = []dit{x}
	}
	return a
}

// lireNetBIOS : l'ancêtre de LLMNR. Chaque caractère du nom tient en deux lettres, de A à P.
func lireNetBIOS(b []byte) *Annonce {
	a := &Annonce{Par: []string{"netbios"}}
	if len(b) < 45 || b[2]&0x80 != 0 || b[12] != 32 {
		return a
	}
	x, nom := dit{sens: "cherche"}, []byte{}
	if b[2]>>3&15 == 5 { // il réserve son nom
		x.sens = "annonce"
	}
	for i := 13; i < 43; i += 2 { // le seizième caractère est un code
		h, l := b[i]-'A', b[i+1]-'A'
		if h > 15 || l > 15 {
			return a
		}
		nom = append(nom, h<<4|l)
	}
	if n := strings.TrimRight(string(nom), " "); formeNom.MatchString(n) {
		x.quoi = n
	}
	a.dits = []dit{x}
	return a
}
