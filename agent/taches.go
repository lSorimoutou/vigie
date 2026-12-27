// Les tâches demandées par Vigie. Une liste fermée de deux genres : rien de ce qui vient du réseau n'est jamais exécuté.
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

type Tache struct {
	ID    int64  `json:"id"`
	Genre string `json:"genre"`
	IP    string `json:"ip"`
}

// recevoir vérifie une tâche et la met en attente. Vigie peut la redire tant que le résultat n'est pas arrivé.
func (a *Agent) recevoir(t Tache) {
	a.mu.Lock()
	deja := a.enCours[t.ID]
	plein := len(a.enCours) >= fileMax
	if !deja && !plein {
		a.enCours[t.ID] = true
	}
	plage := a.plage
	a.mu.Unlock()
	if deja || plein {
		return
	}
	err := verifier(t, plage)
	if err == nil {
		select {
		case a.taches <- t:
			return
		default:
			err = errors.New("L'agent a déjà trop de demandes. Réessaie dans quelques minutes.")
		}
	}
	a.resultats.ajouter(Resultat{Tache: t.ID, Erreur: err.Error()})
	a.reveiller()
}

func verifier(t Tache, plage netip.Prefix) error {
	if t.Genre != "analyse" && t.Genre != "connexion" {
		return errors.New("L'agent ne connaît pas cette demande.")
	}
	if !plage.IsValid() {
		return errors.New("La plage du lieu n'est pas celle du réseau où se trouve l'agent.")
	}
	if t.Genre == "analyse" {
		ip, err := netip.ParseAddr(t.IP)
		if err != nil || !slices.Contains(adressesDe(plage), ip) {
			return errors.New("Cette adresse n'est pas dans la maison.")
		}
	}
	return nil
}

func (a *Agent) travailler(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case t := <-a.taches:
			r := Resultat{Tache: t.ID}
			a.mu.Lock()
			plage := a.plage
			a.mu.Unlock()
			err := verifier(t, plage) // la plage a pu changer pendant l'attente
			if err == nil && t.Genre == "analyse" {
				r.Brut, err = analyser(ctx, netip.MustParseAddr(t.IP), portsConnus)
			} else if err == nil {
				r.Brut, err = testerConnexion(ctx, temoins[0], 443, adresseDebit)
			}
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				r.Brut, r.Erreur = nil, err.Error()
			}
			a.resultats.ajouter(r)
			a.reveiller()
		}
	}
}

// ---- Analyse : des connexions ordinaires, jamais de mot de passe. Même méthode que src/collecteur/analyse.ts ----

type (
	Ouvert struct {
		Port      int    `json:"port"`
		Protocole string `json:"protocole"`
		Indice    string `json:"indice,omitempty"`
	}
	BrutAnalyse struct {
		Ouverts []Ouvert `json:"ouverts"`
		DureeMs int64    `json:"dureeMs"`
	}
)

type PortConnu struct {
	port  int
	sonde string
}

// Les mêmes ports que Vigie, un par un : une autre liste ferait croire à des services nouveaux quand on passe du collecteur à l'agent.
// http : on demande une page. tls : on constate le chiffrement. ecoute : on ne dit rien (écrire sur un port d'imprimante ferait sortir une feuille).
var portsConnus = []PortConnu{
	{21, "ecoute"}, {22, "ecoute"}, {23, "ecoute"}, {53, "ecoute"}, {80, "http"},
	{81, "http"}, {82, "http"}, {111, "ecoute"}, {135, "ecoute"}, {139, "ecoute"},
	{443, "tls"}, {445, "ecoute"}, {502, "ecoute"}, {513, "ecoute"}, {515, "ecoute"},
	{548, "ecoute"}, {554, "ecoute"}, {631, "ecoute"}, {873, "ecoute"}, {1080, "ecoute"},
	{1400, "ecoute"}, {1433, "ecoute"}, {1443, "tls"}, {1521, "ecoute"}, {1723, "ecoute"},
	{1880, "http"}, {1883, "ecoute"}, {1900, "ecoute"}, {1925, "ecoute"}, {1935, "ecoute"},
	{2020, "http"}, {2049, "ecoute"}, {2222, "ecoute"}, {2323, "ecoute"}, {2375, "ecoute"},
	{2869, "ecoute"}, {3000, "http"}, {3001, "tls"}, {3128, "ecoute"}, {3306, "ecoute"},
	{3389, "ecoute"}, {3689, "ecoute"}, {3702, "ecoute"}, {4070, "ecoute"}, {4443, "tls"},
	{5000, "http"}, {5001, "tls"}, {5060, "ecoute"}, {5357, "ecoute"}, {5432, "ecoute"},
	{5555, "ecoute"}, {5900, "ecoute"}, {5901, "ecoute"}, {5984, "ecoute"}, {6053, "ecoute"},
	{6379, "ecoute"}, {6444, "ecoute"}, {6466, "ecoute"}, {6467, "ecoute"}, {6668, "ecoute"},
	{7000, "ecoute"}, {7080, "http"}, {7443, "tls"}, {7547, "ecoute"}, {8000, "http"},
	{8001, "http"}, {8002, "tls"}, {8008, "ecoute"}, {8009, "ecoute"}, {8080, "http"},
	{8081, "http"}, {8086, "ecoute"}, {8088, "http"}, {8090, "http"}, {8096, "http"},
	{8123, "http"}, {8181, "http"}, {8200, "http"}, {8443, "tls"}, {8554, "ecoute"},
	{8883, "tls"}, {8888, "http"}, {8899, "http"}, {9000, "http"}, {9080, "http"},
	{9090, "http"}, {9100, "ecoute"}, {9200, "ecoute"}, {9443, "tls"}, {9999, "ecoute"},
	{10000, "http"}, {11211, "ecoute"}, {27017, "ecoute"}, {32400, "http"}, {34567, "ecoute"},
	{37777, "ecoute"}, {49152, "ecoute"}, {49153, "ecoute"}, {55443, "ecoute"}, {62078, "ecoute"},
}

func analyser(ctx context.Context, ip netip.Addr, ports []PortConnu) (BrutAnalyse, error) {
	debut := time.Now()
	ctx, fin := context.WithTimeout(ctx, 4*time.Minute)
	defer fin()
	r := BrutAnalyse{Ouverts: []Ouvert{}}
	for _, e := range parPetitsGroupes(ports, 6, func(p PortConnu) essai { return essayer(ctx, ip, p) }) {
		// Une liste incomplète ferait croire que le reste est fermé.
		if e.err != nil || ctx.Err() != nil {
			return BrutAnalyse{}, errors.New("L'analyse a été coupée. Relance-la.")
		}
		if e.ouvert != nil {
			r.Ouverts = append(r.Ouverts, *e.ouvert)
		}
	}
	r.DureeMs = time.Since(debut).Milliseconds()
	return r, nil
}

type essai struct {
	ouvert *Ouvert
	err    error // la panne vient de cette machine, pas de l'appareil
}

func essayer(ctx context.Context, ip netip.Addr, p PortConnu) essai {
	c, err := (&net.Dialer{Timeout: 4 * time.Second}).DialContext(ctx, "tcp", netip.AddrPortFrom(ip, uint16(p.port)).String())
	if errors.Is(err, syscall.ENETUNREACH) || errors.Is(err, syscall.ENETDOWN) || errors.Is(err, syscall.EMFILE) {
		return essai{err: err}
	}
	if err != nil {
		return essai{}
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(2500 * time.Millisecond))
	o := &Ouvert{Port: p.port, Protocole: "tcp"}
	switch p.sonde {
	case "tls":
		// On constate que TLS répond, rien de plus : les objets ont des certificats maison et de vieilles versions. Rien n'est envoyé dedans.
		if tls.Client(c, &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS10}).HandshakeContext(ctx) == nil {
			o.Indice = "TLS"
		}
		return essai{ouvert: o}
	case "http":
		_, _ = io.WriteString(c, "GET / HTTP/1.1\r\nHost: "+c.RemoteAddr().String()+"\r\nUser-Agent: Vigie\r\nConnection: close\r\n\r\n")
	}
	b, n := make([]byte, 4096), 0
	for n < len(b) {
		k, err := c.Read(b[n:])
		n += k
		recu := string(b[:n])
		if err != nil || (p.sonde == "http" && finEntetes.MatchString(recu)) || (p.sonde != "http" && strings.Contains(strings.TrimLeft(recu, " \t\r\n"), "\n")) {
			break
		}
	}
	o.Indice = resumerIndice(string(b[:n]))
	return essai{ouvert: o}
}

var (
	finEntetes = regexp.MustCompile(`\r?\n\r?\n`)
	serveurWeb = regexp.MustCompile(`(?im)^server:(.*)$`)
)

// resumerIndice : la ligne d'état et le nom du serveur web, ou la première ligne reçue.
func resumerIndice(recu string) string {
	ligne, _, _ := strings.Cut(strings.TrimLeft(recu, " \t\r\n"), "\n")
	if strings.HasPrefix(ligne, "HTTP/") {
		if m := serveurWeb.FindStringSubmatch(finEntetes.Split(recu, 2)[0]); m != nil {
			ligne += " · " + m[1]
		}
	}
	return propre(ligne, 120)
}

// ---- Test de connexion ----

const (
	adresseDebit = "https://speed.cloudflare.com/__down?bytes=25000000"
	octetsMax    = 25_000_000
	dureeMax     = 10 * time.Second
	octetsMin    = 200_000 // en dessous, le chiffre ne voudrait rien dire
)

type BrutConnexion struct {
	Source  string `json:"source"`
	Latence int    `json:"latence"`
	Pertes  int    `json:"pertes"`
	Debit   *int64 `json:"debit"`
}

func testerConnexion(ctx context.Context, temoin netip.Addr, port int, adresse string) (BrutConnexion, error) {
	var d []time.Duration
	for range 10 {
		if t, _, ouvert := toucher(ctx, temoin, port, 2*time.Second); ouvert {
			d = append(d, t)
		}
		dormir(ctx, 200*time.Millisecond)
	}
	if len(d) == 0 {
		return BrutConnexion{}, errors.New("Internet ne répond pas depuis la maison.")
	}
	q := resumer(d, 10)
	return BrutConnexion{"agent", q.Ms, q.Pertes, mesurerDebit(ctx, adresse)}, nil
}

// mesurerDebit télécharge des octets sans intérêt et les jette. En bits par seconde, nil si ce n'est pas mesurable.
func mesurerDebit(ctx context.Context, adresse string) *int64 {
	ctx, fin := context.WithTimeout(ctx, dureeMax+5*time.Second)
	defer fin()
	r, err := http.NewRequestWithContext(ctx, "GET", adresse, nil)
	if err != nil {
		return nil
	}
	r.Header.Set("User-Agent", "vigie-agent/"+version)
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true, DisableCompression: true, TLSHandshakeTimeout: 5 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	rep, err := client.Do(r)
	if err != nil {
		return nil
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return nil
	}
	debut, total, b := time.Now(), int64(0), make([]byte, 64<<10)
	for total < octetsMax && time.Since(debut) < dureeMax {
		n, err := rep.Body.Read(b[:min(int64(len(b)), octetsMax-total)])
		total += int64(n)
		if err != nil {
			break
		}
	}
	if s := time.Since(debut).Seconds(); total >= octetsMin && s > 0 {
		debit := int64(float64(total*8) / s)
		return &debit
	}
	return nil
}
