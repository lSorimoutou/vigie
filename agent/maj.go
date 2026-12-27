// La mise à jour de l'agent. Trois rôles séparés :
// l'agent, sans droits, lève un drapeau quand Vigie transmet l'accord ; ce programme-ci, lancé à part par systemd, télécharge,
// vérifie et remplace ; la clé qui signe reste sur l'ordinateur de l'auteur, jamais sur le serveur.
// Un serveur piraté peut donc refuser une mise à jour, mais pas en inventer une.
package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	programmeInstalle = "/usr/local/bin/vigie-agent"
	dossierUnites     = "/etc/systemd/system"
	dossierMaj        = "/run/vigie-maj"
	programmeMax      = 50 << 20
)

// Une clé publique par ligne. Deux lignes le temps d'en changer.
//
//go:embed cle-publique
var clesPubliques string

var formeVersion = regexp.MustCompile(`^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$`)

// plusRecente compare deux versions. Une version illisible n'est jamais plus récente.
func plusRecente(a, b string) bool {
	x, y := formeVersion.FindStringSubmatch(a), formeVersion.FindStringSubmatch(b)
	if x == nil || y == nil {
		return false
	}
	for i := 1; i < 4; i++ {
		p, _ := strconv.Atoi(x[i])
		q, _ := strconv.Atoi(y[i])
		if p != q {
			return p > q
		}
	}
	return false
}

// verifierManifeste rend la version et les empreintes, seulement si l'auteur les a signées.
// Le manifeste : « vigie-agent 0.6.0 », puis une ligne « empreinte, deux espaces, nom » par fichier.
func verifierManifeste(manifeste, signature []byte, cles string) (version string, empreintes map[string]string, err error) {
	s, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(signature)))
	if err != nil {
		return "", nil, errors.New("la signature est illisible")
	}
	signe := false
	for l := range strings.Lines(cles) {
		if k, err := base64.StdEncoding.DecodeString(strings.TrimSpace(l)); err == nil && len(k) == ed25519.PublicKeySize {
			signe = signe || ed25519.Verify(k, manifeste, s)
		}
	}
	if !signe {
		return "", nil, errors.New("la signature n'est pas la bonne")
	}
	empreintes = map[string]string{}
	for i, l := range strings.Split(strings.TrimSuffix(string(manifeste), "\n"), "\n") {
		if i == 0 {
			if version = strings.TrimPrefix(l, "vigie-agent "); !formeVersion.MatchString(version) {
				return "", nil, errors.New("le manifeste est illisible")
			}
			continue
		}
		h, nom, ok := strings.Cut(l, "  ")
		if !ok || len(h) != 64 {
			return "", nil, errors.New("le manifeste est illisible")
		}
		empreintes[nom] = h
	}
	return version, empreintes, nil
}

func (p *Porte) telecharger(ctx context.Context, chemin string, max int64) ([]byte, error) {
	r, err := http.NewRequestWithContext(ctx, "GET", p.adresse+chemin, nil)
	if err != nil {
		return nil, err
	}
	r.Header.Set("User-Agent", "vigie-agent/"+version) // la clé de l'agent ne part pas : ces fichiers sont publics
	client := *p.client
	client.Timeout = 10 * time.Minute // une ligne lente a le droit de prendre son temps
	rep, err := client.Do(r)
	if err != nil {
		return nil, err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return nil, fmt.Errorf("Vigie a répondu %d pour %s", rep.StatusCode, chemin)
	}
	b, err := io.ReadAll(io.LimitReader(rep.Body, max+1))
	if err == nil && int64(len(b)) > max {
		err = errors.New("fichier trop gros : " + chemin)
	}
	return b, err
}

// Poste : ce que la mise à jour touche. Remplacé dans les tests.
type Poste struct {
	programme, canal, cles string
	etat                   string // où écrire un échec, avant de relancer l'ancien agent qui le lira
	delai                  time.Duration
	lancer                 func(nom string, args ...string) ([]byte, error)
}

func lancerCommande(nom string, args ...string) ([]byte, error) {
	return exec.Command(nom, args...).CombinedOutput()
}

// EtatMaj est lu par l'agent, qui le transmet à Vigie.
type EtatMaj struct {
	Version string `json:"version"`
	Erreur  string `json:"erreur"`
}

func mettreAJour(ctx context.Context) error {
	if os.Geteuid() != 0 {
		return errors.New("il faut les droits d'administrateur : sudo vigie-agent maj")
	}
	// Une seule à la fois : la commande peut aussi être tapée à la main.
	if err := os.MkdirAll(dossierMaj, 0o755); err != nil {
		return err
	}
	verrou, err := os.OpenFile(filepath.Join(dossierMaj, "verrou"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer verrou.Close()
	if syscall.Flock(int(verrou.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		dormir(ctx, 30*time.Second) // sinon systemd relance le service sans arrêt jusqu'à la fin de l'autre
		return errors.New("une mise à jour est déjà en cours")
	}
	o := &Poste{programme: programmeInstalle, canal: dossierCanal, cles: clesPubliques, etat: filepath.Join(dossierMaj, "etat.json"), delai: 90 * time.Second, lancer: lancerCommande}
	o.baisser() // le drapeau d'abord : ce qui est demandé ensuite sera une autre demande
	v, err := o.tout(ctx)
	if err != nil {
		o.noter(v, err)
		o.baisser()
		// Le service reste occupé un moment : un agent ou un serveur piraté ne peut pas le relancer en boucle. systemd l'interrompt quand il veut.
		if os.Getenv("INVOCATION_ID") != "" {
			log.Print(err)
			dormir(ctx, 3*time.Minute)
		}
		return err
	}
	_ = os.Remove(o.etat)
	log.Printf("L'agent en place est la version %s.", v)
	return nil
}

func (o *Poste) tout(ctx context.Context) (string, error) {
	// L'ancien programme est encore à côté : la machine s'est éteinte en pleine mise à jour. On finit avant toute autre chose.
	if _, err := os.Lstat(o.avant()); err == nil {
		return o.reprendre(ctx)
	}
	c, err := lireConfig(dossierConfig)
	if err != nil {
		return "", err
	}
	p, err := nouvellePorte(c.Adresse, "")
	if err != nil {
		return "", err
	}
	return o.mettreAJour(ctx, p)
}

func (o *Poste) avant() string {
	return filepath.Join(filepath.Dir(o.programme), ".vigie-agent.avant")
}

// baisser efface le drapeau, quoi que l'agent ait mis à sa place. RemoveAll ne suit aucun lien.
func (o *Poste) baisser() { _ = os.RemoveAll(filepath.Join(o.canal, "maj")) }

func (o *Poste) noter(v string, err error) {
	b, _ := json.Marshal(EtatMaj{v, err.Error()})
	if err := ecrire(o.etat, b, 0o644); err != nil {
		log.Print(err)
	}
}

func (o *Poste) mettreAJour(ctx context.Context, p *Porte) (string, error) {
	// 1. Télécharger et vérifier. Rien n'est écrit avant la fin de cette partie.
	manifeste, err := p.telecharger(ctx, "/agent/MANIFESTE", 4096)
	if err != nil {
		return "", err
	}
	signature, err := p.telecharger(ctx, "/agent/MANIFESTE.sig", 4096)
	if err != nil {
		return "", err
	}
	v, empreintes, err := verifierManifeste(manifeste, signature, o.cles)
	if err != nil {
		return "", err
	}
	if !plusRecente(v, version) {
		return v, fmt.Errorf("la version %s n'est pas plus récente que %s", v, version) // jamais de retour vers une ancienne faille
	}
	fichier := runtime.GOOS + "-" + runtime.GOARCH
	b, err := p.telecharger(ctx, "/agent/"+fichier, programmeMax)
	if err != nil {
		return v, err
	}
	if h := sha256.Sum256(b); hex.EncodeToString(h[:]) != empreintes[fichier] {
		return v, errors.New("le fichier reçu n'est pas celui qui a été signé")
	}

	// 2. L'essayer à côté, sans toucher à celui qui marche.
	nouveau := filepath.Join(filepath.Dir(o.programme), ".vigie-agent.nouveau")
	defer os.Remove(nouveau)
	if err := ecrire(nouveau, b, 0o755); err != nil {
		return v, err
	}
	if dit, err := o.lancer(nouveau, "version"); err != nil || strings.TrimSpace(string(dit)) != v {
		return v, errors.New("le nouveau programme ne démarre pas sur cette machine")
	}
	ancien, err := os.ReadFile(o.programme)
	if err == nil {
		err = ecrire(o.avant(), ancien, 0o755)
	}
	if err != nil {
		return v, err
	}

	// 3. Remplacer. À partir d'ici, tant que l'ancien est à côté, une coupure de courant fait reprendre au démarrage : voir vigie-maj.path.
	if err := os.Rename(nouveau, o.programme); err != nil {
		return v, o.revenir(v, err)
	}
	return v, o.surveiller(ctx, v, o.delai)
}

func (o *Poste) reprendre(ctx context.Context) (string, error) {
	dit, err := o.lancer(o.programme, "version")
	v := strings.TrimSpace(string(dit))
	if err != nil {
		return "", o.revenir("", errors.New("la mise à jour a été interrompue"))
	}
	log.Print("Une mise à jour a été interrompue. Je vérifie que l'agent marche.")
	return v, o.surveiller(ctx, v, 6*o.delai) // après une coupure de courant, la box met plusieurs minutes à revenir
}

// surveiller attend que la version en place parle à Vigie. Sinon, l'ancienne revient.
func (o *Poste) surveiller(ctx context.Context, v string, delai time.Duration) error {
	err := o.relancer()
	if err == nil && !o.vivant(ctx, v, delai) {
		err = fmt.Errorf("la version %s n'a pas réussi à joindre Vigie", v)
	}
	if err != nil {
		return o.revenir(v, err)
	}
	return os.Remove(o.avant())
}

// revenir remet l'ancien programme. Sa copie n'est effacée qu'à la fin : une coupure au milieu recommence.
func (o *Poste) revenir(v string, cause error) error {
	ancien, err := os.ReadFile(o.avant())
	if err == nil {
		if err = ecrire(o.programme, ancien, 0o755); err != nil {
			err = os.Rename(o.avant(), o.programme) // disque plein : un renommage ne prend pas de place
		}
	}
	if err == nil {
		o.noter(v, fmt.Errorf("%w. L'ancienne version est revenue", cause)) // l'ancien agent le lit dès son démarrage
		err = o.relancer()
	}
	if err != nil {
		return fmt.Errorf("%w. L'ancienne version n'a pas pu revenir : %w", cause, err)
	}
	if err := os.Remove(o.avant()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return fmt.Errorf("%w. L'ancienne version est revenue", cause)
}

// relancer pose les services que porte le programme en place, puis redémarre tout, même si les services n'ont pas pu être posés.
func (o *Poste) relancer() error {
	var errs []error
	if dit, err := o.lancer(o.programme, "poser"); err != nil {
		errs = append(errs, fmt.Errorf("les services n'ont pas pu être posés : %s", propre(string(dit), 200)))
	}
	if dit, err := o.lancer("systemctl", "restart", "vigie-agent.service", "vigie-honeypot.service"); err != nil {
		errs = append(errs, fmt.Errorf("les services ne redémarrent pas : %s", propre(string(dit), 200)))
	}
	return errors.Join(errs...)
}

// vivant : l'agent de cette version a reçu une réponse de Vigie. systemd efface ce témoin à chaque arrêt de l'agent.
func (o *Poste) vivant(ctx context.Context, v string, delai time.Duration) bool {
	for fin := time.Now().Add(delai); time.Now().Before(fin); {
		if lireTemoin(filepath.Join(o.canal, "vivant")) == v {
			return true
		}
		if !dormir(ctx, min(time.Second, delai/20)) {
			return false
		}
	}
	return false
}

// lireTemoin se méfie : ce dossier appartient à l'agent. Ni lien, ni tube, ni fichier sans fin.
func lireTemoin(chemin string) string {
	f, err := os.OpenFile(chemin, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return ""
	}
	defer f.Close()
	if i, err := f.Stat(); err != nil || !i.Mode().IsRegular() {
		return ""
	}
	b, _ := io.ReadAll(io.LimitReader(f, 32))
	return strings.TrimSpace(string(b))
}

// poser écrit les services et les active. Lancé par agent.sh et par la mise à jour.
func poser() error {
	if os.Geteuid() != 0 {
		return errors.New("il faut les droits d'administrateur")
	}
	if err := poserUnites(dossierUnites); err != nil {
		return err
	}
	for _, args := range [][]string{{"daemon-reload"}, append([]string{"enable", "--quiet"}, unitesActives...), {"start", "vigie-maj.path", "vigie-systeme.timer"}} {
		if dit, err := lancerCommande("systemctl", args...); err != nil {
			return fmt.Errorf("systemctl %s : %s", args[0], propre(string(dit), 200))
		}
	}
	return nil
}

// ---- Côté agent, sans droits ----

// demanderMaj lève le drapeau. Au plus toutes les 5 minutes, et seulement vers une version plus récente.
func (a *Agent) demanderMaj(v string) {
	if !plusRecente(v, version) {
		return
	}
	a.mu.Lock()
	attendre := !a.majDemandee.IsZero() && time.Since(a.majDemandee) < 5*time.Minute
	if !attendre {
		a.majDemandee = time.Now()
	}
	a.mu.Unlock()
	if attendre {
		return
	}
	log.Printf("Vigie transmet l'accord pour la version %s.", v)
	if err := os.WriteFile(filepath.Join(a.canal, "maj"), nil, 0o644); err != nil {
		log.Printf("La mise à jour n'a pas pu être demandée : %v", err)
	}
}

type EchecMaj struct {
	EtatMaj
	T     int64 `json:"t"`
	quand time.Time
}

// echecMaj : le dernier échec, s'il y en a un depuis le démarrage de la machine.
func echecMaj(dossier string) *EchecMaj {
	chemin := filepath.Join(dossier, "etat.json")
	i, err := os.Stat(chemin)
	if err != nil || i.Size() > 4096 {
		return nil
	}
	b, err := os.ReadFile(chemin)
	var e EchecMaj
	if err != nil || json.Unmarshal(b, &e.EtatMaj) != nil || e.Erreur == "" {
		return nil
	}
	e.Erreur, e.quand = propre(e.Erreur, 200), i.ModTime()
	return &e
}

func verifierDossier(dossier string) error {
	m, err := os.ReadFile(filepath.Join(dossier, "MANIFESTE"))
	if err != nil {
		return err
	}
	s, err := os.ReadFile(filepath.Join(dossier, "MANIFESTE.sig"))
	if err != nil {
		return err
	}
	v, empreintes, err := verifierManifeste(m, s, clesPubliques)
	if err != nil {
		return err
	}
	for nom, h := range empreintes {
		b, err := os.ReadFile(filepath.Join(dossier, nom))
		if err != nil {
			return err
		}
		if x := sha256.Sum256(b); hex.EncodeToString(x[:]) != h {
			return errors.New("empreinte fausse : " + nom)
		}
	}
	fmt.Printf("Agent %s, signature vérifiée.\n", v)
	return nil
}
