package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

func dites(r *Registre) (l []string) {
	_, lignes := r.prendre()
	for _, x := range lignes {
		n := ""
		if x.Nombre > 0 {
			n = fmt.Sprint(x.Nombre)
		}
		l = append(l, fmt.Sprintf("%s %s %s %s%s x%d", x.MAC[15:], x.Proto, x.Sens, x.Quoi, n, x.compte.fois))
	}
	slices.Sort(l)
	return l
}

func questionDNS(mots ...string) []byte {
	return append(append([]byte{0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0}, dns(mots...)...), 0, 12, 0, 1)
}
func netbios(operation byte, nom string) []byte {
	b := []byte{0, 0, operation << 3, 0, 0, 1, 0, 0, 0, 0, 0, 0, 32}
	for _, c := range []byte(fmt.Sprintf("%-15s\x00", nom)) {
		b = append(b, 'A'+c>>4, 'A'+c&15)
	}
	return append(b, 0, 0, 32, 0, 1)
}

func TestJournal(t *testing.T) {
	d, _ := detecteur()
	d.registre, d.moi = &Registre{}, ip("10.99.0.5")
	t0 := time.Now()
	voir := func(b []byte) { d.lire(t, b, t0) }
	for range 3 {
		voir(trameARP(0x40, "10.99.0.64", "10.99.0.12"))
	}
	voir(trameARP(0x40, "10.99.0.64", "10.99.0.5"))  // il cherche l'agent, qui vient de lui parler
	voir(trameARP(0x40, "10.99.0.64", "192.0.2.1"))  // hors de la maison
	voir(trameARP(5, "10.99.0.5", "10.99.0.12"))     // l'agent lui-même
	voir(trameARP(0x41, "10.99.0.65", "10.99.0.65")) // il dit son adresse
	voir(trameDHCP(1, "10.99.0.1", "10.99.0.1", 2))  // la box fait son travail
	voir(trameDHCP(7, "10.99.0.7", "10.99.0.7", 2))
	voir(trameUDP(0x41, "0.0.0.0", 67, demandeDHCP(append(append([]byte{12, 4}, "tele"...), append([]byte{60, 5}, "udhcp"...)...)...)))
	voir(trameUDP(0x41, "10.99.0.65", 5353, messageMDNS(reponseDNS(12, dns("_airplay", "_tcp", "local"), dns("Salon", "_airplay", "_tcp", "local")))))
	voir(trameUDP(0x41, "10.99.0.65", 5353, questionDNS("_ipp", "_tcp", "local")))
	voir(trameUDP(0x41, "10.99.0.65", 5353, questionDNS("prenom-secret", "local")))
	voir(trameUDP(0x41, "10.99.0.65", 1900, []byte("M-SEARCH * HTTP/1.1\r\nST: urn:schemas-upnp-org:device:MediaServer:1\r\n\r\n")))
	voir(trameUDP(0x41, "10.99.0.65", 5355, questionDNS("wpad")))
	voir(trameUDP(0x41, "10.99.0.65", 137, netbios(0, "NAS-TEST")))
	voir(trameUDP(0x41, "10.99.0.65", 137, netbios(5, "TELE")))
	voir(trameTCP(0x63, 22, 2, 64240, 20))
	attendu := []string{"07 dhcp distribue  x1", "40 arp cherche 10.99.0.12 x3", "41 arp annonce 10.99.0.65 x1", "41 dhcp demande tele (udhcp) x1", "41 llmnr cherche wpad x1",
		"41 mdns annonce airplay x1", "41 mdns cherche  x1", "41 mdns cherche ipp x1", "41 netbios annonce TELE x1", "41 netbios cherche NAS-TEST x1", "41 ssdp cherche mediaserver x1", "63 tcp frappe 22 x1"}
	if l := dites(d.registre); !slices.Equal(l, attendu) {
		t.Fatalf("\n%s\nattendu\n%s", strings.Join(l, "\n"), strings.Join(attendu, "\n"))
	}
	for i := range 180 { // un scan tient en une ligne
		voir(trameARP(0x63, "10.99.0.63", fmt.Sprintf("10.99.0.%d", i+70)))
	}
	if l := dites(d.registre); !slices.Equal(l, []string{"63 arp cherche 180 x180"}) {
		t.Fatal(l)
	}
}

func TestJournalBorne(t *testing.T) {
	r, t0 := &Registre{}, time.Now()
	for i := range 5000 {
		r.noter(cleGroupeDit{mac: MAC{2, 1, 1, 1, byte(i >> 8), byte(i)}, proto: "arp", sens: "cherche"}, fmt.Sprint(i%3), t0)
		r.noter(cleGroupeDit{proto: "tcp", sens: "frappe"}, fmt.Sprint(i), t0)
	}
	if len(r.g) != groupesDitsMax {
		t.Fatal(len(r.g))
	}
	total := 0
	for range 5 {
		_, l := r.prendre()
		if len(l) > lignesMax {
			t.Fatal(len(l))
		}
		for _, x := range l {
			if total++; x.Proto == "tcp" && x.Nombre != motsMax {
				t.Fatal(x.Nombre)
			}
		}
	}
	if total != groupesDitsMax || len(r.g) != 0 {
		t.Fatal(total, len(r.g))
	}
}

func TestJournalEnvoye(t *testing.T) {
	v, a := preparer(t, "")
	debut, k := time.Now().Add(-20*time.Second), cleGroupeDit{mac: MAC{2, 0, 0, 0, 0, 0x41}, ip: ip("10.99.0.65"), proto: "mdns", sens: "annonce"}
	a.registre.noter(k, "airplay", debut)
	complet := func() { a.inventaire = &Inventaire{quand: time.Now()} }
	v.regler(500, "")
	complet()
	if a.envoyer(ctx) == nil {
		t.Fatal("un 500 est un échec")
	}
	a.registre.noter(k, "airplay", time.Now())
	v.regler(200, fmt.Sprintf(maison, ""))
	if a.envoyer(ctx); len(v.dernier(t).Journal) != 0 {
		t.Fatal("seulement avec un relevé complet")
	}
	complet()
	a.envoyer(ctx)
	r := v.dernier(t)
	if len(r.Journal) != 1 || r.Journal[0].Fois != 2 || r.T-r.Journal[0].Debut < 19000 || r.T-r.Journal[0].Fin > 5000 {
		j, _ := json.Marshal(r.Journal)
		t.Fatal(string(j))
	}
	complet()
	if a.envoyer(ctx); len(v.dernier(t).Journal) != 0 {
		t.Fatal("envoyé deux fois")
	}
}
