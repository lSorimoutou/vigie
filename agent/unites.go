// Les services systemd, portés par le programme : une mise à jour peut aussi les changer.
package main

import (
	"embed"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

//go:embed unites
var fichiersUnites embed.FS

// L'ordre compte : c'est celui du démarrage.
var unites = []string{"vigie-agent.service", "vigie-honeypot.service", "vigie-maj.service", "vigie-maj.path", "vigie-systeme.service", "vigie-systeme.timer"}

// Celles qui démarrent avec la machine. Les deux autres sont lancées par leur .path et leur .timer.
var unitesActives = []string{"vigie-agent.service", "vigie-honeypot.service", "vigie-maj.path", "vigie-systeme.timer"}

func texteUnite(nom string) string {
	b, _ := fichiersUnites.ReadFile("unites/" + nom)
	r, _ := fichiersUnites.ReadFile("unites/restrictions")
	return strings.Replace(string(b), "@restrictions@\n", string(r), 1)
}

// poserUnites écrit chaque fichier à côté puis le renomme : systemd ne lit jamais un fichier à moitié écrit.
func poserUnites(dossier string) error {
	var errs []error
	for _, n := range unites {
		errs = append(errs, ecrire(filepath.Join(dossier, n), []byte(texteUnite(n)), 0o644))
	}
	return errors.Join(errs...)
}

func ecrire(chemin string, b []byte, droits os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(chemin), ".vigie-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err = errors.Join(err, f.Chmod(droits), f.Sync(), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), chemin)
}
