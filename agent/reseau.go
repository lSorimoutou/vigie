// Ce que l'agent voit de la maison : sa carte réseau, l'inventaire, la latence, les coupures d'Internet.
package main

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"log"
	"math/rand/v2"
	"net"
	"net/netip"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const periodeInventaire = time.Minute

// ---- La carte réseau ----

type Carte struct {
	Nom        string
	Index      int
	MAC        net.HardwareAddr
	Adresse    netip.Prefix // l'adresse de cette machine et la taille de la plage
	Passerelle netip.Addr   // la box, si la route par défaut passe par cette carte
}

func (c Carte) plage() netip.Prefix { return c.Adresse.Masked() }

// virtuelle : tunnels, conteneurs, machines virtuelles et ponts. Jamais la maison.
var virtuelle = regexp.MustCompile(`^(lo|tailscale|docker|podman|br|virbr|vmbr|veth|cni|flannel|cali|lxc|lxd|incus|tun|tap|wg|zt|vmnet|vboxnet|ppp|dummy|ifb)`)

// plageAcceptee : IPv4 privée, de /24 à /30. Une plus grande plage serait trop longue à parcourir.
func plageAcceptee(p netip.Prefix) bool {
	return p.IsValid() && p.Addr().Is4() && p.Addr().IsPrivate() && p.Bits() >= 24 && p.Bits() <= 30
}

var cartes = listerCartes // remplacée dans les tests

func listerCartes() []Carte {
	ifs, err := net.Interfaces()
	if err != nil {
		return nil
	}
	b, _ := os.ReadFile("/proc/self/net/route")
	routes := lireRoutes(string(b))
	var r []Carte
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 || len(i.HardwareAddr) != 6 || virtuelle.MatchString(i.Name) {
			continue
		}
		adresses, _ := i.Addrs()
		for _, x := range adresses {
			p, err := netip.ParsePrefix(x.String())
			if err == nil && plageAcceptee(p) {
				r = append(r, Carte{i.Name, i.Index, i.HardwareAddr, p, routes[i.Name]})
			}
		}
	}
	return r
}

// choisirCarte : celle de cette plage. Câble et Wi-Fi à la fois : celle par où passe Internet.
func choisirCarte(l []Carte, plage netip.Prefix) (Carte, bool) {
	var choix Carte
	for _, c := range l {
		if c.plage() == plage && (choix.Nom == "" || (c.Passerelle.IsValid() && !choix.Passerelle.IsValid())) {
			choix = c
		}
	}
	return choix, choix.Nom != ""
}

// lireRoutes : la passerelle par défaut de chaque carte, d'après /proc/net/route.
func lireRoutes(texte string) map[string]netip.Addr {
	r := map[string]netip.Addr{}
	for l := range strings.Lines(texte) {
		f := strings.Fields(l)
		if len(f) < 8 || f[1] != "00000000" || f[7] != "00000000" {
			continue
		}
		b, err := hex.DecodeString(f[2])
		if err != nil || len(b) != 4 {
			continue
		}
		slices.Reverse(b)
		if ip := netip.AddrFrom4([4]byte(b)); !ip.IsUnspecified() {
			r[f[0]] = ip
		}
	}
	return r
}

// adressesDe : toutes les adresses utilisables de la plage, sans la première ni la dernière.
func adressesDe(p netip.Prefix) []netip.Addr {
	var l []netip.Addr
	for ip := p.Masked().Addr().Next(); p.Contains(ip); ip = ip.Next() {
		l = append(l, ip)
	}
	return l[:max(0, len(l)-1)]
}

// ---- L'inventaire ----

type Inventaire struct {
	quand     time.Time
	box       Qualite
	appareils []Appareil
}

// vu : ce que l'agent sait d'une adresse depuis son démarrage.
type vu struct {
	mac    string
	ports  []int
	envoye bool // Vigie a reçu la liste des ports
	nom    string
	nomA   time.Time
}

func (a *Agent) inventorier(ctx context.Context) {
	for {
		c, box, ok := a.maison()
		if !ok {
			if !dormir(ctx, time.Second) {
				return
			}
			continue
		}
		debut := time.Now()
		inv := a.relever(ctx, c, box)
		if ctx.Err() != nil {
			return
		}
		a.mu.Lock()
		a.inventaire = inv
		a.mu.Unlock()
		a.reveiller()
		if !dormir(ctx, max(time.Second, periodeInventaire-time.Since(debut))) {
			return
		}
	}
}

func (a *Agent) relever(ctx context.Context, c Carte, box netip.Addr) *Inventaire {
	provoquerARP(ctx, c)
	// Le noyau garde un absent en mémoire environ 8 secondes avant de l'effacer de sa table.
	dormir(ctx, 10*time.Second)
	b, _ := os.ReadFile("/proc/self/net/arp")
	presents := lireARP(string(b), c.plage())
	delete(presents, c.Adresse.Addr())
	ips := make([]netip.Addr, 0, len(presents))
	for ip := range presents {
		ips = append(ips, ip)
	}
	slices.SortFunc(ips, netip.Addr.Compare)
	pings := pinger(ctx, ips, 1, 0)
	appareils := parPetitsGroupes(ips, 8, func(ip netip.Addr) Appareil {
		v := a.connaitre(ctx, ip, presents[ip], box)
		x := Appareil{IP: ip, MAC: v.mac, Nom: v.nom}
		if !v.envoye {
			x.Ports = v.ports
		}
		d := pings[ip]
		if len(d) == 0 { // pas de ping : une connexion, acceptée ou refusée, donne aussi le temps de réponse
			if t, repond, _ := toucher(ctx, ip, premierPort(v.ports), time.Second); repond {
				d = []time.Duration{t}
			}
		}
		if len(d) > 0 {
			x.Latence = new(int)
			*x.Latence = enMs(d[0])
		}
		return x
	})
	// Cette machine est aussi un appareil de la maison. Sans elle, Vigie la croirait absente.
	nom, _ := os.Hostname()
	appareils = append(appareils, Appareil{IP: c.Adresse.Addr(), MAC: c.MAC.String(), Nom: propre(nom, 63), Latence: new(int)})
	return &Inventaire{time.Now(), qualite(ctx, box), appareils}
}

// connaitre complète ce qu'on sait d'une adresse : ses ports la première fois, son nom toutes les 10 minutes.
func (a *Agent) connaitre(ctx context.Context, ip netip.Addr, mac string, box netip.Addr) vu {
	a.mu.Lock()
	ancien := a.vus[ip]
	a.mu.Unlock()
	if ancien == nil || ancien.mac != mac { // la même adresse donnée à un autre appareil : tout est à revoir
		ancien = &vu{mac: mac, ports: []int{}}
		for _, p := range parPetitsGroupes(portsReconnus, len(portsReconnus), func(p int) int {
			if _, _, ouvert := toucher(ctx, ip, p, 2*time.Second); ouvert {
				return p
			}
			return 0
		}) {
			if p != 0 {
				ancien.ports = append(ancien.ports, p)
			}
		}
	}
	nom := ancien.nom
	aNommer := ancien.nomA.IsZero() || time.Since(ancien.nomA) > 10*time.Minute
	if aNommer && box.IsValid() {
		if n := nomDonneParLaBox(ctx, box, ip); n != "" {
			nom = n
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if aNommer {
		ancien.nom, ancien.nomA = nom, time.Now()
	}
	a.vus[ip] = ancien
	return *ancien
}

var portsReconnus = []int{80, 443, 554, 631, 4070, 6444, 8009, 9100, 55443, 62078}

func premierPort(l []int) int {
	if len(l) > 0 {
		return l[0]
	}
	return 80
}

// provoquerARP envoie un octet au port « discard » de chaque adresse. Peu importe la réponse : pour l'envoyer, le noyau demande d'abord qui est là.
func provoquerARP(ctx context.Context, c Carte) {
	s, err := net.ListenUDP("udp4", net.UDPAddrFromAddrPort(netip.AddrPortFrom(c.Adresse.Addr(), 0)))
	if err != nil {
		return
	}
	defer s.Close()
	for _, ip := range adressesDe(c.Adresse) {
		if ip != c.Adresse.Addr() {
			_, _ = s.WriteToUDPAddrPort([]byte{0}, netip.AddrPortFrom(ip, 9))
		}
		if !dormir(ctx, 4*time.Millisecond) {
			return
		}
	}
}

// lireARP : les adresses de la plage dont la MAC est connue du noyau (drapeau 0x2).
func lireARP(texte string, plage netip.Prefix) map[netip.Addr]string {
	r := map[netip.Addr]string{}
	for l := range strings.Lines(texte) {
		f := strings.Fields(l)
		if len(f) < 6 {
			continue
		}
		ip, err := netip.ParseAddr(f[0])
		drapeaux, err2 := strconv.ParseUint(f[2], 0, 32)
		mac, err3 := net.ParseMAC(f[3])
		if err != nil || err2 != nil || err3 != nil || drapeaux&2 == 0 || len(mac) != 6 || !plage.Contains(ip) || f[3] == "00:00:00:00:00:00" {
			continue
		}
		r[ip] = mac.String()
	}
	return r
}

// nomDonneParLaBox : il vient du réseau, on ne garde que des lettres, chiffres et tirets.
func nomDonneParLaBox(ctx context.Context, box, ip netip.Addr) string {
	ctx, fin := context.WithTimeout(ctx, 3*time.Second)
	defer fin()
	r := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "udp4", netip.AddrPortFrom(box, 53).String())
	}}
	l, _ := r.LookupAddr(ctx, ip.String())
	if len(l) == 0 {
		return ""
	}
	n := nomSimple.ReplaceAllString(strings.SplitN(l[0], ".", 2)[0], "")
	if strings.EqualFold(n, "none") {
		return ""
	}
	return n[:min(len(n), 63)]
}

var nomSimple = regexp.MustCompile(`[^A-Za-z0-9_-]`)

// ---- La latence ----

func enMs(d time.Duration) int { return int(d.Round(time.Millisecond).Milliseconds()) }

// toucher ouvre une connexion et la ferme aussitôt. Dans la maison, un refus prouve aussi que l'appareil est là.
func toucher(ctx context.Context, ip netip.Addr, port int, delai time.Duration) (t time.Duration, repond, ouvert bool) {
	debut := time.Now()
	c, err := (&net.Dialer{Timeout: delai}).DialContext(ctx, "tcp", netip.AddrPortFrom(ip, uint16(port)).String())
	t = time.Since(debut)
	if err == nil {
		c.Close()
		return t, true, true
	}
	return t, errors.Is(err, syscall.ECONNREFUSED), false
}

// qualite du lien vers la box : cinq mesures.
func qualite(ctx context.Context, box netip.Addr) Qualite {
	if !box.IsValid() {
		return Qualite{0, 100}
	}
	d := pinger(ctx, []netip.Addr{box}, 5, 200*time.Millisecond)[box]
	for i := 0; len(d) == 0 && i < 5; i++ { // la box ignore les pings, ou l'agent n'a pas le droit d'en envoyer
		var l []time.Duration
		for range 5 {
			if t, repond, _ := toucher(ctx, box, []int{80, 443, 53, 22, 8080}[i], time.Second); repond {
				l = append(l, t)
			} else if len(l) == 0 {
				break // ce port est muet, on essaie le suivant
			}
		}
		d = l
	}
	return resumer(d, 5)
}

func resumer(d []time.Duration, n int) Qualite {
	if len(d) == 0 {
		return Qualite{0, 100}
	}
	d = slices.Sorted(slices.Values(d))
	return Qualite{enMs(d[len(d)/2]), 100 * (n - len(d)) / n}
}

// pinger envoie n pings à chaque adresse. Sans le droit CAP_NET_RAW, il rend une réponse vide.
func pinger(ctx context.Context, ips []netip.Addr, n int, ecart time.Duration) map[netip.Addr][]time.Duration {
	r := map[netip.Addr][]time.Duration{}
	s, err := net.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return r
	}
	defer s.Close()
	id := uint16(rand.Uint32())
	type cle struct {
		ip  netip.Addr
		seq uint16
	}
	var mu sync.Mutex
	partis := map[cle]time.Time{}
	fini := make(chan struct{})
	go func() {
		defer close(fini)
		b := make([]byte, 1500)
		for {
			l, de, err := s.ReadFrom(b)
			if err != nil {
				return
			}
			adr, ok := de.(*net.IPAddr)
			if !ok || l < 8 || b[0] != 0 || b[1] != 0 || binary.BigEndian.Uint16(b[4:]) != id {
				continue
			}
			ip, _ := netip.AddrFromSlice(adr.IP)
			k := cle{ip.Unmap(), binary.BigEndian.Uint16(b[6:])}
			mu.Lock()
			if t, ok := partis[k]; ok {
				r[k.ip] = append(r[k.ip], time.Since(t))
				delete(partis, k)
			}
			mu.Unlock()
		}
	}()
	for seq := range n {
		for _, ip := range ips {
			m := []byte{8, 0, 0, 0, 0, 0, 0, 0}
			binary.BigEndian.PutUint16(m[4:], id)
			binary.BigEndian.PutUint16(m[6:], uint16(seq))
			binary.BigEndian.PutUint16(m[2:], controle(m))
			mu.Lock()
			partis[cle{ip, uint16(seq)}] = time.Now()
			mu.Unlock()
			_, _ = s.WriteTo(m, &net.IPAddr{IP: ip.AsSlice()})
			dormir(ctx, time.Millisecond)
		}
		if seq < n-1 {
			dormir(ctx, ecart)
		}
	}
	_ = s.SetReadDeadline(time.Now().Add(1500 * time.Millisecond))
	<-fini
	return r
}

// controle : la somme de contrôle d'un message ICMP de longueur paire.
func controle(b []byte) uint16 {
	var s uint32
	for i := 0; i+1 < len(b); i += 2 {
		s += uint32(b[i])<<8 | uint32(b[i+1])
	}
	s = s>>16 + s&0xffff
	return ^uint16(s + s>>16)
}

// ---- Les coupures d'Internet ----

type Veille struct {
	doutes int
	debut  time.Time
}

func (v *Veille) coupe() bool { return v.doutes >= 2 }

// noter rend la coupure quand elle se termine. Box muette : ce n'est pas une coupure d'Internet, on ne compte pas.
func (v *Veille) noter(internet, box bool, t time.Time) (Coupure, bool) {
	if internet {
		c, finie := Coupure{de: v.debut, a: t}, v.coupe()
		v.doutes = 0
		return c, finie
	}
	if box {
		if v.doutes == 0 {
			v.debut = t
		}
		v.doutes++
	} else if !v.coupe() {
		v.doutes = 0
	}
	return Coupure{}, false
}

var temoins = []netip.Addr{netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr("9.9.9.9")}

func (a *Agent) veillerInternet(ctx context.Context) {
	var v Veille
	for {
		if _, box, ok := a.maison(); ok {
			t := time.Now()
			reponses := parPetitsGroupes(temoins, 2, func(ip netip.Addr) bool {
				_, _, ouvert := toucher(ctx, ip, 443, 4*time.Second)
				return ouvert
			})
			internet := reponses[0] || reponses[1]
			boxLa := internet || qualite(ctx, box).Pertes < 100
			if ctx.Err() != nil {
				return
			}
			avant := v.coupe()
			if c, finie := v.noter(internet, boxLa, t); finie {
				a.coupures.ajouter(c)
				log.Println("Internet est revenu.")
			} else if v.coupe() && !avant {
				log.Println("Internet ne répond plus, la box si.")
			}
			a.mu.Lock()
			a.coupe = v.coupe()
			a.mu.Unlock()
		}
		d := 30 * time.Second
		if v.doutes > 0 {
			d = periodeCourte
		}
		if !dormir(ctx, d) {
			return
		}
	}
}

// parPetitsGroupes applique f à chaque élément, n à la fois, pour ne pas saturer le Wi-Fi de la maison.
func parPetitsGroupes[T, R any](l []T, n int, f func(T) R) []R {
	r := make([]R, len(l))
	places := make(chan struct{}, n)
	var tous sync.WaitGroup
	for i, x := range l {
		places <- struct{}{}
		tous.Go(func() {
			defer func() { <-places }()
			r[i] = f(x)
		})
	}
	tous.Wait()
	return r
}
