// Le dialogue avec Vigie : relier, envoyer un relevé, garder ce qui n'est pas parti. Voir docs/protocole-agent.md.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	periodeCourte = 10 * time.Second
	attenteMax    = 2 * time.Minute
	tailleMax     = 1 << 20
	fileMax       = 200
)

var errRevoque = errors.New("agent révoqué")

type Config struct {
	Adresse string `json:"adresse"`
	ID      string `json:"id"`
	Cle     string `json:"cle"`
}

// ---- La porte de Vigie ----

type Porte struct {
	adresse, cle string
	client       *http.Client
}

var tailscale = []netip.Prefix{netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("fd7a:115c:a1e0::/48")}

// dejaChiffre : le réseau Tailscale, ou la machine elle-même. Les seuls endroits où http:// est accepté.
func dejaChiffre(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsLoopback() || tailscale[0].Contains(ip) || tailscale[1].Contains(ip)
}

func nouvellePorte(adresse, cle string) (*Porte, error) {
	u, err := url.Parse(strings.TrimRight(strings.TrimSpace(adresse), "/"))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") {
		return nil, errors.New("cette adresse n'est pas celle de Vigie : elle commence par https://")
	}
	d := &net.Dialer{Timeout: 10 * time.Second}
	// Proxy absent : une variable d'environnement ne détourne pas la clé.
	t := &http.Transport{DialContext: d.DialContext, TLSHandshakeTimeout: 10 * time.Second, IdleConnTimeout: 30 * time.Second}
	if u.Scheme == "http" {
		t.DialContext = func(ctx context.Context, reseau, cible string) (net.Conn, error) {
			return connecterEnClair(ctx, d, reseau, cible)
		}
	}
	return &Porte{u.String(), cle, &http.Client{Transport: t, Timeout: 30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

// connecterEnClair résout le nom elle-même et se connecte à l'adresse vérifiée : le nom ne peut pas changer de sens entre les deux.
func connecterEnClair(ctx context.Context, d *net.Dialer, reseau, cible string) (net.Conn, error) {
	hote, port, err := net.SplitHostPort(cible)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", hote)
	if err != nil {
		return nil, err
	}
	refus := errors.New("http:// refusé : rien ne chiffre cette connexion. Utilise https://, ou passe par Tailscale")
	for _, ip := range ips {
		if !dejaChiffre(ip) {
			return nil, refus
		}
	}
	err = refus
	for _, ip := range ips {
		var c net.Conn
		if c, err = d.DialContext(ctx, reseau, net.JoinHostPort(ip.String(), port)); err != nil {
			continue
		}
		// Tailscale arrêté, une adresse 100.x partirait en clair vers l'opérateur. On vérifie donc aussi par où ça sort.
		if ici, e := netip.ParseAddrPort(c.LocalAddr().String()); e != nil || !dejaChiffre(ici.Addr()) {
			c.Close()
			return nil, refus
		}
		return c, nil
	}
	return nil, err
}

func (p *Porte) appeler(ctx context.Context, chemin string, demande, reponse any) (int, error) {
	corps, err := json.Marshal(demande)
	if err != nil {
		return 0, err
	}
	r, err := http.NewRequestWithContext(ctx, "POST", p.adresse+chemin, bytes.NewReader(corps))
	if err != nil {
		return 0, err
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("User-Agent", "vigie-agent/"+version)
	if p.cle != "" {
		r.Header.Set("Authorization", "Bearer "+p.cle)
	}
	rep, err := p.client.Do(r)
	if err != nil {
		return 0, err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return rep.StatusCode, fmt.Errorf("Vigie a répondu %d", rep.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(rep.Body, tailleMax))
	if err != nil {
		return 0, err
	}
	if json.Unmarshal(b, reponse) != nil {
		return 200, errors.New("la réponse de Vigie est illisible")
	}
	return 200, nil
}

var formeCode = regexp.MustCompile(`^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$`)

func lier(ctx context.Context, adresse, code, dossier string) error {
	code = strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(code))
	if !formeCode.MatchString(code) {
		return errors.New("ce code n'est pas complet : il a 8 caractères, comme ABCD-EFGH")
	}
	p, err := nouvellePorte(adresse, "")
	if err != nil {
		return err
	}
	nom, _ := os.Hostname()
	var r struct{ ID, Cle string }
	statut, err := p.appeler(ctx, "/lier", map[string]string{"code": code[:4] + "-" + code[4:], "nom": propre(nom, 60), "systeme": runtime.GOOS + "-" + runtime.GOARCH, "version": version}, &r)
	switch {
	case statut == 403:
		return errors.New("code refusé : il a déjà servi, ou il a plus de 15 minutes. Demandes-en un autre dans Vigie")
	case statut == 429:
		return errors.New("trop d'essais : attends quelques minutes, puis demande un nouveau code dans Vigie")
	case err != nil:
		return fmt.Errorf("Vigie ne répond pas comme prévu : %w", err)
	case r.ID == "" || len(r.Cle) < 32 || len(r.Cle) > 200:
		return errors.New("la réponse de Vigie est illisible")
	}
	b, _ := json.Marshal(Config{p.adresse, r.ID, r.Cle})
	if err := os.MkdirAll(dossier, 0o700); err != nil {
		return err
	}
	// Écrit à côté puis renommé : une ancienne clé reste entière si l'écriture échoue. CreateTemp crée en 0600.
	f, err := os.CreateTemp(dossier, ".agent-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return err
	}
	if err := os.Rename(f.Name(), filepath.Join(dossier, "agent.json")); err != nil {
		return err
	}
	fmt.Println("Cette machine est reliée à Vigie.")
	return nil
}

// ---- Le relevé ----

type (
	Coupure struct {
		Debut int64 `json:"debut"`
		Fin   int64 `json:"fin"`
		de, a time.Time
	}
	Qualite struct {
		Ms     int `json:"ms"`
		Pertes int `json:"pertes"`
	}
	Appareil struct {
		IP      netip.Addr `json:"ip"`
		MAC     string     `json:"mac"`
		Nom     string     `json:"nom,omitempty"`
		Latence *int       `json:"latence,omitempty"`
		Ports   []int      `json:"ports,omitzero"` // absent : pas regardé cette fois. Vide : rien d'ouvert.
	}
	Alerte struct {
		Genre    string     `json:"genre"`
		T        int64      `json:"t"`
		IP       netip.Addr `json:"ip,omitzero"`
		MAC      string     `json:"mac"`
		Adresses int        `json:"adresses,omitempty"`
		Ports    int        `json:"ports,omitempty"`
		Nmap     bool       `json:"nmap,omitempty"`
		Avant    string     `json:"avant,omitempty"` // la MAC entendue d'abord pour la box
		Secondes int        `json:"secondes,omitempty"`
		quand    time.Time
	}
	Contact struct {
		T           int64      `json:"t"`
		IP          netip.Addr `json:"ip"`
		Service     string     `json:"service"`
		Port        int        `json:"port"`
		Identifiant string     `json:"identifiant"`
		Client      string     `json:"client,omitempty"`   // le programme utilisé, tel qu'il se présente
		Demandes    []string   `json:"demandes,omitempty"` // les pages ou commandes demandées
		Essais      int        `json:"essais"`
		Secondes    int        `json:"secondes"`
		quand       time.Time
	}
	Resultat struct {
		Tache  int64  `json:"tache"`
		Brut   any    `json:"brut,omitempty"`
		Erreur string `json:"erreur,omitempty"`
	}
	Releve struct {
		Version   string     `json:"version"`
		T         int64      `json:"t"`
		Complet   bool       `json:"complet"`
		Internet  bool       `json:"internet"`
		Coupures  []Coupure  `json:"coupures"`
		Box       *Qualite   `json:"box,omitempty"`
		Appareils []Appareil `json:"appareils"`
		Annonces  []Annonce  `json:"annonces,omitempty"` // dans un relevé complet
		Journal   []Ligne    `json:"journal,omitempty"`  // dans un relevé complet
		Alertes   []Alerte   `json:"alertes"`
		Honeypot  []Contact  `json:"honeypot"`
		Resultats []Resultat `json:"resultats"`
		Maj       *EchecMaj  `json:"maj,omitempty"`     // la dernière mise à jour a échoué
		Systeme   *Systeme   `json:"systeme,omitempty"` // dans un relevé complet
		Ecoute    string     `json:"ecoute,omitempty"`  // « ok », ou pourquoi l'agent n'entend pas le réseau. Absent : pas encore essayé.
		Pieges    []int      `json:"pieges,omitzero"`   // les ports ouverts par le honeypot. Absent : il n'est pas demandé.
	}
	Reponse struct {
		Plage    string  `json:"plage"`
		Box      string  `json:"box"`
		Honeypot bool    `json:"honeypot"`
		Taches   []Tache `json:"taches"`
		Maj      string  `json:"maj"` // la version que tu as acceptée, ou rien
	}
)

// File garde ce qui n'est pas encore parti. Pleine, elle refuse le nouveau : un intrus bavard n'efface pas ses premières traces.
type File[T any] struct {
	mu sync.Mutex
	l  []T
}

func (f *File[T]) ajouter(x T) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.l) < fileMax {
		f.l = append(f.l, x)
	}
}
func (f *File[T]) premiers(n int) []T {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]T{}, f.l[:min(n, len(f.l))]...)
}
func (f *File[T]) retirer(n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.l = append([]T{}, f.l[n:]...)
}

type Agent struct {
	porte     *Porte
	alertes   File[Alerte]
	contacts  File[Contact]
	coupures  File[Coupure]
	resultats File[Resultat]
	carnet    Carnet
	registre  Registre
	reveil    chan struct{}
	taches    chan Tache

	mu         sync.Mutex
	plage      netip.Prefix // la maison, confirmée par Vigie. Avant ça, l'agent ne balaie rien.
	box        netip.Addr
	honeypot   bool
	coupe      bool
	inventaire *Inventaire
	enCours    map[int64]bool
	vus        map[netip.Addr]*vu
	plageDite  string
	ecoute     string // ce que dit le relevé : voir Releve
	pieges     []int

	canal       string // dossier partagé avec le honeypot et la mise à jour
	vivant      bool
	majDemandee time.Time
}

func nouvelAgent(p *Porte) *Agent {
	return &Agent{porte: p, reveil: make(chan struct{}, 1), taches: make(chan Tache, 20), enCours: map[int64]bool{}, vus: map[netip.Addr]*vu{}, plageDite: "?", canal: dossierCanal}
}

// reveiller demande un envoi tout de suite.
func (a *Agent) reveiller() {
	select {
	case a.reveil <- struct{}{}:
	default:
	}
}

// dialoguer envoie un relevé toutes les 10 secondes, ou dès qu'il y a du nouveau. Vigie muette : on espace jusqu'à 2 minutes.
func (a *Agent) dialoguer(ctx context.Context) error {
	for echecs := 0; ; {
		err := a.envoyer(ctx)
		if errors.Is(err, errRevoque) {
			return err
		}
		if err != nil && ctx.Err() == nil {
			if echecs == 0 {
				log.Printf("Vigie ne répond pas, l'agent garde ses notes et réessaie : %v", err)
			}
			echecs++
			if !dormir(ctx, attente(echecs)) {
				return nil
			}
			continue
		}
		if echecs > 0 {
			log.Println("Vigie répond de nouveau.")
			echecs = 0
		}
		if !dormir(ctx, time.Second) { // même réveillé sans arrêt, un envoi par seconde au plus
			return nil
		}
		select {
		case <-ctx.Done():
			return nil
		case <-a.reveil:
		case <-time.After(periodeCourte - time.Second):
		}
	}
}

// attente : 20 s, 40 s, 80 s, puis 2 minutes, avec un peu de hasard pour que deux maisons n'appellent pas ensemble.
func attente(echecs int) time.Duration {
	d := min(periodeCourte<<min(echecs, 5), attenteMax)
	return d + rand.N(d/5)
}

func (a *Agent) envoyer(ctx context.Context) error {
	r := Releve{Version: version, Appareils: []Appareil{}, Coupures: a.coupures.premiers(fileMax), Alertes: a.alertes.premiers(fileMax),
		Honeypot: a.contacts.premiers(fileMax), Resultats: a.resultats.premiers(10)}
	a.mu.Lock()
	r.Internet, r.Ecoute = !a.coupe, a.ecoute
	if a.honeypot {
		r.Pieges = append([]int{}, a.pieges...)
	}
	inv := a.inventaire
	a.inventaire = nil
	a.mu.Unlock()
	var pris groupesDits
	if inv != nil && time.Since(inv.quand) < 30*time.Second { // plus vieux, il ne dirait plus qui est là maintenant
		r.Complet, r.Box, r.Appareils = true, &inv.box, inv.appareils
		r.Systeme, r.Annonces = lireSysteme(dossierSysteme), a.carnet.liste(time.Now())
		pris, r.Journal = a.registre.prendre()
	}
	// Chaque date se déduit du temps écoulé : si l'horloge de la machine saute entre-temps, l'écart avec `t` reste juste.
	maintenant := time.Now()
	date := func(t time.Time) int64 { return maintenant.UnixMilli() - maintenant.Sub(t).Milliseconds() }
	r.T = maintenant.UnixMilli()
	for i := range r.Coupures {
		r.Coupures[i].Debut, r.Coupures[i].Fin = date(r.Coupures[i].de), date(r.Coupures[i].a)
	}
	for i := range r.Alertes {
		r.Alertes[i].T = date(r.Alertes[i].quand)
	}
	for i, x := range r.Journal {
		r.Journal[i].Debut, r.Journal[i].Fin, r.Journal[i].Fois = date(x.compte.de), date(x.compte.a), x.compte.fois
	}
	for i := range r.Honeypot {
		r.Honeypot[i].T = date(r.Honeypot[i].quand)
	}
	if r.Maj = echecMaj(dossierMaj); r.Maj != nil {
		r.Maj.T = date(r.Maj.quand)
	}
	if r.Systeme != nil && !r.Systeme.listes.IsZero() {
		r.Systeme.Listes = date(r.Systeme.listes)
	}
	var rep Reponse
	statut, err := a.porte.appeler(ctx, "/releve", r, &rep)
	if statut == 401 {
		return errRevoque
	}
	if statut != 200 {
		a.registre.rendre(pris)
		return err
	}
	a.coupures.retirer(len(r.Coupures))
	a.alertes.retirer(len(r.Alertes))
	a.contacts.retirer(len(r.Honeypot))
	a.resultats.retirer(len(r.Resultats))
	a.mu.Lock()
	for _, x := range r.Resultats {
		delete(a.enCours, x.Tache)
	}
	for _, x := range r.Appareils {
		if v := a.vus[x.IP]; v != nil && x.Ports != nil {
			v.envoye = true
		}
	}
	a.mu.Unlock()
	if err != nil {
		return err
	}
	if !a.vivant { // témoin attendu par la mise à jour : cette version parle bien à Vigie
		a.vivant = os.WriteFile(filepath.Join(a.canal, "vivant"), []byte(version), 0o644) == nil
	}
	a.obeir(rep)
	return nil
}

// obeir applique la réponse de Vigie. Elle vient du réseau : tout est vérifié.
func (a *Agent) obeir(r Reponse) {
	plage, err := netip.ParsePrefix(r.Plage)
	if err == nil {
		plage = plage.Masked()
	}
	ok := err == nil && plageAcceptee(plage)
	if ok {
		_, ok = choisirCarte(cartes(), plage)
	}
	box, err := netip.ParseAddr(r.Box)
	if err != nil || !plage.Contains(box) {
		box = netip.Addr{} // la passerelle de la carte servira de box
	}
	a.mu.Lock()
	if a.plageDite != r.Plage || ok != a.plage.IsValid() {
		if ok {
			log.Printf("La maison est %s.", plage)
		} else {
			log.Printf("Vigie parle de la plage %q, qui n'est celle d'aucune carte de cette machine. L'agent n'observe rien.", propre(r.Plage, 40))
		}
	}
	a.plageDite, a.box, a.honeypot, a.plage = r.Plage, box, r.Honeypot, netip.Prefix{}
	if ok {
		a.plage = plage
	}
	a.mu.Unlock()
	a.demanderMaj(r.Maj)
	for _, t := range r.Taches[:min(len(r.Taches), 20)] {
		a.recevoir(t)
	}
}

// maison rend la carte réseau de la maison et l'adresse de la box. Faux tant que Vigie n'a pas confirmé la plage, ou si la carte a disparu.
func (a *Agent) maison() (Carte, netip.Addr, bool) {
	a.mu.Lock()
	plage, box := a.plage, a.box
	a.mu.Unlock()
	if !plage.IsValid() {
		return Carte{}, box, false
	}
	c, ok := choisirCarte(cartes(), plage)
	if !box.IsValid() {
		box = c.Passerelle
	}
	return c, box, ok
}

// propre garde un texte d'une ligne, sans caractère invisible ni de commande.
func propre(s string, n int) string {
	s = strings.Map(func(r rune) rune {
		if !unicode.IsPrint(r) || r == unicode.ReplacementChar {
			return ' '
		}
		return r
	}, s[:min(len(s), 4*n)])
	r := []rune(strings.Join(strings.Fields(s), " "))
	return string(r[:min(len(r), n)])
}
