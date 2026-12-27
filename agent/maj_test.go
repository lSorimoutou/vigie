package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestPlusRecente(t *testing.T) {
	for _, x := range []struct {
		a, b string
		oui  bool
	}{{"0.6.1", "0.6.0", true}, {"0.10.0", "0.9.9", true}, {"1.0.0", "0.99.99", true}, {"0.6.0", "0.6.0", false}, {"0.5.9", "0.6.0", false},
		{"", "0.6.0", false}, {"0.7.0", "dev", false}, {"0.7", "0.6.0", false}, {"0.7.0\n", "0.6.0", false}, {"v0.7.0", "0.6.0", false}, {"99999999999999999999.0.0", "0.6.0", false}} {
		if plusRecente(x.a, x.b) != x.oui {
			t.Error(x)
		}
	}
}

// chantier : une machine installée en 0.6.0, et une Vigie qui sert ce qu'on met dans `servis`.
type chantier struct {
	*Poste
	porte    *Porte
	servis   map[string][]byte
	secrete  ed25519.PrivateKey
	commande []string
	demarre  bool // le nouveau programme sait-il démarrer ?
	parle    bool // arrive-t-il à joindre Vigie ?
	poserKO  bool // disque plein, par exemple
	lu       string
}

func (c *chantier) signer(version string, programme []byte) {
	h := sha256.Sum256(programme)
	m := []byte("vigie-agent " + version + "\n" + hex.EncodeToString(h[:]) + "  " + runtime.GOOS + "-" + runtime.GOARCH + "\n")
	c.servis = map[string][]byte{"/agent/MANIFESTE": m, "/agent/MANIFESTE.sig": []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(c.secrete, m)) + "\n"),
		"/agent/" + runtime.GOOS + "-" + runtime.GOARCH: programme}
}

func ouvrirChantier(t *testing.T) *chantier {
	t.Helper()
	version = "0.6.0"
	t.Cleanup(func() { version = "dev" })
	publique, secrete, _ := ed25519.GenerateKey(nil)
	c := &chantier{secrete: secrete, demarre: true, parle: true}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("la clé de l'agent est partie avec un téléchargement")
		}
		if b, ok := c.servis[r.URL.Path]; ok {
			_, _ = w.Write(b)
		} else {
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(s.Close)
	c.porte, _ = nouvellePorte(s.URL, "")
	d := t.TempDir()
	c.Poste = &Poste{programme: filepath.Join(d, "vigie-agent"), canal: d, etat: filepath.Join(d, "etat.json"), cles: "# essai\n" + base64.StdEncoding.EncodeToString(publique) + "\n", delai: 200 * time.Millisecond}
	c.lancer = func(nom string, args ...string) ([]byte, error) {
		c.commande = append(c.commande, filepath.Base(nom)+" "+strings.Join(args, " "))
		b, _ := os.ReadFile(c.programme)
		switch {
		case args[0] == "version" && !c.demarre:
			return nil, errors.New("exec format error")
		case args[0] == "version":
			return []byte(c.annonce() + "\n"), nil
		case args[0] == "poser" && c.poserKO:
			return []byte("disque plein"), errors.New("exit 1")
		case args[0] == "restart":
			if e := echecMaj(c.canal); e != nil {
				c.lu = e.Erreur // ce que l'agent lit dès son démarrage
			}
			_ = os.Remove(filepath.Join(c.canal, "vivant"))
			if c.parle || string(b) == "ancien" {
				_ = os.WriteFile(filepath.Join(c.canal, "vivant"), []byte(c.annonce()), 0o644)
			}
		}
		return nil, nil
	}
	if err := os.WriteFile(c.programme, []byte("ancien"), 0o755); err != nil {
		t.Fatal(err)
	}
	c.signer("0.7.0", []byte("nouveau"))
	return c
}
func (c *chantier) annonce() string {
	return strings.TrimPrefix(strings.SplitN(string(c.servis["/agent/MANIFESTE"]), "\n", 2)[0], "vigie-agent ")
}
func (c *chantier) enPlace(t *testing.T, attendu string) {
	t.Helper()
	if b, _ := os.ReadFile(c.programme); string(b) != attendu {
		t.Errorf("en place : %q, attendu %q", b, attendu)
	}
	reste, _ := filepath.Glob(filepath.Join(filepath.Dir(c.programme), ".vigie*"))
	if len(reste) > 0 {
		t.Error("restes :", reste)
	}
}

func TestMiseAJour(t *testing.T) {
	c := ouvrirChantier(t)
	if v, err := c.mettreAJour(ctx, c.porte); v != "0.7.0" || err != nil {
		t.Fatal(v, err)
	}
	c.enPlace(t, "nouveau")
	if i, _ := os.Stat(c.programme); i.Mode().Perm() != 0o755 {
		t.Error(i.Mode())
	}
}

// Un serveur piraté ne peut rien installer : dans chaque cas, rien n'est lancé ni remplacé.
func TestMiseAJourRefusee(t *testing.T) {
	fichier := "/agent/" + runtime.GOOS + "-" + runtime.GOARCH
	for nom, x := range map[string]struct {
		abimer func(*chantier)
		erreur string
	}{
		"signé par un autre": {func(c *chantier) {
			_, c.secrete, _ = ed25519.GenerateKey(nil)
			c.signer("0.7.0", []byte("pirate"))
		}, "signature"},
		"signature d'une autre version": {func(c *chantier) {
			s := c.servis["/agent/MANIFESTE.sig"]
			c.signer("0.8.0", []byte("nouveau"))
			c.servis["/agent/MANIFESTE.sig"] = s
		}, "signature"},
		"signature vide":         {func(c *chantier) { c.servis["/agent/MANIFESTE.sig"] = nil }, "signature"},
		"signature illisible":    {func(c *chantier) { c.servis["/agent/MANIFESTE.sig"] = []byte("%%%") }, "signature"},
		"signature absente":      {func(c *chantier) { delete(c.servis, "/agent/MANIFESTE.sig") }, "404"},
		"programme remplacé":     {func(c *chantier) { c.servis[fichier] = []byte("pirate") }, "n'est pas celui"},
		"machine non prévue":     {func(c *chantier) { c.servis[fichier] = nil; delete(c.servis, fichier) }, "404"},
		"retour en arrière":      {func(c *chantier) { c.signer("0.5.0", []byte("faille")) }, "pas plus récente"},
		"même version":           {func(c *chantier) { c.signer("0.6.0", []byte("autre")) }, "pas plus récente"},
		"version illisible":      {func(c *chantier) { c.signer("0.7", []byte("autre")) }, "illisible"},
		"manifeste interminable": {func(c *chantier) { c.servis["/agent/MANIFESTE"] = make([]byte, 5000) }, "trop gros"},
	} {
		t.Run(nom, func(t *testing.T) {
			c := ouvrirChantier(t)
			x.abimer(c)
			if _, err := c.mettreAJour(ctx, c.porte); err == nil || !strings.Contains(err.Error(), x.erreur) {
				t.Error(err)
			}
			c.enPlace(t, "ancien")
			if len(c.commande) > 0 {
				t.Error("lancé :", c.commande)
			}
		})
	}
	t.Run("aucune clé connue", func(t *testing.T) {
		c := ouvrirChantier(t)
		c.cles = "# vide\n\n"
		if _, err := c.mettreAJour(ctx, c.porte); err == nil {
			t.Error("accepté")
		}
		c.enPlace(t, "ancien")
	})
}

func TestRetourArriere(t *testing.T) {
	c := ouvrirChantier(t)
	c.demarre = false
	if _, err := c.mettreAJour(ctx, c.porte); err == nil || !strings.Contains(err.Error(), "ne démarre pas") {
		t.Error(err)
	}
	c.enPlace(t, "ancien")

	c = ouvrirChantier(t)
	c.parle = false
	if v, err := c.mettreAJour(ctx, c.porte); v != "0.7.0" || err == nil || !strings.Contains(err.Error(), "L'ancienne version est revenue") {
		t.Error(v, err)
	}
	c.enPlace(t, "ancien")
	if n := len(c.commande); n != 5 || !strings.HasPrefix(c.commande[n-1], "systemctl restart") {
		t.Error("l'ancien agent n'a pas été relancé :", c.commande)
	}
	if !strings.Contains(c.lu, "n'a pas réussi à joindre Vigie. L'ancienne") {
		t.Error("l'ancien agent a redémarré sans savoir pourquoi :", c.lu)
	}

	c = ouvrirChantier(t)
	c.poserKO = true
	if _, err := c.mettreAJour(ctx, c.porte); err == nil || !strings.Contains(err.Error(), "disque plein") {
		t.Error(err)
	}
	if b, _ := os.ReadFile(c.programme); string(b) != "ancien" || !strings.HasPrefix(c.commande[len(c.commande)-1], "systemctl restart") {
		t.Error("l'ancien programme est là, mais ne tourne pas :", string(b), c.commande)
	}
}

// Une coupure de courant à chaque moment possible : au démarrage suivant, un agent qui marche est en place.
func TestCoupureDeCourant(t *testing.T) {
	for nom, x := range map[string]struct {
		place   string
		parle   bool
		demarre bool
		attendu string
		erreur  bool
	}{
		"avant le remplacement":          {"ancien", true, true, "ancien", false},
		"après, le nouveau marche":       {"nouveau", true, true, "nouveau", false},
		"après, le nouveau est muet":     {"nouveau", false, true, "ancien", true},
		"après, il ne démarre même plus": {"nouveau", false, false, "ancien", true},
		"pendant le retour":              {"ancien", false, true, "ancien", false},
	} {
		t.Run(nom, func(t *testing.T) {
			c := ouvrirChantier(t)
			c.parle, c.demarre, c.delai = x.parle, x.demarre, 30*time.Millisecond
			_ = os.WriteFile(c.programme, []byte(x.place), 0o755)
			_ = os.WriteFile(c.avant(), []byte("ancien"), 0o755)
			if _, err := c.tout(ctx); (err != nil) != x.erreur {
				t.Error(err)
			}
			c.enPlace(t, x.attendu)
		})
	}
}

// Le dossier du témoin appartient à l'agent : piraté, il ne doit ni bloquer ni épuiser la machine.
func TestTemoin(t *testing.T) {
	d := t.TempDir()
	f := func(n string) string { return filepath.Join(d, n) }
	_ = os.WriteFile(f("bon"), []byte("0.7.0\n"), 0o644)
	_ = os.WriteFile(f("long"), []byte(strings.Repeat("9", 1<<20)), 0o644)
	_ = os.Symlink(f("bon"), f("lien"))
	_ = os.Mkdir(f("dossier"), 0o755)
	if err := syscall.Mkfifo(f("tube"), 0o644); err != nil {
		t.Fatal(err)
	}
	if v := lireTemoin(f("bon")); v != "0.7.0" {
		t.Error(v)
	}
	if n := len(lireTemoin(f("long"))); n != 32 {
		t.Error(n)
	}
	for _, n := range []string{"lien", "dossier", "tube", "absent"} {
		if v := lireTemoin(f(n)); v != "" {
			t.Error(n, v)
		}
	}
	// Un dossier plein à la place du drapeau ne bloque rien.
	_ = os.MkdirAll(f("maj/x/y"), 0o755)
	(&Poste{canal: d}).baisser()
	if _, err := os.Lstat(f("maj")); err == nil {
		t.Error("le drapeau est resté")
	}
}

// L'agent ne transmet qu'un drapeau vide, et jamais pour une version ancienne ou une phrase.
func TestDemanderMaj(t *testing.T) {
	version = "0.6.0"
	defer func() { version = "dev" }()
	a := nouvelAgent(nil)
	a.canal = t.TempDir()
	drapeau := filepath.Join(a.canal, "maj")
	for _, v := range []string{"", "0.6.0", "0.5.0", "0.7.0; reboot", "../../etc/passwd"} {
		a.demanderMaj(v)
		if _, err := os.Stat(drapeau); err == nil {
			t.Fatal("drapeau levé pour", v)
		}
	}
	a.demanderMaj("0.7.0")
	if b, err := os.ReadFile(drapeau); err != nil || len(b) != 0 {
		t.Fatal(b, err)
	}
	_ = os.Remove(drapeau)
	a.demanderMaj("0.7.0")
	if _, err := os.Stat(drapeau); err == nil {
		t.Error("demandé deux fois de suite")
	}
}

func TestUnites(t *testing.T) {
	d := t.TempDir()
	if err := poserUnites(d); err != nil {
		t.Fatal(err)
	}
	for _, n := range unites {
		b, err := os.ReadFile(filepath.Join(d, n))
		if err != nil || strings.Contains(string(b), "@") && strings.Contains(string(b), "@restrictions@") || !strings.HasPrefix(string(b), "[Unit]\n") {
			t.Error(n, err)
		}
	}
	for _, n := range []string{"vigie-agent.service", "vigie-honeypot.service"} {
		if !strings.Contains(texteUnite(n), "\nDynamicUser=yes\n") {
			t.Error(n, "a perdu ses restrictions")
		}
	}
	if l, _ := os.ReadDir(d); len(l) != len(unites) {
		t.Error(len(l))
	}
}

func TestSysteme(t *testing.T) {
	if n := nomSysteme("NAME=x\nPRETTY_NAME=\"Debian GNU/Linux 12 (bookworm)\"\n"); n != "Debian GNU/Linux 12 (bookworm)" {
		t.Error(n)
	}
	a, s := compterPaquets("NOTE: simulation\nInst libc6 [2.36-9] (2.36-10 Debian-Security:12/stable-security [amd64])\nInst vim [1] (2 Debian:12.9/stable [amd64])\nConf vim (2)\n")
	if a != 2 || s != 1 {
		t.Error(a, s)
	}
	oui := "APT::Periodic \"\";\nAPT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"1\";\n"
	if !majAuto(oui) || majAuto("") || majAuto(oui+"APT::Periodic::Enable \"0\";\n") || majAuto(strings.Replace(oui, "Upgrade \"1\"", "Upgrade \"0\"", 1)) {
		t.Error("réglages d'apt mal lus")
	}
	d := t.TempDir()
	if lireSysteme(d) != nil {
		t.Error("absent")
	}
	if err := noterSysteme(d); err != nil || lireSysteme(d) == nil {
		t.Error(err)
	}
}
