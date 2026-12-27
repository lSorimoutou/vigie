// La sécurité du réseau : quelqu'un qui cherche les machines de la maison, qui essaie les portes de celle-ci,
// qui distribue des adresses, ou qui se fait passer pour la box. Et ce que les appareils annoncent à tous (annonces.go).
// Il faut le droit CAP_NET_RAW. Un filtre dans le noyau ne laisse passer que l'ARP, le DHCP, les annonces envoyées à tout le monde,
// et le premier paquet d'une connexion vers cette machine : l'agent ne peut pas voir le reste du trafic, même par erreur.
package main

import (
	"context"
	"encoding/binary"
	"log"
	"net"
	"net/netip"
	"os"
	"slices"
	"strings"
	"syscall"
	"time"
)

const (
	seuilBalayage   = 40               // adresses différentes…
	seuilPorts      = 10               // …ou ports différents de cette machine…
	fenetreBalayage = 60 * time.Second // …demandés en ce temps
	delaiBalayage   = 3 * time.Second  // on attend un peu pour compter mieux
	silenceAlerte   = time.Hour        // la même alerte pour le même appareil
	sourcesMax      = 512
	alertesParGenre = 128 // retenues en même temps, pour ne pas les répéter
	portsMax        = 2000
)

type MAC [6]byte

func (m MAC) String() string { return net.HardwareAddr(m[:]).String() }

// Trame : ce qu'on retient d'une trame. Un message ARP (de, cible), une réponse DHCP (de, serveur),
// un premier paquet TCP (de, port) ou une annonce.
type Trame struct {
	dhcp, reponse bool // réponse ARP
	mac, dite     MAC  // qui envoie, et la MAC écrite dans le message ARP
	de, autre     netip.Addr
	tcp, nmap     bool
	port          uint16
	annonce       *Annonce
}

// lireTrame ne fait confiance à aucune longueur annoncée.
func lireTrame(b []byte) (t Trame, ok bool) {
	if len(b) < 14 {
		return t, false
	}
	t.mac = MAC(b[6:12])
	corps := b[14:]
	switch binary.BigEndian.Uint16(b[12:]) {
	case syscall.ETH_P_ARP:
		// Ethernet, IPv4, tailles 6 et 4, puis demande (1) ou réponse (2).
		if len(corps) < 28 || [7]byte(corps) != [7]byte{0, 1, 8, 0, 6, 4, 0} || (corps[7] != 1 && corps[7] != 2) {
			return t, false
		}
		t.reponse, t.dite = corps[7] == 2, MAC(corps[8:14])
		t.de, t.autre = netip.AddrFrom4([4]byte(corps[14:])), netip.AddrFrom4([4]byte(corps[24:]))
		return t, true
	case syscall.ETH_P_IP:
		if len(corps) < 20 || corps[0]>>4 != 4 || binary.BigEndian.Uint16(corps[6:])&0x1fff != 0 {
			return t, false
		}
		t.de = netip.AddrFrom4([4]byte(corps[12:]))
		n := int(corps[0]&15) * 4
		if n < 20 || len(corps) < n+8 {
			return t, false
		}
		t.port = binary.BigEndian.Uint16(corps[n+2:])
		if corps[9] == syscall.IPPROTO_TCP {
			t.tcp, t.autre = true, netip.AddrFrom4([4]byte(corps[16:]))
			return t, lireTCP(&t, corps[n:])
		}
		if corps[9] != syscall.IPPROTO_UDP {
			return t, false
		}
		d := corps[n+8:]
		if binary.BigEndian.Uint16(corps[n:]) != 67 {
			t.annonce = lireAnnonce(t.port, d)
			return t, t.annonce != nil
		}
		t.dhcp = true
		genre := byte(0)
		if !optionsDHCP(d, 2, func(code byte, v []byte) {
			if code == 53 && len(v) == 1 {
				genre = v[0]
			}
			if code == 54 && len(v) == 4 {
				t.autre = netip.AddrFrom4([4]byte(v))
			}
		}) {
			return t, false
		}
		return t, genre == 2 || genre == 5 || genre == 6 // proposition, accord, refus
	}
	return t, false
}

// lireTCP ne garde que le premier paquet d'une connexion, ou un paquet qui n'en ouvre aucune : ceux d'un scan.
func lireTCP(t *Trame, b []byte) bool {
	if len(b) < 20 || b[13]&0x14 != 0 { // ACK ou RST : une connexion déjà en cours
		return false
	}
	// La signature de nmap : une demande avec une seule option et une fenêtre ronde, ou des drapeaux qu'aucun programme normal n'envoie.
	fenetre := binary.BigEndian.Uint16(b[14:])
	t.nmap = b[13]&2 == 0 || (b[12]>>4 == 6 && fenetre >= 1024 && fenetre <= 4096 && fenetre%1024 == 0)
	return true
}

// suivi compte des choses différentes demandées en peu de temps.
type suivi[T comparable] struct {
	vus    map[T]time.Time
	seuilA time.Time // quand le seuil a été dépassé
}

func (s *suivi[T]) noter(x T, quand time.Time, seuil, max int) {
	if s.vus == nil {
		s.vus = map[T]time.Time{}
	}
	if _, deja := s.vus[x]; !deja && len(s.vus) >= max {
		return
	}
	s.vus[x] = quand
	if s.seuilA.IsZero() && len(s.vus) >= seuil {
		s.seuilA = quand
	}
}

// compter oublie ce qui est vieux. Prêt : assez de choses vues, et le temps de bien compter est passé.
func (s *suivi[T]) compter(quand time.Time) (n, secondes int, pret bool) {
	debut, fin := quand, time.Time{}
	for x, t := range s.vus {
		if quand.Sub(t) > fenetreBalayage {
			delete(s.vus, x)
			continue
		}
		if t.Before(debut) {
			debut = t
		}
		if t.After(fin) {
			fin = t
		}
	}
	if s.seuilA.IsZero() || quand.Sub(s.seuilA) < delaiBalayage {
		return 0, 0, false
	}
	return len(s.vus), max(1, int(fin.Sub(debut).Seconds()+0.5)), true
}

type source struct {
	ip     netip.Addr
	cibles suivi[netip.Addr]
	ports  suivi[uint16]
	nmap   int // paquets qui portent sa signature
}

type Detecteur struct {
	plage     netip.Prefix
	miennes   []MAC        // les cartes de cette machine : ses propres balayages ne comptent pas
	legitimes []netip.Addr // qui a le droit de distribuer des adresses : la box
	sources   map[MAC]*source
	macBox    MAC // la première entendue pour l'adresse de la box
	dites     map[string]time.Time
	signaler  func(Alerte)
	annoncer  func(Trame, time.Time)
	registre  *Registre  // le journal du réseau
	moi       netip.Addr // l'adresse de cette machine : tout le monde la cherche, puisqu'elle parle à tout le monde
}

func (d *Detecteur) voir(t Trame, quand time.Time) {
	// Avant tout le reste : une trame peut porter l'adresse de cette machine et mentir dans son message.
	if !t.tcp && !t.dhcp && t.annonce == nil && len(d.legitimes) > 0 && t.de == d.legitimes[0] && t.dite != (MAC{}) {
		if d.macBox == (MAC{}) {
			d.macBox = t.dite
		} else if t.dite != d.macBox && !slices.Contains(d.miennes, t.dite) {
			d.alerter(Alerte{Genre: "usurpation", IP: t.de, MAC: t.dite.String(), Avant: d.macBox.String(), quand: quand})
		}
	}
	if slices.Contains(d.miennes, t.mac) {
		return
	}
	if t.dhcp {
		ip := t.de
		if slices.Contains(d.legitimes, ip) {
			if ip = t.autre; !ip.IsValid() || slices.Contains(d.legitimes, ip) {
				return
			}
		}
		d.inscrire(t, quand)
		d.alerter(Alerte{Genre: "dhcp", IP: ip, MAC: t.mac.String(), quand: quand})
		return
	}
	d.inscrire(t, quand)
	if t.annonce != nil {
		if !d.plage.Contains(t.de) {
			t.de = netip.Addr{} // un appareil qui arrive n'a pas encore d'adresse
		}
		d.annoncer(t, quand)
		return
	}
	if t.reponse || !d.plage.Contains(t.autre) || t.de == t.autre || (t.tcp && !d.plage.Contains(t.de)) {
		return
	}
	s := d.sources[t.mac]
	if s == nil {
		if len(d.sources) >= sourcesMax {
			d.fairePlace()
		}
		s = &source{}
		d.sources[t.mac] = s
	}
	if d.plage.Contains(t.de) {
		s.ip = t.de
	}
	if !t.tcp {
		s.cibles.noter(t.autre, quand, seuilBalayage, 1024)
		return
	}
	s.ports.noter(t.port, quand, seuilPorts, portsMax)
	if t.nmap {
		s.nmap++
	}
}

// fairePlace oublie la source la moins active : des adresses inventées ne cachent pas la machine qui balaie.
func (d *Detecteur) fairePlace() {
	var qui MAC
	mini := -1
	for mac, s := range d.sources {
		if n := len(s.cibles.vus) + len(s.ports.vus); mini < 0 || n < mini {
			if qui, mini = mac, n; n <= 1 {
				break
			}
		}
	}
	delete(d.sources, qui)
}

// tic, chaque seconde : oublie ce qui est vieux, et dit les balayages comptés.
func (d *Detecteur) tic(quand time.Time) {
	for mac, s := range d.sources {
		if n, secondes, pret := s.cibles.compter(quand); pret {
			d.alerter(Alerte{Genre: "balayage", IP: s.ip, MAC: mac.String(), Adresses: n, Secondes: secondes, quand: s.cibles.seuilA})
			s.cibles = suivi[netip.Addr]{}
		}
		if n, secondes, pret := s.ports.compter(quand); pret {
			d.alerter(Alerte{Genre: "ports", IP: s.ip, MAC: mac.String(), Ports: n, Nmap: s.nmap >= seuilPorts/2, Secondes: secondes, quand: s.ports.seuilA})
			s.ports, s.nmap = suivi[uint16]{}, 0
		}
		if len(s.cibles.vus)+len(s.ports.vus) == 0 {
			delete(d.sources, mac)
		}
	}
	for k, t := range d.dites {
		if quand.Sub(t) > silenceAlerte {
			delete(d.dites, k)
		}
	}
}

func (d *Detecteur) alerter(x Alerte) {
	k := x.Genre + x.MAC
	if _, deja := d.dites[k]; deja {
		return
	}
	memes := 0
	for autre := range d.dites {
		if strings.HasPrefix(autre, x.Genre) {
			memes++
		}
	}
	if memes >= alertesParGenre { // par genre : un déluge de fausses alertes n'en fait pas taire d'autres
		return
	}
	d.dites[k] = x.quand
	d.signaler(x)
}

func (a *Agent) ecouterReseau(ctx context.Context) {
	dites := map[string]time.Time{}
	for dit := ""; ; {
		if c, box, ok := a.maison(); ok {
			if err := a.ecouter(ctx, c, box, dites); err != nil {
				a.direEcoute(propre(err.Error(), 200))
				if err.Error() != dit {
					dit = err.Error()
					log.Printf("Écoute du réseau impossible, les scans, les faux serveurs DHCP et les annonces ne seront pas vus : %v", err)
				}
			}
		} else {
			a.direEcoute("aucune carte réseau dans cette maison")
		}
		if !dormir(ctx, 10*time.Second) {
			return
		}
	}
}

// direEcoute : Vigie doit savoir que l'agent est sourd, sinon son silence passerait pour une bonne nouvelle.
func (a *Agent) direEcoute(etat string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.ecoute = etat
}

func (a *Agent) ecouter(ctx context.Context, c Carte, box netip.Addr, dites map[string]time.Time) error {
	f, err := ouvrirEcoute(c.Index)
	if err != nil {
		return err
	}
	defer f.Close()
	if g := rejoindreGroupes(c.Index); g != nil {
		defer g.Close()
	}
	d := &Detecteur{plage: c.plage(), registre: &a.registre, moi: c.Adresse.Addr(), annoncer: func(t Trame, q time.Time) { a.carnet.noter(t.mac, t.de, t.annonce, q) }, legitimes: []netip.Addr{box, c.Passerelle}, sources: map[MAC]*source{}, dites: dites, signaler: func(x Alerte) {
		log.Printf("Alerte %s : %s (%s)", x.Genre, x.IP, x.MAC)
		a.alertes.ajouter(x)
		a.reveiller()
	}}
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if len(i.HardwareAddr) == 6 {
			d.miennes = append(d.miennes, MAC(i.HardwareAddr))
		}
	}
	log.Printf("Écoute du réseau sur %s.", c.Nom)
	a.direEcoute("ok")
	b := make([]byte, 2048)
	for prochain := time.Now(); ctx.Err() == nil; {
		if t := time.Now(); t.After(prochain) {
			d.tic(t)
			prochain = t.Add(time.Second)
			if ici, saBox, ok := a.maison(); !ok || ici.Index != c.Index || ici.Adresse != c.Adresse || saBox != box {
				return nil // la carte ou la box a changé : on recommence avec les bonnes
			}
		}
		_ = f.SetReadDeadline(prochain.Add(time.Millisecond))
		n, err := f.Read(b)
		if os.IsTimeout(err) {
			continue
		}
		if err != nil {
			return err
		}
		if t, ok := lireTrame(b[:n]); ok {
			d.voir(t, time.Now())
		}
	}
	return nil
}

// filtre : laisse passer l'ARP, les réponses DHCP (port source 67), les annonces (vers 67, 137, 1900, 5353, 5355, envoyées à tout le monde)
// et le TCP sans ACK ni RST. Rien de fragmenté. Tout le reste est jeté par le noyau.
var filtre = []syscall.SockFilter{
	{Code: syscall.BPF_LD | syscall.BPF_H | syscall.BPF_ABS, K: 12},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: syscall.ETH_P_ARP, Jt: 19},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: syscall.ETH_P_IP, Jf: 19},
	{Code: syscall.BPF_LD | syscall.BPF_H | syscall.BPF_ABS, K: 20},
	{Code: syscall.BPF_JMP | syscall.BPF_JSET | syscall.BPF_K, K: 0x1fff, Jt: 17},
	{Code: syscall.BPF_LDX | syscall.BPF_B | syscall.BPF_MSH, K: 14},
	{Code: syscall.BPF_LD | syscall.BPF_B | syscall.BPF_ABS, K: 23},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: syscall.IPPROTO_TCP, Jt: 11},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: syscall.IPPROTO_UDP, Jf: 13},
	{Code: syscall.BPF_LD | syscall.BPF_H | syscall.BPF_IND, K: 14},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 67, Jt: 10},
	{Code: syscall.BPF_LD | syscall.BPF_B | syscall.BPF_ABS, K: 0}, // le destinataire : le premier bit dit « tout le monde »
	{Code: syscall.BPF_JMP | syscall.BPF_JSET | syscall.BPF_K, K: 1, Jf: 9},
	{Code: syscall.BPF_LD | syscall.BPF_H | syscall.BPF_IND, K: 16},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 67, Jt: 6},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 137, Jt: 5},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 1900, Jt: 4},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 5353, Jt: 3},
	{Code: syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, K: 5355, Jt: 2, Jf: 3},
	{Code: syscall.BPF_LD | syscall.BPF_B | syscall.BPF_IND, K: 27}, // les drapeaux TCP
	{Code: syscall.BPF_JMP | syscall.BPF_JSET | syscall.BPF_K, K: 0x14, Jt: 1},
	{Code: syscall.BPF_RET | syscall.BPF_K, K: 2048},
	{Code: syscall.BPF_RET | syscall.BPF_K, K: 0},
}

// groupes : sans s'y inscrire, la carte réseau et certains commutateurs jettent ces annonces. L'inscription dure tant que le fichier reste ouvert.
// Aucun port n'est ouvert : les messages n'arrivent que par l'écoute filtrée.
func rejoindreGroupes(carte int) *os.File {
	fd, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_DGRAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return nil
	}
	for _, g := range [][4]byte{{224, 0, 0, 251}, {239, 255, 255, 250}, {224, 0, 0, 252}} {
		if err := syscall.SetsockoptIPMreqn(fd, syscall.IPPROTO_IP, syscall.IP_ADD_MEMBERSHIP, &syscall.IPMreqn{Multiaddr: g, Ifindex: int32(carte)}); err != nil {
			log.Printf("Certaines annonces ne seront pas vues : %v", err)
			break
		}
	}
	return os.NewFile(uintptr(fd), "groupes")
}

func ouvrirEcoute(carte int) (*os.File, error) {
	// Protocole 0 : rien n'arrive avant que le filtre soit posé et la carte choisie.
	fd, err := syscall.Socket(syscall.AF_PACKET, syscall.SOCK_RAW|syscall.SOCK_NONBLOCK|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return nil, os.NewSyscallError("socket", err)
	}
	if err = syscall.AttachLsf(fd, filtre); err == nil {
		tous := binary.NativeEndian.Uint16([]byte{0, syscall.ETH_P_ALL})
		err = syscall.Bind(fd, &syscall.SockaddrLinklayer{Protocol: tous, Ifindex: carte})
	}
	if err != nil {
		syscall.Close(fd)
		return nil, os.NewSyscallError("écoute", err)
	}
	return os.NewFile(uintptr(fd), "reseau"), nil
}
