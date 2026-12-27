// Le honeypot : de faux services que personne n'a de raison d'utiliser. Un processus à part, sans la clé.
// Il ne donne jamais d'accès. Un mot de passe est effacé dès sa lecture : ni écrit, ni gardé, ni transmis.
// Il n'écoute que sur ordre de l'agent, par un canal local. Le canal se ferme : il se tait aussitôt.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
)

const (
	visiteMax    = 30 * time.Second // durée d'une connexion
	visitesMax   = 32               // en même temps, toutes origines
	groupesMax   = 1024
	premierDelai = 5 * time.Second  // le premier contact part vite…
	premierMax   = 30 * time.Second // …même si l'intrus insiste
	suiteDelai   = 10 * time.Minute // ensuite, un point toutes les 10 minutes
)

type Service struct {
	nom    string
	port   int
	servir func(c net.Conn, noter func(Trace))
}

// Trace : ce qu'on retient d'un visiteur. Jamais un mot de passe.
type Trace struct {
	id              string
	essai           bool // un mot de passe a été essayé
	client, demande string
}

var services = []Service{{"ssh", 22, servirSSH}, {"telnet", 23, servirTelnet}, {"http", 80, servirCamera}, {"smb", 445, func(net.Conn, func(Trace)) {}}, {"ftp", 21, servirFTP}, {"rtsp", 554, servirFlux}}

const (
	clientMax   = 80
	demandeMax  = 60
	demandesMax = 5
)

// ---- Côté agent : le canal local ----

type ordre struct {
	Ecoute string `json:"ecoute"` // « 192.168.1.5/24 », ou vide pour ne rien ouvrir
}
type message struct {
	Contact
	Age int `json:"age"` // secondes écoulées depuis le premier contact
}

// etat : les ports vraiment ouverts, dits après chaque ordre.
type etat struct {
	Pieges []int `json:"pieges"`
}

func (a *Agent) ordreHoneypot() ordre {
	c, _, ok := a.maison()
	a.mu.Lock()
	defer a.mu.Unlock()
	if ok && a.honeypot {
		return ordre{c.Adresse.String()}
	}
	return ordre{}
}

func (a *Agent) tenirCanal(ctx context.Context, chemin string) {
	_ = os.Remove(chemin)
	s, err := net.Listen("unix", chemin)
	if err == nil {
		err = os.Chmod(chemin, 0o666) // l'autre processus a un autre utilisateur ; ce qui arrive par là est vérifié
	}
	if err != nil {
		log.Printf("Canal du honeypot impossible, il restera fermé : %v", err)
		return
	}
	context.AfterFunc(ctx, func() { s.Close() })
	places := make(chan struct{}, 4)
	for {
		c, err := s.Accept()
		if errors.Is(err, net.ErrClosed) {
			return
		}
		if err != nil {
			dormir(ctx, time.Second)
			continue
		}
		select {
		case places <- struct{}{}:
			go func() { a.parlerAuHoneypot(ctx, c); <-places }()
		default:
			c.Close()
		}
	}
}

func (a *Agent) parlerAuHoneypot(ctx context.Context, c net.Conn) {
	ctx, fin := context.WithCancel(ctx)
	defer fin()
	context.AfterFunc(ctx, func() { c.Close() })
	go func() {
		defer fin()
		for dit := (ordre{"?"}); ; {
			if o := a.ordreHoneypot(); o != dit {
				b, _ := json.Marshal(o)
				_ = c.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if _, err := c.Write(append(b, '\n')); err != nil {
					return
				}
				dit = o
			}
			if !dormir(ctx, 2*time.Second) {
				return
			}
		}
	}()
	noter := func(pieges []int) {
		a.mu.Lock()
		defer a.mu.Unlock()
		a.pieges = pieges
	}
	defer noter(nil) // canal fermé : plus aucun piège
	l := bufio.NewScanner(c)
	l.Buffer(make([]byte, 4096), 4096)
	for l.Scan() {
		a.mu.Lock()
		plage, permis := a.plage, a.honeypot
		a.mu.Unlock()
		var e etat
		if json.Unmarshal(l.Bytes(), &e) == nil && e.Pieges != nil {
			noter(slices.DeleteFunc(e.Pieges, func(p int) bool {
				return !slices.ContainsFunc(services, func(s Service) bool { return s.port == p })
			}))
		}
		if x, ok := lireContact(l.Bytes(), plage, time.Now()); ok && permis {
			log.Printf("Honeypot touché : %s, depuis %s", x.Service, x.IP)
			a.contacts.ajouter(x)
			a.reveiller()
		}
		if !dormir(ctx, 200*time.Millisecond) { // un honeypot piraté ne peut pas inonder l'agent
			return
		}
	}
}

// lireContact traite ce que dit le honeypot comme venant d'un inconnu.
func lireContact(b []byte, plage netip.Prefix, t time.Time) (Contact, bool) {
	var m message
	if json.Unmarshal(b, &m) != nil || !plage.IsValid() {
		return Contact{}, false
	}
	x := m.Contact
	connu := slices.ContainsFunc(services, func(s Service) bool { return s.nom == x.Service && s.port == x.Port })
	if !connu || !slices.Contains(adressesDe(plage), x.IP) || m.Age < 0 || m.Age > 3600 || x.Essais < 1 || x.Secondes < 0 {
		return Contact{}, false
	}
	x.Identifiant, x.Client = propre(x.Identifiant, 64), propre(x.Client, clientMax)
	x.Demandes = x.Demandes[:min(len(x.Demandes), demandesMax)]
	for i := range x.Demandes {
		x.Demandes[i] = propre(x.Demandes[i], demandeMax)
	}
	x.Essais, x.Secondes = min(x.Essais, 1_000_000), min(x.Secondes, 3600)
	x.quand = t.Add(-time.Duration(m.Age) * time.Second)
	return x, true
}

// ---- Côté honeypot ----

type cleGroupe struct {
	ip      netip.Addr
	service string
	port    int
}
type groupe struct {
	debut, dernier      time.Time
	identifiant, client string
	demandes            []string
	essais              int
}
type envoi struct {
	t    time.Time
	avec bool // un identifiant avait été dit
}

type Honeypot struct {
	mu      sync.Mutex
	groupes map[cleGroupe]*groupe
	envois  map[cleGroupe]envoi
	places  chan struct{}
	fermer  func()
	visite  atomic.Bool // une visite vient de finir
}

func nouveauHoneypot() *Honeypot {
	return &Honeypot{groupes: map[cleGroupe]*groupe{}, envois: map[cleGroupe]envoi{}, places: make(chan struct{}, visitesMax), fermer: func() {}}
}

func tenirHoneypot(ctx context.Context, chemin string) {
	h := nouveauHoneypot()
	for {
		if c, err := net.Dial("unix", chemin); err == nil {
			h.suivre(ctx, c)
		}
		if !dormir(ctx, 5*time.Second) {
			return
		}
	}
}

// suivre obéit à l'agent tant que le canal est ouvert.
func (h *Honeypot) suivre(ctx context.Context, c net.Conn) {
	ctx, fin := context.WithCancel(ctx)
	defer func() { fin(); h.fermer(); h.fermer = func() {} }()
	context.AfterFunc(ctx, func() { c.Close() })
	go func() {
		defer fin()
		for dormir(ctx, time.Second) {
			// La bibliothèque SSH garde une copie de ce qu'elle a déchiffré. On libère tout de suite cette mémoire,
			// et GODEBUG=clobberfree=1, posé par son service systemd, fait écraser ce qui est libéré.
			if h.visite.Swap(false) {
				runtime.GC()
			}
			for _, m := range h.murs(time.Now()) {
				b, _ := json.Marshal(m)
				_ = c.SetWriteDeadline(time.Now().Add(20 * time.Second))
				if _, err := c.Write(append(b, '\n')); err != nil {
					return
				}
			}
		}
	}()
	l := bufio.NewScanner(c)
	for l.Scan() {
		var o ordre
		if json.Unmarshal(l.Bytes(), &o) != nil {
			return
		}
		h.fermer()
		h.fermer = func() {}
		dire := func(pieges []int) {
			b, _ := json.Marshal(etat{append([]int{}, pieges...)})
			_ = c.SetWriteDeadline(time.Now().Add(20 * time.Second))
			_, _ = c.Write(append(b, '\n')) // canal coupé : la lecture s'arrête aussi
		}
		adresse, err := netip.ParsePrefix(o.Ecoute)
		if err != nil {
			log.Println("Honeypot fermé.")
			dire(nil)
			continue
		}
		// L'agent a déjà choisi, on revérifie : seulement l'adresse de la maison, sur une vraie carte.
		if !slices.ContainsFunc(cartes(), func(c Carte) bool { return c.Adresse == adresse }) {
			log.Printf("Honeypot fermé : %s n'est pas une adresse de la maison.", adresse)
			dire(nil)
			continue
		}
		dire(h.ouvrir(adresse, services))
	}
}

// ouvrir écoute sur une seule adresse. Un port déjà pris par la machine est laissé à la machine.
func (h *Honeypot) ouvrir(adresse netip.Prefix, l []Service) (ports []int) {
	var ecoutes []net.Listener
	for _, s := range l {
		e, err := net.Listen("tcp4", netip.AddrPortFrom(adresse.Addr(), uint16(s.port)).String())
		if err != nil {
			log.Printf("Honeypot : le port %d est déjà pris ou interdit, il est laissé de côté.", s.port)
			continue
		}
		log.Printf("Honeypot : faux %s sur le port %d.", s.nom, s.port)
		ecoutes = append(ecoutes, e)
		ports = append(ports, e.Addr().(*net.TCPAddr).Port)
		go h.accueillir(e, s, adresse)
	}
	h.fermer = func() {
		for _, e := range ecoutes {
			e.Close()
		}
	}
	return ports
}

func (h *Honeypot) accueillir(e net.Listener, s Service, adresse netip.Prefix) {
	for {
		c, err := e.Accept()
		if errors.Is(err, net.ErrClosed) {
			return
		}
		if err != nil {
			time.Sleep(time.Second) // trop de fichiers ouverts, par exemple
			continue
		}
		de, err := netip.ParseAddrPort(c.RemoteAddr().String())
		ip := de.Addr().Unmap()
		// Seule la maison est servie. Une analyse faite par l'agent lui-même ne compte pas.
		if err != nil || !adresse.Masked().Contains(ip) || (ip == adresse.Addr() && !ip.IsLoopback()) {
			c.Close()
			continue
		}
		k := cleGroupe{ip, s.nom, s.port}
		h.noter(k, Trace{})
		select {
		case h.places <- struct{}{}:
			go func() {
				defer func() { c.Close(); h.visite.Store(true); <-h.places }()
				_ = c.SetDeadline(time.Now().Add(visiteMax))
				s.servir(c, func(x Trace) { h.noter(k, x) })
			}()
		default:
			c.Close() // trop de monde : le contact est noté, c'est l'essentiel
		}
	}
}

func (h *Honeypot) noter(k cleGroupe, x Trace) {
	h.mu.Lock()
	defer h.mu.Unlock()
	g, t := h.groupes[k], time.Now()
	if g == nil {
		if len(h.groupes) >= groupesMax {
			return
		}
		g = &groupe{debut: t}
		h.groupes[k] = g
	}
	g.dernier = t
	if x.essai {
		g.essais++
	}
	if g.identifiant == "" {
		g.identifiant = propre(x.id, 64)
	}
	if g.client == "" {
		g.client = propre(x.client, clientMax)
	}
	g.demandes = ajouterMot(g.demandes, propre(x.demande, demandeMax), demandesMax)
}

// murs rend les groupes à transmettre maintenant.
func (h *Honeypot) murs(t time.Time) (l []message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for k, g := range h.groupes {
		avant, suite := h.envois[k]
		pret := t.Sub(g.dernier) >= premierDelai || t.Sub(g.debut) >= premierMax
		// Déjà signalé il y a peu, et rien de nouveau à apprendre : on regroupe.
		if suite && (avant.avec || g.identifiant == "") {
			pret = t.Sub(avant.t) >= suiteDelai
		}
		if !pret {
			continue
		}
		l = append(l, message{Contact{IP: k.ip, Service: k.service, Port: k.port, Identifiant: g.identifiant, Client: g.client, Demandes: g.demandes, Essais: max(1, g.essais),
			Secondes: int(g.dernier.Sub(g.debut).Seconds() + 0.5)}, int(t.Sub(g.debut).Seconds())})
		h.envois[k] = envoi{t, g.identifiant != "" || avant.avec}
		delete(h.groupes, k)
	}
	for k, e := range h.envois {
		if t.Sub(e.t) > suiteDelai && h.groupes[k] == nil {
			delete(h.envois, k)
		}
	}
	return l
}

// ---- Les faux services ----

var cleSSH = sync.OnceValue(func() ssh.Signer {
	_, k, _ := ed25519.GenerateKey(rand.Reader)
	s, err := ssh.NewSignerFromKey(k)
	if err != nil {
		log.Fatal(err)
	}
	return s
})

// oreille garde la première ligne reçue. En SSH, c'est la version du client, dite avant tout chiffrement et tout mot de passe.
type oreille struct {
	net.Conn
	ligne []byte
	finie bool
}

func (o *oreille) Read(b []byte) (int, error) {
	n, err := o.Conn.Read(b)
	for _, x := range b[:n] {
		if o.finie = o.finie || x == '\n' || len(o.ligne) >= clientMax; o.finie {
			break
		}
		o.ligne = append(o.ligne, x)
	}
	return n, err
}

func servirSSH(brute net.Conn, noter func(Trace)) {
	c := &oreille{Conn: brute}
	defer func() {
		if bytes.HasPrefix(c.ligne, []byte("SSH-")) {
			noter(Trace{client: string(c.ligne)})
		}
	}()
	cfg := &ssh.ServerConfig{
		ServerVersion: "SSH-2.0-OpenSSH_9.2p1 Debian-2+deb12u3",
		MaxAuthTries:  4,
		PasswordCallback: func(m ssh.ConnMetadata, mdp []byte) (*ssh.Permissions, error) {
			clear(mdp)
			noter(Trace{id: m.User(), essai: true})
			time.Sleep(time.Second)
			return nil, errors.New("refusé")
		},
		// Appelé aussi pour qui se présente sans mot de passe.
		AuthLogCallback: func(m ssh.ConnMetadata, _ string, _ error) { noter(Trace{id: m.User()}) },
	}
	cfg.AddHostKey(cleSSH())
	// Aucune méthode ne réussit jamais : il n'y a pas de session à ouvrir ensuite.
	if s, _, _, err := ssh.NewServerConn(c, cfg); err == nil {
		s.Close()
	}
}

func servirTelnet(c net.Conn, noter func(Trace)) {
	_, _ = c.Write([]byte{255, 251, 1, 255, 251, 3}) // « je m'occupe de l'écho », comme un vrai
	for range 3 {
		_, _ = c.Write([]byte("\r\nlogin: "))
		id, err := lireLigne(c, true)
		if err != nil {
			return
		}
		noter(Trace{id: string(id)})
		_, _ = c.Write([]byte("\r\nPassword: "))
		if _, err := lireLigne(c, false); err != nil {
			return
		}
		noter(Trace{id: string(id), essai: true})
		time.Sleep(time.Second)
		_, _ = c.Write([]byte("\r\nLogin incorrect\r\n"))
	}
}

// servirFTP demande un nom, puis un mot de passe, et refuse. La ligne du mot de passe est effacée sans être lue.
func servirFTP(c net.Conn, noter func(Trace)) {
	dire := func(s string) { _, _ = c.Write([]byte(s + "\r\n")) }
	dire("220 (vsFTPd 3.0.5)")
	id := ""
	for essais := 0; essais < 3; {
		l, err := lireLigne(c, true)
		if err != nil {
			return
		}
		mot, reste, _ := bytes.Cut(l, []byte(" "))
		switch {
		case bytes.EqualFold(mot, []byte("USER")):
			id = string(reste)
			noter(Trace{id: id})
			dire("331 Please specify the password.")
		case bytes.EqualFold(mot, []byte("PASS")):
			clear(l)
			essais++
			noter(Trace{id: id, essai: true})
			time.Sleep(time.Second)
			dire("530 Login incorrect.")
		case bytes.EqualFold(mot, []byte("QUIT")):
			dire("221 Goodbye.")
			return
		default:
			clear(l)
			dire("530 Please login with USER and PASS.")
		}
	}
}

// lireLigne lit octet par octet. Sans `garder`, chaque octet remplace le précédent et rien n'en reste.
func lireLigne(c net.Conn, garder bool) ([]byte, error) {
	ligne := make([]byte, 0, 64) // jamais agrandie : aucune copie ne traîne
	var b [1]byte
	defer clear(b[:])
	lire := func() (byte, error) { _, err := c.Read(b[:]); return b[0], err }
	for n := 0; n < 512; n++ {
		x, err := lire()
		if err != nil {
			return nil, err
		}
		switch {
		case x == 255: // une commande telnet : deux ou trois octets
			if x, err = lire(); err == nil && x >= 251 && x <= 254 {
				_, err = lire()
			}
			if err != nil {
				return nil, err
			}
		case x == '\r' || (x == '\n' && n > 0):
			return ligne, nil
		case x == 0 || x == '\n': // la fin de la touche Entrée précédente
		case garder && len(ligne) < 64:
			ligne = append(ligne, x)
		}
	}
	return nil, errors.New("ligne trop longue")
}

const pageCamera = `<!doctype html><html><head><meta charset="utf-8"><title>IP Camera</title></head><body style="font-family:sans-serif;text-align:center;margin-top:12vh">
<h2>Network Camera</h2><p>{}</p><form method="post" action="/login.cgi"><p><input name="username" placeholder="User name"></p><p><input name="password" type="password" placeholder="Password"></p><p><button>Login</button></p></form></body></html>`

// servirCamera répond une page fixe à une seule demande. Tout tient dans un tampon, effacé à la fin.
func servirCamera(c net.Conn, noter func(Trace)) {
	b := make([]byte, 8192)
	defer clear(b)
	n := lireDemande(c, b)
	dit := "Please log in"
	noter(Trace{client: string(entete(b[:n], "User-Agent")), demande: pageDemandee(b[:n])})
	if id, essai := identifiantWeb(b[:n]); essai {
		noter(Trace{id: id, essai: true})
		time.Sleep(time.Second)
		dit = "Wrong user name or password"
	}
	page := bytes.Replace([]byte(pageCamera), []byte("{}"), []byte(dit), 1)
	_, _ = c.Write(append([]byte("HTTP/1.1 200 OK\r\nServer: Boa/0.94.14rc21\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+strconv.Itoa(len(page))+"\r\n\r\n"), page...))
}

// servirFlux imite une caméra qui demande un mot de passe pour montrer ses images.
func servirFlux(c net.Conn, noter func(Trace)) {
	b := make([]byte, 4096)
	defer clear(b)
	for range 4 {
		n := lireDemande(c, b)
		page := pageDemandee(b[:n])
		if page == "" {
			return
		}
		noter(Trace{client: string(entete(b[:n], "User-Agent")), demande: page})
		statut, plus := "401 Unauthorized", "WWW-Authenticate: Basic realm=\"IP Camera\"\r\n"
		if len(entete(b[:n], "Authorization")) > 0 {
			id, _ := identifiantWeb(b[:n])
			noter(Trace{id: id, essai: true})
			time.Sleep(time.Second)
		} else if bytes.HasPrefix(b[:n], []byte("OPTIONS ")) {
			statut, plus = "200 OK", "Public: OPTIONS, DESCRIBE, SETUP, PLAY\r\n"
		}
		suite, _ := strconv.Atoi(string(entete(b[:n], "CSeq")))
		clear(b)
		if _, err := c.Write([]byte("RTSP/1.0 " + statut + "\r\nCSeq: " + strconv.Itoa(suite) + "\r\n" + plus + "\r\n")); err != nil {
			return
		}
	}
}

func lireDemande(c net.Conn, b []byte) (n int) {
	for n < len(b) && !demandeComplete(b[:n]) {
		k, err := c.Read(b[n:])
		n += k
		if err != nil {
			break
		}
	}
	return n
}

// pageDemandee : « GET /login.cgi ». Sans ce qui suit le « ? » ni ce qui précède un « @ » : un mot de passe peut s'y trouver.
func pageDemandee(b []byte) string {
	l, _, _ := bytes.Cut(b, []byte("\r\n"))
	mots := bytes.Split(l, []byte(" "))
	if len(mots) != 3 || !formeMethode.Match(mots[0]) {
		return ""
	}
	page := mots[1]
	page = page[bytes.LastIndexByte(page, '@')+1:]
	page, _, _ = bytes.Cut(page, []byte("?"))
	if _, apres, ok := bytes.Cut(page, []byte("://")); ok {
		page = apres
	}
	if i := bytes.IndexByte(page, '/'); i >= 0 {
		page = page[i:]
	} else {
		page = nil
	}
	return string(mots[0]) + " " + string(page[:min(len(page), 4*demandeMax)])
}

var formeMethode = regexp.MustCompile(`^[A-Z_]{1,20}$`)

func entete(b []byte, nom string) []byte {
	tete, _, _ := bytes.Cut(b, []byte("\r\n\r\n"))
	for l := range bytes.SplitSeq(tete, []byte("\r\n")) {
		if k, v, ok := bytes.Cut(l, []byte(":")); ok && bytes.EqualFold(k, []byte(nom)) {
			return bytes.TrimSpace(v)
		}
	}
	return nil
}

func demandeComplete(b []byte) bool {
	_, corps, ok := bytes.Cut(b, []byte("\r\n\r\n"))
	n, _ := strconv.Atoi(string(entete(b, "Content-Length")))
	return ok && len(corps) >= n
}

// identifiantWeb ne sort du tampon que l'identifiant, jamais ce qui le suit.
func identifiantWeb(b []byte) (id string, essai bool) {
	if genre, v, ok := bytes.Cut(entete(b, "Authorization"), []byte(" ")); ok && bytes.EqualFold(genre, []byte("basic")) {
		clair := make([]byte, base64.StdEncoding.DecodedLen(len(v)))
		defer clear(clair)
		n, err := base64.StdEncoding.Decode(clair, v)
		if nom, _, ok := bytes.Cut(clair[:n], []byte(":")); ok && err == nil {
			return string(nom[:min(len(nom), 256)]), true
		}
		return "", true
	}
	if !bytes.HasPrefix(b, []byte("POST ")) {
		return "", false
	}
	_, corps, _ := bytes.Cut(b, []byte("\r\n\r\n"))
	for champ := range bytes.SplitSeq(corps, []byte("&")) {
		k, v, _ := bytes.Cut(champ, []byte("="))
		if slices.Contains([]string{"username", "user", "login", "usr", "name"}, string(k[:min(len(k), 16)])) {
			id, _ = url.QueryUnescape(string(v[:min(len(v), 256)]))
			return id, true
		}
	}
	return "", true
}
