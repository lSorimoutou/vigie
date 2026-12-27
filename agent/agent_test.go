package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

var (
	ctx    = context.Background()
	ip     = netip.MustParseAddr
	plage  = netip.MustParsePrefix("10.99.0.0/24")
	carteM = Carte{"eth0", 2, net.HardwareAddr{2, 0, 0, 0, 0, 5}, netip.MustParsePrefix("10.99.0.5/24"), ip("10.99.0.1")}
)

// fausseVigie répond avec `reponse` et garde tout ce qu'elle reçoit.
type fausseVigie struct {
	*httptest.Server
	mu      sync.Mutex
	statut  int
	reponse string
	recus   []string
}

func (v *fausseVigie) regler(statut int, reponse string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.statut, v.reponse = statut, reponse
}
func (v *fausseVigie) dernier(t *testing.T) (r Releve) {
	t.Helper()
	v.mu.Lock()
	defer v.mu.Unlock()
	if len(v.recus) == 0 || json.Unmarshal([]byte(v.recus[len(v.recus)-1]), &r) != nil {
		t.Fatal("rien de lisible reçu")
	}
	return r
}

func preparer(t *testing.T, reponse string) (*fausseVigie, *Agent) {
	t.Helper()
	v := &fausseVigie{statut: 200, reponse: reponse}
	v.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		v.mu.Lock()
		defer v.mu.Unlock()
		if r.Method != "POST" || r.URL.Path != "/releve" || r.Header.Get("authorization") != "Bearer cle-temoin" {
			t.Errorf("appel inattendu : %s %s", r.Method, r.URL)
		}
		v.recus = append(v.recus, string(b))
		w.WriteHeader(v.statut)
		io.WriteString(w, v.reponse)
	}))
	t.Cleanup(v.Close)
	cartes = func() []Carte { return []Carte{carteM} }
	t.Cleanup(func() { cartes = listerCartes })
	p, err := nouvellePorte(v.URL, "cle-temoin")
	if err != nil {
		t.Fatal(err)
	}
	return v, nouvelAgent(p)
}

const maison = `{"plage":"10.99.0.0/24","box":"10.99.0.1","honeypot":true,"taches":[%s]}`

func TestLier(t *testing.T) {
	statut := 200
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var d map[string]string
		if json.NewDecoder(r.Body).Decode(&d); r.URL.Path != "/lier" || d["code"] != "ABCD-EFGH" || !strings.HasPrefix(d["systeme"], "linux-") || d["nom"] == "" || d["version"] == "" {
			t.Errorf("demande inattendue : %v", d)
		}
		w.WriteHeader(statut)
		io.WriteString(w, `{"id":"a1","cle":"`+strings.Repeat("k", 43)+`"}`)
	}))
	defer s.Close()
	d := filepath.Join(t.TempDir(), "conf")
	if err := lier(ctx, s.URL+"/", "abcdefgh", d); err != nil {
		t.Fatal(err)
	}
	f := filepath.Join(d, "agent.json")
	avant, _ := os.ReadFile(f)
	if i, _ := os.Stat(f); i.Mode().Perm() != 0o600 || !bytes.Contains(avant, []byte("kkk")) {
		t.Fatal("clé absente, ou lisible par d'autres")
	}
	statut = 403
	if err := lier(ctx, s.URL, "ABCD-EFGH", d); err == nil || !strings.Contains(err.Error(), "code refusé") {
		t.Fatal(err)
	}
	if apres, _ := os.ReadFile(f); !bytes.Equal(avant, apres) {
		t.Fatal("un code refusé ne doit pas abîmer l'ancienne clé")
	}
	if l, _ := os.ReadDir(d); len(l) != 1 {
		t.Fatal("un fichier de travail est resté")
	}
	if lier(ctx, s.URL, "ABCD-EFG0", d) == nil {
		t.Fatal("le zéro n'existe pas dans un code")
	}
}

func TestReleve(t *testing.T) {
	v, a := preparer(t, fmt.Sprintf(maison, ""))
	if _, _, ok := a.maison(); ok {
		t.Fatal("rien ne doit être balayé avant la réponse de Vigie")
	}
	if err := a.envoyer(ctx); err != nil {
		t.Fatal(err)
	}
	if r := v.dernier(t); r.Complet || len(r.Appareils) != 0 || strings.Contains(v.recus[0], "null") {
		t.Fatal(v.recus[0])
	}
	if c, box, ok := a.maison(); !ok || c.Nom != "eth0" || box != ip("10.99.0.1") {
		t.Fatal("la plage confirmée doit être celle de la carte")
	}
	// Un relevé complet, avec les ports une seule fois.
	quatre := 4
	inv := func() *Inventaire {
		x := Appareil{IP: ip("10.99.0.21"), MAC: "02:00:00:00:00:21", Nom: "cam-portail", Latence: &quatre}
		if !a.vus[x.IP].envoye {
			x.Ports = a.vus[x.IP].ports
		}
		return &Inventaire{time.Now(), Qualite{2, 0}, []Appareil{x}}
	}
	a.vus[ip("10.99.0.21")] = &vu{mac: "02:00:00:00:00:21", ports: []int{}}
	a.inventaire = inv()
	quand := time.Now().Add(-10 * time.Second)
	a.alertes.ajouter(Alerte{Genre: "balayage", IP: ip("10.99.0.63"), MAC: "02:00:00:00:00:63", Adresses: 212, Secondes: 40, quand: quand})
	a.coupures.ajouter(Coupure{de: quand.Add(-time.Minute), a: quand})
	if err := a.envoyer(ctx); err != nil {
		t.Fatal(err)
	}
	r := v.dernier(t)
	if !r.Complet || r.Box == nil || r.Box.Ms != 2 || !strings.Contains(v.recus[1], `"latence":4,"ports":[]`) {
		t.Fatal(v.recus[1])
	}
	if e := r.T - r.Alertes[0].T; e < 9900 || e > 11000 {
		t.Fatal("date de l'alerte", e)
	}
	if e := r.Coupures[0].Fin - r.Coupures[0].Debut; e != 60000 {
		t.Fatal("durée de la coupure", e)
	}
	a.inventaire = inv()
	a.envoyer(ctx)
	if r := v.dernier(t); !r.Complet || strings.Contains(v.recus[2], "ports") || len(r.Alertes) != 0 {
		t.Fatal(v.recus[2])
	}
	// Un inventaire trop vieux ne dit plus qui est là.
	a.inventaire = inv()
	a.inventaire.quand = time.Now().Add(-time.Minute)
	a.envoyer(ctx)
	if v.dernier(t).Complet {
		t.Fatal("inventaire périmé envoyé")
	}
}

func TestFileDAttente(t *testing.T) {
	v, a := preparer(t, "")
	v.regler(500, "")
	for i := range 250 {
		a.contacts.ajouter(Contact{IP: ip("10.99.0.63"), Service: "ssh", Port: 22, Essais: i + 1, quand: time.Now()})
	}
	if a.envoyer(ctx) == nil || a.envoyer(ctx) == nil {
		t.Fatal("un 500 est un échec")
	}
	v.regler(200, fmt.Sprintf(maison, ""))
	if err := a.envoyer(ctx); err != nil {
		t.Fatal(err)
	}
	if h := v.dernier(t).Honeypot; len(h) != 200 || h[0].Essais != 1 || h[199].Essais != 200 {
		t.Fatal("attendu : les 200 premiers", len(h))
	}
	a.envoyer(ctx)
	if len(v.dernier(t).Honeypot) != 0 {
		t.Fatal("envoyé deux fois")
	}
	if attente(1) < 20*time.Second || attente(2) < 40*time.Second || attente(1000) < attenteMax || attente(1000) > attenteMax*6/5 {
		t.Fatal("l'attente doit croître, puis plafonner")
	}
}

func TestRevoque(t *testing.T) {
	v, a := preparer(t, "")
	v.regler(401, "")
	if err := a.dialoguer(ctx); !errors.Is(err, errRevoque) || len(v.recus) != 1 {
		t.Fatal("un 401 arrête l'agent au premier appel", err)
	}
}

func TestTachesRefusees(t *testing.T) {
	v, a := preparer(t, fmt.Sprintf(maison, `{"id":1,"genre":"commande","ip":"10.99.0.21"},{"id":2,"genre":"analyse","ip":"192.0.2.1"},{"id":3,"genre":"analyse","ip":"10.99.0.255"},
		{"id":4,"genre":"analyse","ip":"10.99.0.21; reboot"},{"id":5,"genre":"analyse","ip":"::ffff:10.99.0.21"},{"id":6,"genre":"analyse"},{"id":7,"genre":"analyse","ip":"10.99.0.21"}`))
	a.envoyer(ctx)
	if len(a.taches) != 1 || (<-a.taches).ID != 7 {
		t.Fatal("seule la 7 est acceptable")
	}
	a.envoyer(ctx) // Vigie redit les mêmes : aucune ne repart deux fois
	r := v.dernier(t).Resultats
	if len(a.taches) != 0 || len(r) != 6 {
		t.Fatal(len(a.taches), r)
	}
	for _, x := range r {
		if x.Erreur == "" || x.Brut != nil {
			t.Fatal(x)
		}
	}
	// Une plage qui n'est pas celle d'une de ses cartes : ni tâche, ni inventaire, ni honeypot.
	for _, p := range []string{"10.98.0.0/24", "10.0.0.0/8", "0.0.0.0/0", "8.8.8.0/24", "", "x"} {
		v, a := preparer(t, `{"plage":"`+p+`","box":"10.99.0.1","honeypot":true,"taches":[{"id":1,"genre":"analyse","ip":"10.99.0.21"},{"id":2,"genre":"connexion"}]}`)
		a.envoyer(ctx)
		if _, _, ok := a.maison(); ok || len(a.taches) != 0 || a.ordreHoneypot().Ecoute != "" {
			t.Fatal("plage acceptée :", p)
		}
		a.envoyer(ctx)
		if len(v.dernier(t).Resultats) != 2 {
			t.Fatal("Vigie doit apprendre le refus")
		}
	}
}

func TestTransport(t *testing.T) {
	for _, x := range []string{"", "vigie.example", "ftp://vigie.example", "https://moi:secret@vigie.example", "https://", "https://vigie.example/?a=1", "file:///etc/passwd"} {
		if _, err := nouvellePorte(x, "c"); err == nil {
			t.Error("accepté :", x)
		}
	}
	for x, attendu := range map[string]bool{"127.0.0.1": true, "::1": true, "100.64.0.1": true, "100.127.255.1": true, "::ffff:100.100.1.1": true, "fd7a:115c:a1e0:b1a::1": true,
		"100.128.0.1": false, "100.63.0.1": false, "10.99.0.1": false, "192.168.1.1": false, "fd7a:115c:a1e1::1": false, "1.1.1.1": false, "::ffff:1.1.1.1": false} {
		if dejaChiffre(ip(x)) != attendu {
			t.Error(x)
		}
	}
	// Un serveur sur l'adresse ordinaire de la machine : ni par son adresse, ni par son nom.
	touche := make(chan struct{}, 9)
	l, err := net.Listen("tcp4", "0.0.0.0:0")
	if err != nil {
		t.Fatal(err)
	}
	go (&http.Server{ConnState: func(_ net.Conn, e http.ConnState) {
		if e == http.StateNew {
			touche <- struct{}{}
		}
	}}).Serve(l)
	defer l.Close()
	_, port, _ := net.SplitHostPort(l.Addr().String())
	var hotes []string
	adresses, _ := net.InterfaceAddrs()
	for _, x := range adresses {
		if p, err := netip.ParsePrefix(x.String()); err == nil && p.Addr().Is4() && !dejaChiffre(p.Addr()) {
			hotes = append(hotes, p.Addr().String())
		}
	}
	// Le nom aussi, sauf s'il mène à la machine elle-même : là, http:// est permis.
	nom, _ := os.Hostname()
	if ips, err := net.LookupHost(nom); err == nil && !slices.ContainsFunc(ips, func(x string) bool { return dejaChiffre(ip(x)) }) {
		hotes = append(hotes, nom)
	}
	if len(hotes) == 0 {
		t.Log("cette machine n'a pas d'adresse ordinaire, ce refus n'est pas vérifié ici")
	}
	for _, h := range hotes {
		p, _ := nouvellePorte("http://"+net.JoinHostPort(h, port), "c")
		if _, err := p.appeler(ctx, "/releve", 1, nil); err == nil || !strings.Contains(err.Error(), "http:// refusé") {
			t.Error(h, err)
		}
	}
	// Une redirection n'est jamais suivie, même vers la machine elle-même.
	r := httptest.NewServer(http.RedirectHandler("http://127.0.0.1:"+port+"/releve", 307))
	defer r.Close()
	p, _ := nouvellePorte(r.URL, "c")
	if s, err := p.appeler(ctx, "/releve", 1, nil); s != 307 || err == nil {
		t.Error("redirection", s, err)
	}
	if len(touche) != 0 {
		t.Fatal("l'agent s'est connecté au serveur interdit")
	}
}

func TestCartes(t *testing.T) {
	for _, n := range []string{"tailscale0", "docker0", "br-1a2b", "br0", "veth12", "virbr0", "wg0", "tun0"} {
		if !virtuelle.MatchString(n) {
			t.Error(n)
		}
	}
	for _, n := range []string{"eth0", "enp3s0", "wlan0", "wlp2s0", "end0"} {
		if virtuelle.MatchString(n) {
			t.Error(n)
		}
	}
	for p, bon := range map[string]bool{"192.168.1.0/24": true, "10.0.0.4/30": true, "172.17.0.0/16": false, "10.0.0.0/31": false, "8.8.8.0/24": false, "100.64.0.0/24": false, "fd00::/64": false} {
		if plageAcceptee(netip.MustParsePrefix(p)) != bon {
			t.Error(p)
		}
	}
	wifi := carteM
	wifi.Nom, wifi.Passerelle = "wlan0", netip.Addr{}
	if c, ok := choisirCarte([]Carte{wifi, carteM}, plage); !ok || c.Nom != "eth0" {
		t.Error("il faut la carte qui mène à Internet")
	}
	r := lireRoutes("Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\neth0\t00000000\t0100630A\t0003\t0\t0\t100\t00000000\neth0\t0000630A\t00000000\t0001\t0\t0\t100\t00FFFFFF\nx\t00000000\tzz\t0\t0\t0\t0\t00000000\n")
	if len(r) != 1 || r["eth0"] != ip("10.99.0.1") {
		t.Error(r)
	}
	if l := adressesDe(plage); len(l) != 254 || l[0] != ip("10.99.0.1") || l[253] != ip("10.99.0.254") {
		t.Error(len(l))
	}
	arp := lireARP(`IP address       HW type     Flags       HW address            Mask     Device
10.99.0.21       0x1         0x2         02:00:00:00:00:21     *        eth0
10.99.0.22       0x1         0x0         00:00:00:00:00:00     *        eth0
10.99.0.23       0x1         0x2         00:00:00:00:00:00     *        eth0
192.0.2.1        0x1         0x2         02:00:00:00:00:99     *        eth0
n'importe quoi
`, plage)
	if len(arp) != 1 || arp[ip("10.99.0.21")] != "02:00:00:00:00:21" {
		t.Error(arp)
	}
}

func TestCoupure(t *testing.T) {
	var v Veille
	t0 := time.Now()
	pas := func(n int, internet, box bool) (Coupure, bool) {
		return v.noter(internet, box, t0.Add(time.Duration(n)*time.Minute))
	}
	pas(0, false, true)
	if _, finie := pas(1, true, true); finie || v.coupe() {
		t.Fatal("un seul doute n'est pas une coupure")
	}
	pas(2, false, false)
	pas(3, false, false)
	if v.coupe() {
		t.Fatal("box muette : ce n'est pas Internet")
	}
	pas(4, false, true)
	pas(5, false, true)
	if !v.coupe() {
		t.Fatal("deux fois de suite, box présente")
	}
	pas(6, false, false)
	if c, finie := pas(9, true, true); !finie || c.a.Sub(c.de) != 5*time.Minute || v.coupe() {
		t.Fatal(c, finie)
	}
}

// ---- Trames ----

func trameARP(mac byte, de, cible string) []byte {
	b := append([]byte{255, 255, 255, 255, 255, 255, 2, 0, 0, 0, 0, mac, 8, 6}, 0, 1, 8, 0, 6, 4, 0, 1, 2, 0, 0, 0, 0, mac)
	b = append(b, ip(de).AsSlice()...)
	b = append(b, 0, 0, 0, 0, 0, 0)
	return append(b, ip(cible).AsSlice()...)
}
func trameDHCP(mac byte, de, serveur string, genre byte) []byte {
	d := make([]byte, 240)
	d[0] = 2
	copy(d[236:], []byte{99, 130, 83, 99})
	d = append(d, 0, 53, 1, genre, 54, 4)
	d = append(append(d, ip(serveur).AsSlice()...), 255)
	u := binary.BigEndian.AppendUint16([]byte{0, 67, 0, 68}, uint16(8+len(d)))
	u = append(append(u, 0, 0), d...)
	i := append([]byte{0x45, 0, 0, 0, 0, 0, 0, 0, 64, 17, 0, 0}, ip(de).AsSlice()...)
	i = append(append(i, 255, 255, 255, 255), u...)
	return append([]byte{255, 255, 255, 255, 255, 255, 2, 0, 0, 0, 0, mac, 8, 0}, i...)
}

func trameIP(mac byte, de, vers string, proto byte, corps []byte) []byte {
	i := append([]byte{0x45, 0, 0, 0, 0, 0, 0, 0, 64, proto, 0, 0}, ip(de).AsSlice()...)
	i = append(append(i, ip(vers).AsSlice()...), corps...)
	return append([]byte{255, 255, 255, 255, 255, 255, 2, 0, 0, 0, 0, mac, 8, 0}, i...)
}
func trameTCP(mac byte, port uint16, drapeaux byte, fenetre uint16, options int) []byte {
	b := binary.BigEndian.AppendUint16([]byte{200, 0}, port)
	b = append(b, 0, 0, 0, 1, 0, 0, 0, 0, byte(5+options/4)<<4, drapeaux)
	b = append(binary.BigEndian.AppendUint16(b, fenetre), make([]byte, 4+options)...)
	return trameIP(mac, "10.99.0.63", "10.99.0.5", 6, b)
}
func trameUDP(mac byte, de string, port uint16, d []byte) []byte {
	b := binary.BigEndian.AppendUint16([]byte{200, 0}, port)
	b = append(binary.BigEndian.AppendUint16(b, uint16(8+len(d))), 0, 0)
	return trameIP(mac, de, "224.0.0.251", 17, append(b, d...))
}
func dns(mots ...string) (b []byte) {
	for _, m := range mots {
		b = append(append(b, byte(len(m))), m...)
	}
	return append(b, 0)
}
func reponseDNS(genre byte, nom, valeur []byte) []byte {
	return append(append(slices.Clone(nom), 0, genre, 0, 1, 0, 0, 0, 120, 0, byte(len(valeur))), valeur...)
}
func messageMDNS(l ...[]byte) []byte {
	return append([]byte{0, 0, 0x84, 0, 0, 0, 0, byte(len(l)), 0, 0, 0, 0}, bytes.Join(l, nil)...)
}
func demandeDHCP(options ...byte) []byte {
	d := make([]byte, 240)
	d[0] = 1
	copy(d[236:], []byte{99, 130, 83, 99})
	return append(append(d, options...), 255)
}

func detecteur() (*Detecteur, *[]Alerte) {
	var l []Alerte
	c := &Carnet{}
	return &Detecteur{annoncer: func(t Trame, q time.Time) { c.noter(t.mac, t.de, t.annonce, q) }, plage: plage, miennes: []MAC{{2, 0, 0, 0, 0, 5}}, legitimes: []netip.Addr{ip("10.99.0.1")}, sources: map[MAC]*source{}, dites: map[string]time.Time{}, signaler: func(a Alerte) { l = append(l, a) }}, &l
}
func (d *Detecteur) lire(t *testing.T, b []byte, quand time.Time) {
	t.Helper()
	x, ok := lireTrame(b)
	if !ok {
		t.Fatal("trame valable refusée")
	}
	d.voir(x, quand)
}

func TestBalayage(t *testing.T) {
	t0 := time.Now()
	balayer := func(mac byte, n int, pas time.Duration) []Alerte {
		d, l := detecteur()
		for i := range n {
			q := t0.Add(time.Duration(i) * pas)
			d.lire(t, trameARP(mac, "10.99.0.63", fmt.Sprintf("10.99.0.%d", i+1)), q)
			d.tic(q)
		}
		d.tic(t0.Add(time.Duration(n)*pas + delaiBalayage))
		return *l
	}
	if l := balayer(0x63, 254, 10*time.Millisecond); len(l) != 1 || l[0].Adresses != 253 || l[0].Secondes != 3 || l[0].IP != ip("10.99.0.63") || l[0].MAC != "02:00:00:00:00:63" {
		t.Fatal(l) // 253 : demander sa propre adresse ne compte pas
	}
	if l := balayer(0x63, 39, time.Millisecond); len(l) != 0 {
		t.Fatal("39 adresses, sous le seuil", l)
	}
	if l := balayer(0x63, 254, 2*time.Second); len(l) != 0 {
		t.Fatal("254 adresses en 8 minutes, c'est trop lent pour être un balayage", l)
	}
	if l := balayer(5, 254, time.Millisecond); len(l) != 0 {
		t.Fatal("l'agent s'est dénoncé lui-même", l)
	}
}

func TestDHCP(t *testing.T) {
	d, l := detecteur()
	t0 := time.Now()
	d.lire(t, trameDHCP(1, "10.99.0.1", "10.99.0.1", 5), t0)
	if len(*l) != 0 {
		t.Fatal("la box a le droit")
	}
	d.lire(t, trameDHCP(7, "10.99.0.7", "10.99.0.7", 2), t0)
	d.lire(t, trameDHCP(7, "10.99.0.7", "10.99.0.7", 5), t0)
	if len(*l) != 1 || (*l)[0].Genre != "dhcp" || (*l)[0].IP != ip("10.99.0.7") {
		t.Fatal(*l)
	}
	d.lire(t, trameDHCP(8, "10.99.0.1", "10.99.0.8", 2), t0) // se fait passer pour la box, sans aller au bout
	if len(*l) != 2 || (*l)[1].IP != ip("10.99.0.8") {
		t.Fatal(*l)
	}
}

func TestPorts(t *testing.T) {
	t0 := time.Now()
	essayer := func(mac byte, n int, pas time.Duration, trame func(port uint16) []byte) []Alerte {
		d, l := detecteur()
		for i := range n {
			q := t0.Add(time.Duration(i) * pas)
			d.lire(t, trame(uint16(20+i)), q)
			d.tic(q)
		}
		d.tic(t0.Add(time.Duration(n)*pas + delaiBalayage))
		return *l
	}
	nmap := func(p uint16) []byte { return trameTCP(0x63, p, 2, 1024, 4) }
	normal := func(p uint16) []byte { return trameTCP(0x63, p, 2, 64240, 20) }
	if l := essayer(0x63, 100, 10*time.Millisecond, nmap); len(l) != 1 || l[0].Genre != "ports" || l[0].Ports != 100 || !l[0].Nmap || l[0].IP != ip("10.99.0.63") {
		t.Fatal(l)
	}
	if l := essayer(0x63, 100, 10*time.Millisecond, normal); len(l) != 1 || l[0].Nmap {
		t.Fatal("un scan sans la signature de nmap", l)
	}
	if l := essayer(0x63, 12, time.Millisecond, func(p uint16) []byte { return trameTCP(0x63, p, 0x29, 1024, 0) }); len(l) != 1 || !l[0].Nmap {
		t.Fatal("un scan Xmas", l)
	}
	if l := essayer(0x63, 9, time.Millisecond, nmap); len(l) != 0 {
		t.Fatal("9 ports, sous le seuil", l)
	}
	if l := essayer(5, 100, time.Millisecond, func(p uint16) []byte { return trameTCP(5, p, 2, 1024, 4) }); len(l) != 0 {
		t.Fatal("l'agent s'est dénoncé lui-même", l)
	}
	if l := essayer(0x63, 100, time.Millisecond, func(uint16) []byte { return normal(80) }); len(l) != 0 {
		t.Fatal("cent visites du même port", l)
	}
	for _, drapeaux := range []byte{0x12, 0x10, 0x04, 0x18} {
		if _, ok := lireTrame(trameTCP(0x63, 80, drapeaux, 1024, 0)); ok {
			t.Error("une connexion en cours est lue", drapeaux)
		}
	}
}

func TestUsurpation(t *testing.T) {
	d, l := detecteur()
	t0 := time.Now()
	repondre := func(mac byte, de string) []byte { b := trameARP(mac, de, "10.99.0.9"); b[21] = 2; return b }
	d.lire(t, repondre(1, "10.99.0.1"), t0)
	d.lire(t, repondre(1, "10.99.0.1"), t0)
	d.lire(t, repondre(5, "10.99.0.1"), t0) // la machine de l'agent
	if len(*l) != 0 {
		t.Fatal(*l)
	}
	d.lire(t, repondre(0x66, "10.99.0.1"), t0)
	if len(*l) != 1 || (*l)[0].Genre != "usurpation" || (*l)[0].MAC != "02:00:00:00:00:66" || (*l)[0].Avant != "02:00:00:00:00:01" {
		t.Fatal(*l)
	}
}

// Des adresses inventées ne remplissent pas la mémoire, et ne cachent ni un balayage ni une box usurpée.
func TestInondation(t *testing.T) {
	d, l := detecteur()
	t0 := time.Now()
	fausse := func(i int) MAC { return MAC{2, 9, 0, 0, byte(i >> 8), byte(i)} }
	for i := range 3 * sourcesMax {
		d.voir(Trame{mac: fausse(i), de: netip.AddrFrom4([4]byte{10, 99, 0, byte(i%200 + 20)}), autre: netip.MustParseAddr("10.99.0.9")}, t0)
	}
	for i := range seuilBalayage + 5 {
		d.voir(Trame{mac: MAC{2, 0, 0, 0, 0, 0x77}, de: netip.MustParseAddr("10.99.0.77"), autre: netip.AddrFrom4([4]byte{10, 99, 0, byte(i + 100)})}, t0)
	}
	d.tic(t0.Add(delaiBalayage + time.Second))
	if len(*l) != 1 || (*l)[0].Genre != "balayage" || len(d.sources) > sourcesMax {
		t.Fatal(len(d.sources), *l)
	}
	for i := range 2 * sourcesMax {
		d.voir(Trame{mac: fausse(i), dhcp: true, de: netip.MustParseAddr("10.99.0.66")}, t0)
	}
	if n := len(*l); n != 1+alertesParGenre {
		t.Fatal(n)
	}
	box := netip.MustParseAddr("10.99.0.1")
	d.voir(Trame{mac: MAC{2, 0, 0, 0, 0, 1}, dite: MAC{2, 0, 0, 0, 0, 1}, de: box, reponse: true}, t0)
	d.voir(Trame{mac: d.miennes[0], dite: MAC{2, 0, 0, 0, 0, 0x66}, de: box, reponse: true}, t0) // en-tête à notre nom, message menteur
	if x := (*l)[len(*l)-1]; x.Genre != "usurpation" {
		t.Fatal(x)
	}

	r := &Registre{}
	for i := range 2 * motsTotalMax {
		r.noter(cleGroupeDit{mac: fausse(i % groupesDitsMax), proto: "dhcp", sens: "demande"}, strconv.Itoa(i), t0)
	}
	if r.mots != motsTotalMax {
		t.Fatal(r.mots)
	}
	for range groupesDitsMax {
		g, _ := r.prendre()
		r.rendre(g)
		r.prendre()
	}
	if r.mots != 0 || len(r.g) != 0 {
		t.Fatal(r.mots, len(r.g))
	}
}

func TestAnnonces(t *testing.T) {
	c, t0 := &Carnet{}, time.Now()
	d, _ := detecteur()
	d.annoncer = func(x Trame, q time.Time) { c.noter(x.mac, x.de, x.annonce, q) }
	cast := dns("_googlecast", "_tcp", "local")
	d.lire(t, trameUDP(0x41, "0.0.0.0", 67, demandeDHCP(append(append([]byte{12, 9}, "tele-test"...), append([]byte{60, 14}, "android-dhcp-9"...)...)...)), t0)
	d.lire(t, trameUDP(0x41, "10.99.0.41", 5353, messageMDNS(reponseDNS(12, cast, dns("Salon", "_googlecast", "_tcp", "local")), reponseDNS(12, dns("_services", "_dns-sd", "_udp", "local"), dns("_airplay", "_tcp", "local")))), t0)
	d.lire(t, trameUDP(0x41, "10.99.0.41", 1900, []byte("NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n")), t0)
	question := messageMDNS(reponseDNS(12, cast, dns("x")))
	question[2] = 0
	d.lire(t, trameUDP(0x42, "10.99.0.42", 5353, question), t0) // chercher un service n'est pas l'offrir
	j, _ := json.Marshal(c.liste(t0)[0:])
	for _, mot := range []string{`"mac":"02:00:00:00:00:41","ip":"10.99.0.41","par":["dhcp","mdns","ssdp"],"nom":"tele-test","systeme":"android-dhcp-9","services":["googlecast","airplay","mediarenderer"]`, `{"mac":"02:00:00:00:00:42","ip":"10.99.0.42","par":["mdns"]}`} {
		if !strings.Contains(string(j), mot) {
			t.Error("absent :", mot, string(j))
		}
	}
	if strings.Contains(string(j), "Salon") {
		t.Error("le nom choisi par la famille n'a pas à sortir", string(j))
	}
	if l := c.liste(t0.Add(oubliApres + time.Minute)); len(l) != 0 {
		t.Fatal(l)
	}
	if _, _, ok := nomDNS([]byte{0xc0, 0}, 0); ok {
		t.Fatal("un nom qui se renvoie à lui-même")
	}
	for i := range 1000 {
		c.noter(MAC{2, 1, 1, 1, byte(i >> 8), byte(i)}, ip("10.99.0.9"), &Annonce{Par: []string{"mdns"}, Services: []string{fmt.Sprint(i)}}, t0)
		c.noter(MAC{2, 1, 1, 1, 0, 0}, ip("10.99.0.9"), &Annonce{Services: []string{fmt.Sprint(i)}}, t0)
	}
	if l := c.liste(t0); len(l) != annoncesMax || len(l[0].Services) > servicesMax {
		t.Fatal(len(l))
	}
}

var tramesTemoins = [][]byte{trameARP(1, "10.99.0.2", "10.99.0.3"), trameDHCP(7, "10.99.0.7", "10.99.0.7", 2), trameTCP(9, 22, 2, 1024, 4),
	trameUDP(9, "10.99.0.9", 67, demandeDHCP(12, 2, 'a', 'b')), trameUDP(9, "10.99.0.9", 1900, []byte("NOTIFY * HTTP/1.1\r\nNT: urn:x:device:Y:1\r\n\r\n")),
	trameUDP(9, "10.99.0.9", 5353, messageMDNS(reponseDNS(12, dns("_ipp", "_tcp", "local"), []byte{0xc0, 12}), reponseDNS(1, dns("nas", "local"), []byte{10, 99, 0, 9}))),
	trameUDP(9, "10.99.0.9", 137, netbios(0, "NAS")), trameUDP(9, "10.99.0.9", 5355, questionDNS("wpad"))}

func TestTramesHostiles(t *testing.T) {
	d, l := detecteur()
	d.registre = &Registre{}
	for _, bonne := range tramesTemoins {
		for n := range bonne { // coupée à chaque octet
			if x, ok := lireTrame(bonne[:n]); ok && n < len(bonne)-1 {
				d.voir(x, time.Now())
			}
		}
		for i := range bonne { // chaque octet au maximum
			b := slices.Clone(bonne)
			b[i] = 255
			if x, ok := lireTrame(b); ok {
				d.voir(x, time.Now())
			}
		}
	}
	d, l = detecteur()
	for i := range 5000 { // une source différente à chaque trame : la mémoire reste bornée
		d.voir(Trame{mac: MAC{2, 1, 1, 1, byte(i >> 8), byte(i)}, de: ip("10.99.0.9"), autre: ip("10.99.0.8")}, time.Now())
		d.voir(Trame{mac: MAC{2, 1, 1, 1, byte(i >> 8), byte(i)}, de: ip("10.99.0.9"), dhcp: true}, time.Now())
	}
	if len(d.sources) > sourcesMax || len(*l) > sourcesMax {
		t.Fatal(len(d.sources), len(*l))
	}
}

func FuzzTrame(f *testing.F) {
	for _, b := range tramesTemoins {
		f.Add(b)
	}
	d, _ := detecteur()
	f.Fuzz(func(_ *testing.T, b []byte) {
		if x, ok := lireTrame(b); ok {
			d.voir(x, time.Now())
		}
	})
}

// Le filtre du noyau, sur la carte locale : une réponse DHCP et une demande de connexion passent, le reste ne remonte jamais jusqu'au programme.
// Sur cette carte, rien n'est envoyé à tout le monde : un message mDNS adressé à une seule machine est donc jeté.
// ponytail: les annonces envoyées à tous se vérifient dans TestFiltreEcrit, sans noyau
func TestFiltreDuNoyau(t *testing.T) {
	lo, err := net.InterfaceByName("lo")
	if err != nil {
		t.Skip(err)
	}
	f, err := ouvrirEcoute(lo.Index)
	if errors.Is(err, syscall.EPERM) {
		t.Skip("sans CAP_NET_RAW")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	for _, port := range []int{5353, 67, 443} {
		vers := 9
		if port == 443 {
			vers = 5353
		}
		c, err := net.DialUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}, &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: vers})
		if err != nil {
			t.Skip(err)
		}
		fmt.Fprintf(c, "port-%d", port)
		c.Close()
	}
	ecoute, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ecoute.Close()
	if c, err := net.Dial("tcp4", ecoute.Addr().String()); err != nil {
		t.Fatal(err)
	} else {
		fmt.Fprint(c, "secret")
		c.Close()
	}
	b, vu, tcp := make([]byte, 2048), 0, 0
	for f.SetReadDeadline(time.Now().Add(500 * time.Millisecond)); ; {
		n, err := f.Read(b)
		if err != nil {
			break
		}
		if n > 47 && b[23] == 6 {
			if tcp++; b[47]&0x14 != 0 {
				t.Fatalf("une connexion en cours a passé le filtre : %q", b[:n])
			}
			continue
		}
		if vu++; !bytes.Contains(b[:n], []byte("port-67")) {
			t.Fatalf("le filtre a laissé passer %q", b[:n])
		}
	}
	if vu == 0 || tcp == 0 {
		t.Fatal("il manque le port 67 ou la demande de connexion", vu, tcp)
	}
}

// Le même filtre, suivi à la main sur de vraies trames.
func TestFiltreEcrit(t *testing.T) {
	passe := func(b []byte) bool {
		var a, x uint32
		lire := func(o uint32, n int) (v uint32) {
			for i := range n {
				v = v<<8 | uint32(b[int(o)+i])
			}
			return v
		}
		for i := 0; ; i++ {
			switch f := filtre[i]; f.Code {
			case syscall.BPF_LD | syscall.BPF_H | syscall.BPF_ABS:
				a = lire(f.K, 2)
			case syscall.BPF_LD | syscall.BPF_B | syscall.BPF_ABS:
				a = lire(f.K, 1)
			case syscall.BPF_LD | syscall.BPF_H | syscall.BPF_IND:
				a = lire(x+f.K, 2)
			case syscall.BPF_LD | syscall.BPF_B | syscall.BPF_IND:
				a = lire(x+f.K, 1)
			case syscall.BPF_LDX | syscall.BPF_B | syscall.BPF_MSH:
				x = 4 * (lire(f.K, 1) & 15)
			case syscall.BPF_JMP | syscall.BPF_JEQ | syscall.BPF_K, syscall.BPF_JMP | syscall.BPF_JSET | syscall.BPF_K:
				oui := a == f.K
				if f.Code&syscall.BPF_JSET != 0 {
					oui = a&f.K != 0
				}
				if oui {
					i += int(f.Jt)
				} else {
					i += int(f.Jf)
				}
			case syscall.BPF_RET | syscall.BPF_K:
				return f.K > 0
			default:
				t.Fatal("instruction inconnue", f)
			}
		}
	}
	for i, b := range append(slices.Clone(tramesTemoins), trameUDP(9, "10.99.0.9", 137, nil), trameUDP(9, "10.99.0.9", 5355, nil), trameTCP(9, 80, 0, 0, 0)) {
		if !passe(b) {
			t.Error("jetée :", i)
		}
	}
	pourMoi := trameUDP(9, "10.99.0.9", 5353, nil)
	pourMoi[0] = 2
	morceau := trameTCP(9, 80, 2, 0, 0)
	morceau[21] = 1
	ipv6 := trameTCP(9, 80, 2, 0, 0)
	ipv6[12], ipv6[13] = 0x86, 0xdd
	for i, b := range [][]byte{pourMoi, morceau, ipv6, trameUDP(9, "10.99.0.9", 443, nil), trameTCP(9, 80, 0x12, 0, 0), trameTCP(9, 80, 0x18, 0, 0), trameTCP(9, 80, 4, 0, 0)} {
		if passe(b) {
			t.Error("passée :", i)
		}
	}
}

// ---- Honeypot ----

func TestHoneypotSansMotDePasse(t *testing.T) {
	const temoin = "T3moin-Secret"
	var journal bytes.Buffer
	log.SetOutput(&journal)
	defer log.SetOutput(os.Stderr)
	h := nouveauHoneypot()
	l := slices.Clone(services)
	for i := range l {
		l[i].port = 0
	}
	ports := h.ouvrir(netip.MustParsePrefix("127.0.0.1/24"), l)
	defer func() { h.fermer() }()
	if len(ports) != 6 {
		t.Fatal(ports)
	}
	vers := func(i int) string { return fmt.Sprintf("127.0.0.1:%d", ports[i]) }

	_, err := ssh.Dial("tcp", vers(0), &ssh.ClientConfig{User: "admin", Auth: []ssh.AuthMethod{ssh.Password(temoin)}, HostKeyCallback: ssh.InsecureIgnoreHostKey(), Timeout: 5 * time.Second})
	if err == nil || !strings.Contains(err.Error(), "unable to authenticate") {
		t.Fatal("SSH doit refuser", err)
	}
	var recu bytes.Buffer
	c, _ := net.Dial("tcp", vers(1))
	fmt.Fprintf(c, "\xff\xfd\x01root\r\n%s\r\n", temoin)
	c.(*net.TCPConn).CloseWrite()
	io.Copy(&recu, c)
	r, err := http.PostForm("http://"+vers(2)+"/login.cgi", url.Values{"username": {"cam\x1badmin"}, "password": {temoin}})
	if err != nil {
		t.Fatal(err)
	}
	io.Copy(&recu, r.Body)
	q, _ := http.NewRequest("GET", "http://"+vers(2)+"/", nil)
	q.SetBasicAuth("admin2", temoin)
	if r, err = http.DefaultClient.Do(q); err != nil {
		t.Fatal(err)
	}
	io.Copy(&recu, r.Body)
	if c, err := net.Dial("tcp", vers(3)); err != nil {
		t.Fatal(err)
	} else {
		io.Copy(&recu, c)
	}
	c, _ = net.Dial("tcp", vers(4))
	fmt.Fprintf(c, "USER depot\r\nPASS %s\r\n%s\r\nQUIT\r\n", temoin, temoin)
	io.Copy(&recu, c)
	c, _ = net.Dial("tcp", vers(5))
	fmt.Fprintf(c, "DESCRIBE rtsp://admin:%s@10.99.0.5/flux1?cle=%s RTSP/1.0\r\nCSeq: 7\r\nUser-Agent: sonde\r\nAuthorization: Basic %s\r\n\r\n", temoin, temoin, base64.StdEncoding.EncodeToString([]byte("cam:"+temoin)))
	c.(*net.TCPConn).CloseWrite()
	io.Copy(&recu, c)
	if !strings.Contains(recu.String(), "RTSP/1.0 401 Unauthorized\r\nCSeq: 7") || !strings.Contains(recu.String(), "530 Login incorrect") {
		t.Fatal(recu.String())
	}
	if !strings.Contains(recu.String(), "Login incorrect") || !strings.Contains(recu.String(), "Wrong user name") {
		t.Fatal(recu.String())
	}
	envoyes, _ := json.Marshal(h.murs(time.Now().Add(premierDelai)))
	for _, mot := range []string{`"identifiant":"admin","client":"SSH-2.0-Go","essais":1`, `"service":"telnet","port":0,"identifiant":"root"`, `"identifiant":"cam admin","client":"Go-http-client/1.1","demandes":["POST /login.cgi","GET /"],"essais":2`, `"service":"smb"`,
		`"identifiant":"depot","essais":1`, `"service":"rtsp","port":0,"identifiant":"cam","client":"sonde","demandes":["DESCRIBE /flux1"],"essais":1`} {
		if !strings.Contains(string(envoyes), mot) {
			t.Error("absent :", mot, string(envoyes))
		}
	}
	if len(h.groupes) != 0 {
		t.Error("rien ne doit rester")
	}
	h.mu.Lock()
	tout := fmt.Sprintf("%s%s%s%+v%+v", envoyes, journal.String(), recu.String(), h.groupes, h.envois)
	h.mu.Unlock()
	if strings.Contains(tout, temoin) || strings.Contains(tout, "VDNtb2lu") {
		t.Fatal("le mot de passe est sorti : ", tout)
	}
}

func TestHoneypotRegroupe(t *testing.T) {
	h, k := nouveauHoneypot(), cleGroupe{ip("10.99.0.63"), "ssh", 22}
	for range 3 {
		h.noter(k, Trace{id: "admin", essai: true})
	}
	t0 := time.Now()
	if len(h.murs(t0)) != 0 {
		t.Fatal("trop tôt")
	}
	if l := h.murs(t0.Add(premierDelai)); len(l) != 1 || l[0].Essais != 3 || l[0].Identifiant != "admin" {
		t.Fatal(l)
	}
	h.noter(k, Trace{id: "root", essai: true})
	if len(h.murs(t0.Add(time.Minute))) != 0 {
		t.Fatal("la suite se regroupe par 10 minutes")
	}
	if len(h.murs(t0.Add(suiteDelai+time.Minute))) != 1 {
		t.Fatal("la suite doit finir par partir")
	}
}

func TestMessagesDuHoneypot(t *testing.T) {
	bon := `{"ip":"10.99.0.63","service":"ssh","port":22,"identifiant":"admin","essais":3,"secondes":12,"age":5}`
	if x, ok := lireContact([]byte(bon), plage, time.Now()); !ok || x.Essais != 3 || time.Since(x.quand) < 5*time.Second {
		t.Fatal(x, ok)
	}
	for _, ch := range [][2]string{{"10.99.0.63", "192.0.2.1"}, {"10.99.0.63", ""}, {`"ssh"`, `"rm -rf"`}, {`:22`, `:2222`}, {`"essais":3`, `"essais":-1`}, {`"age":5`, `"age":1e9`}, {`"age":5`, `"age":-5`}, {`}`, ``}} {
		if x, ok := lireContact([]byte(strings.Replace(bon, ch[0], ch[1], 1)), plage, time.Now()); ok {
			t.Error("accepté :", ch, x)
		}
	}
	x, ok := lireContact([]byte(strings.Replace(bon, "admin", `\u001b[31m\u202e`+strings.Repeat("a", 500), 1)), plage, time.Now())
	if !ok || strings.ContainsAny(x.Identifiant, "\x1b\u202e") || len(x.Identifiant) > 64 {
		t.Errorf("%q", x.Identifiant)
	}
	if _, ok := lireContact([]byte(bon), netip.Prefix{}, time.Now()); ok {
		t.Error("accepté sans plage")
	}
}

// Le canal entier : ordre de l'agent, contact du honeypot, puis fermeture quand Vigie retire son accord.
func TestCanal(t *testing.T) {
	v, a := preparer(t, fmt.Sprintf(maison, ""))
	fini, stop := context.WithCancel(ctx)
	defer stop()
	chemin := filepath.Join(t.TempDir(), "h.sock")
	go a.tenirCanal(fini, chemin)
	var c net.Conn
	for range 50 {
		if c, _ = net.Dial("unix", chemin); c != nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	b := make([]byte, 200)
	lire := func() string {
		c.SetReadDeadline(time.Now().Add(5 * time.Second))
		n, _ := c.Read(b)
		return string(b[:n])
	}
	if s := lire(); s != "{\"ecoute\":\"\"}\n" {
		t.Fatal("sans accord de Vigie, rien ne s'ouvre", s)
	}
	fmt.Fprintln(c, `{"ip":"10.99.0.63","service":"ssh","port":22,"essais":1}`)
	time.Sleep(300 * time.Millisecond)
	if len(a.contacts.premiers(9)) != 0 {
		t.Fatal("contact accepté sans accord")
	}
	a.envoyer(ctx)
	if s := lire(); s != "{\"ecoute\":\"10.99.0.5/24\"}\n" {
		t.Fatal(s)
	}
	// Il dit ce qu'il a ouvert. Un port inventé ne passe pas.
	pieges := func() string {
		a.envoyer(ctx)
		_, x, _ := strings.Cut(v.recus[len(v.recus)-1], `"pieges":`)
		return x
	}
	if x := pieges(); x != "[]}" {
		t.Fatal("rien n'est encore ouvert", x)
	}
	fmt.Fprintln(c, `{"pieges":[22,9999,80]}`)
	time.Sleep(300 * time.Millisecond)
	if x := pieges(); x != "[22,80]}" {
		t.Fatal(x)
	}
	fmt.Fprintln(c, `{"ip":"10.99.0.63","service":"ssh","port":22,"identifiant":"admin","essais":1}`)
	for i := 0; i < 50 && len(a.contacts.premiers(9)) == 0; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if len(a.contacts.premiers(9)) != 1 {
		t.Fatal("contact perdu")
	}
	v.regler(200, strings.Replace(fmt.Sprintf(maison, ""), "true", "false", 1))
	a.envoyer(ctx)
	if s := lire(); s != "{\"ecoute\":\"\"}\n" {
		t.Fatal(s)
	}
	fmt.Fprintln(c, `{"ip":"10.99.0.63","service":"ssh","port":22,"essais":1}`)
	time.Sleep(500 * time.Millisecond)
	if len(a.contacts.premiers(9)) != 0 {
		t.Fatal("contact accepté après le retrait de l'accord")
	}
	fmt.Fprintln(c, strings.Repeat("x", 5000)) // ligne trop longue : l'agent raccroche
	if s := lire(); s != "" {
		t.Fatal(s)
	}
	time.Sleep(100 * time.Millisecond)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.pieges != nil {
		t.Fatal("canal fermé, pièges encore annoncés")
	}
}

// Le vrai honeypot, au bout du canal : un port déjà pris n'est pas annoncé.
func TestHoneypotDitSesPorts(t *testing.T) {
	preparer(t, "")
	cartes = func() []Carte { return []Carte{{Adresse: netip.MustParsePrefix("127.0.0.1/8")}} }
	avant := services
	defer func() { services = avant }()
	pris, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer pris.Close()
	port := pris.Addr().(*net.TCPAddr).Port
	services = []Service{{"ssh", port, servirSSH}}
	ici, la := net.Pipe()
	defer ici.Close()
	go nouveauHoneypot().suivre(ctx, la)
	r := bufio.NewReader(ici)
	ordonner := func(o string) string {
		ici.SetDeadline(time.Now().Add(5 * time.Second))
		fmt.Fprintln(ici, o)
		s, _ := r.ReadString('\n')
		return s
	}
	if s := ordonner(`{"ecoute":"127.0.0.1/8"}`); s != "{\"pieges\":[]}\n" {
		t.Fatal(s)
	}
	pris.Close()
	if s := ordonner(`{"ecoute":"127.0.0.1/8"}`); s != fmt.Sprintf("{\"pieges\":[%d]}\n", port) {
		t.Fatal(s)
	}
	if s := ordonner(`{"ecoute":""}`); s != "{\"pieges\":[]}\n" {
		t.Fatal(s)
	}
}

// Un agent sourd le dit, au lieu de se taire. Ici, la carte n'existe pas : le noyau refuse.
func TestAgentSourd(t *testing.T) {
	v, a := preparer(t, fmt.Sprintf(maison, ""))
	a.envoyer(ctx)
	if v.dernier(t).Ecoute != "" {
		t.Fatal("rien n'a encore été essayé")
	}
	absente := carteM
	absente.Index = 99999
	cartes = func() []Carte { return []Carte{absente} }
	fini, stop := context.WithCancel(ctx)
	defer stop()
	go a.ecouterReseau(fini)
	time.Sleep(300 * time.Millisecond)
	a.envoyer(ctx)
	if e := v.dernier(t).Ecoute; e == "" || e == "ok" {
		t.Fatal("agent sourd, et Vigie ne le sait pas", e)
	}
}

// ---- Tâches ----

func TestAnalyse(t *testing.T) {
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Header().Set("Server", "Faux/1.0\x1b[31m") }))
	defer web.Close()
	chiffre := httptest.NewTLSServer(nil)
	defer chiffre.Close()
	port := func(l net.Listener) int { return l.Addr().(*net.TCPAddr).Port }
	parler := func(s string) net.Listener {
		l, _ := net.Listen("tcp4", "127.0.0.1:0")
		go func() {
			for {
				c, err := l.Accept()
				if err != nil {
					return
				}
				io.WriteString(c, s)
				defer c.Close()
			}
		}()
		t.Cleanup(func() { l.Close() })
		return l
	}
	bavard, muet := parler("\r\nSSH-2.0-Test\r\nsuite"), parler("")
	ferme := parler("")
	ferme.Close()
	r, err := analyser(ctx, ip("127.0.0.1"), []PortConnu{{port(web.Listener), "http"}, {port(chiffre.Listener), "tls"}, {port(bavard), "ecoute"}, {port(muet), "ecoute"}, {port(ferme), "ecoute"}})
	if err != nil || len(r.Ouverts) != 4 {
		t.Fatal(err, r)
	}
	for i, attendu := range []string{"HTTP/1.1 200 OK · Faux/1.0 [31m", "TLS", "SSH-2.0-Test", ""} {
		if r.Ouverts[i].Indice != attendu {
			t.Errorf("%q au lieu de %q", r.Ouverts[i].Indice, attendu)
		}
	}
	if b, _ := json.Marshal(r); strings.Contains(string(b), "null") || strings.Contains(string(b), `"indice":""`) {
		t.Error(string(b))
	}
	coupee, stop := context.WithCancel(ctx)
	stop()
	if _, err := analyser(coupee, ip("127.0.0.1"), portsConnus); err == nil {
		t.Error("une analyse coupée est un échec, jamais une liste incomplète")
	}
	if len(portsConnus) != 100 || !slices.IsSortedFunc(portsConnus, func(x, y PortConnu) int { return x.port - y.port }) {
		t.Error(len(portsConnus))
	}
}

func TestConnexion(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ailleurs":
			http.Redirect(w, r, "/", 302)
		case "/peu":
			w.Write(make([]byte, 1000))
		default:
			w.Write(make([]byte, 40_000_000)) // plus que permis : l'agent doit s'arrêter avant
		}
	}))
	defer s.Close()
	a := s.Listener.Addr().(*net.TCPAddr)
	r, err := testerConnexion(ctx, ip("127.0.0.1"), a.Port, s.URL)
	if err != nil || r.Source != "agent" || r.Pertes != 0 || r.Debit == nil || *r.Debit <= 0 {
		t.Fatal(r, err)
	}
	if mesurerDebit(ctx, s.URL+"/ailleurs") != nil || mesurerDebit(ctx, s.URL+"/peu") != nil {
		t.Error("ni redirection suivie, ni chiffre tiré de presque rien")
	}
	s.Close()
	if _, err := testerConnexion(ctx, ip("127.0.0.1"), a.Port, s.URL); err == nil {
		t.Error("Internet absent doit être dit")
	}
}

func TestPing(t *testing.T) {
	if _, err := net.ListenPacket("ip4:icmp", "0.0.0.0"); err != nil {
		t.Skip("sans CAP_NET_RAW")
	}
	if d := pinger(ctx, []netip.Addr{ip("127.0.0.1")}, 3, 10*time.Millisecond)[ip("127.0.0.1")]; len(d) != 3 {
		t.Fatal(d)
	}
}
