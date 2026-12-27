// vigie-agent : le programme installé dans la maison. Il appelle Vigie, jamais l'inverse.
// À part le honeypot, qui est un processus séparé, il n'ouvre aucun port.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"time"
)

var version = "dev" // remplacée à la construction, voir construire.sh

const (
	dossierConfig = "/etc/vigie-agent"
	dossierCanal  = "/run/vigie-agent"
	sortieRevoque = 77 // systemd ne relance pas l'agent sur ce code, voir unites/
)

const aide = `Usage :
  vigie-agent lier <adresse> <code>   relie cette machine à Vigie
  vigie-agent surveiller              observe la maison (lancé par systemd)
  vigie-agent honeypot                tient les faux services (lancé par systemd)
  vigie-agent maj                     installe la dernière version signée (lancé par systemd)
  vigie-agent systeme                 regarde les mises à jour de ce Linux (lancé par systemd)
  vigie-agent retirer                 efface l'agent de cette machine
  vigie-agent version`

func main() {
	log.SetFlags(0) // systemd date déjà chaque ligne
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	args := os.Args[1:]
	var err error
	switch {
	case len(args) == 3 && args[0] == "lier":
		err = lier(ctx, args[1], args[2], dossierConfig)
	case len(args) == 1 && args[0] == "surveiller":
		err = surveiller(ctx)
	case len(args) == 1 && args[0] == "honeypot":
		tenirHoneypot(ctx, filepath.Join(dossierCanal, "honeypot.sock"))
	case len(args) == 1 && args[0] == "maj":
		err = mettreAJour(ctx)
	case len(args) == 1 && args[0] == "systeme":
		err = noterSysteme(dossierSysteme)
	case len(args) == 1 && args[0] == "poser":
		err = poser()
	case len(args) == 2 && args[0] == "verifier": // à la construction : le dossier dist est-il bien signé ?
		err = verifierDossier(args[1])
	case len(args) == 1 && args[0] == "retirer":
		err = retirer()
	case len(args) == 1 && args[0] == "version":
		fmt.Println(version)
	default:
		fmt.Fprintln(os.Stderr, aide)
		os.Exit(2)
	}
	if errors.Is(err, errRevoque) {
		log.Println("Vigie a révoqué cet agent. Il s'arrête. Pour l'effacer : sudo vigie-agent retirer")
		os.Exit(sortieRevoque)
	}
	if err != nil {
		log.Println(err)
		os.Exit(1)
	}
}

func surveiller(ctx context.Context) error {
	dossier := os.Getenv("CREDENTIALS_DIRECTORY") // systemd y dépose la clé, pour ce service seulement
	if dossier == "" {
		dossier = dossierConfig
	}
	c, err := lireConfig(dossier)
	if err != nil {
		return err
	}
	porte, err := nouvellePorte(c.Adresse, c.Cle)
	if err != nil {
		return err
	}
	log.Printf("vigie-agent %s, vers %s", version, c.Adresse)
	a := nouvelAgent(porte)
	if err := os.MkdirAll(dossierCanal, 0o755); err != nil {
		return err
	}
	for _, tache := range []func(context.Context){a.inventorier, a.veillerInternet, a.ecouterReseau, a.travailler,
		func(ctx context.Context) { a.tenirCanal(ctx, filepath.Join(dossierCanal, "honeypot.sock")) }} {
		go tache(ctx)
	}
	return a.dialoguer(ctx)
}

func lireConfig(dossier string) (c Config, err error) {
	b, err := os.ReadFile(filepath.Join(dossier, "agent.json"))
	if err != nil {
		return c, fmt.Errorf("cette machine n'est pas reliée à Vigie : %w", err)
	}
	if json.Unmarshal(b, &c) != nil || c.Cle == "" {
		return c, errors.New("le fichier agent.json est illisible, relance l'installation avec un nouveau code")
	}
	return c, nil
}

// retirer efface tout ce que agent.sh a posé. Toutes les commandes lancées par ce programme sont écrites en dur :
// ici, dans maj.go et dans systeme.go. L'agent lui-même n'en lance aucune, et systemd le lui interdit.
func retirer() error {
	if os.Geteuid() != 0 {
		return errors.New("il faut les droits d'administrateur : sudo vigie-agent retirer")
	}
	services := slices.Clone(unites)
	slices.Reverse(services)
	if _, err := exec.LookPath("systemctl"); err == nil {
		// Une erreur ici veut dire que le service n'existait pas : on efface le reste quand même.
		_ = exec.Command("systemctl", append([]string{"disable", "--now", "--quiet"}, services...)...).Run()
	}
	var errs []error
	for _, s := range services {
		if err := os.Remove(filepath.Join(dossierUnites, s)); !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	errs = append(errs, os.RemoveAll(dossierConfig), os.RemoveAll(dossierCanal), os.RemoveAll(dossierMaj), os.RemoveAll(dossierSysteme))
	// Ce qu'une coupure de courant a pu laisser.
	for _, m := range []string{filepath.Join(filepath.Dir(programmeInstalle), ".vigie-*"), filepath.Join(dossierUnites, ".vigie-*")} {
		restes, _ := filepath.Glob(m)
		for _, r := range restes {
			errs = append(errs, os.RemoveAll(r))
		}
	}
	if err := os.Remove(programmeInstalle); !errors.Is(err, os.ErrNotExist) {
		errs = append(errs, err)
	}
	if _, err := exec.LookPath("systemctl"); err == nil {
		_ = exec.Command("systemctl", "daemon-reload").Run()
		_ = exec.Command("systemctl", append([]string{"reset-failed", "--quiet"}, services...)...).Run()
	}
	if err := errors.Join(errs...); err != nil {
		return fmt.Errorf("tout n'a pas pu être effacé : %w", err)
	}
	fmt.Println("L'agent est effacé de cette machine. Dans Vigie, pense à le révoquer : Réglages, Agents.")
	return nil
}

// dormir rend faux si le programme doit s'arrêter.
func dormir(ctx context.Context, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}
