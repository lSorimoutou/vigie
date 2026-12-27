// L'état des mises à jour du Linux de cette machine. Ce programme regarde, il n'installe jamais rien.
// ponytail: Debian, Ubuntu et leurs cousins seulement (apt). Ailleurs, Vigie dit qu'elle ne sait pas.
package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const dossierSysteme = "/run/vigie-systeme"

type Systeme struct {
	Nom         string `json:"nom"`
	Auto        *bool  `json:"auto"`     // les mises à jour de sécurité automatiques. null : on ne sait pas
	Attente     *int   `json:"attente"`  // paquets à mettre à jour, d'après la dernière liste connue
	Securite    *int   `json:"securite"` // dont ceux de sécurité
	Redemarrage bool   `json:"redemarrage"`
	Listes      int64  `json:"listes,omitempty"` // quand la machine a demandé la liste pour la dernière fois
	listes      time.Time
}

func nomSysteme(osRelease string) string {
	for l := range strings.Lines(osRelease) {
		if v, ok := strings.CutPrefix(l, "PRETTY_NAME="); ok {
			return propre(strings.Trim(strings.TrimSpace(v), `"'`), 60)
		}
	}
	return "Linux"
}

// compterPaquets lit une simulation d'apt : une ligne « Inst » par paquet.
func compterPaquets(simulation string) (attente, securite int) {
	for l := range strings.Lines(simulation) {
		if strings.HasPrefix(l, "Inst ") {
			attente++
			if strings.Contains(l, "-security") || strings.Contains(l, "-Security") {
				securite++
			}
		}
	}
	return
}

// majAuto lit « apt-config dump ». Il faut les deux : aller chercher la liste, et installer.
func majAuto(reglages string) bool {
	v := map[string]string{"APT::Periodic::Enable": "1"}
	for l := range strings.Lines(reglages) {
		if k, x, ok := strings.Cut(strings.TrimSpace(l), " "); ok {
			v[k] = strings.Trim(x, `";`)
		}
	}
	actif := func(k string) bool { return v[k] != "" && v[k] != "0" }
	return actif("APT::Periodic::Enable") && actif("APT::Periodic::Update-Package-Lists") && actif("APT::Periodic::Unattended-Upgrade")
}

func regarderSysteme() Systeme {
	b, _ := os.ReadFile("/etc/os-release")
	s := Systeme{Nom: nomSysteme(string(b))}
	if _, err := os.Stat("/var/run/reboot-required"); err == nil {
		s.Redemarrage = true
	}
	if _, err := exec.LookPath("apt-get"); err != nil {
		return s
	}
	dire := func(nom string, args ...string) (string, error) {
		c := exec.Command(nom, args...)
		c.Env = []string{"LC_ALL=C", "PATH=/usr/sbin:/usr/bin:/sbin:/bin"}
		b, err := c.Output()
		return string(b), err
	}
	if t, err := dire("apt-config", "dump"); err == nil {
		_, present := os.Stat("/usr/bin/unattended-upgrade")
		_, minuterie := dire("systemctl", "is-enabled", "--quiet", "apt-daily-upgrade.timer")
		auto := present == nil && minuterie == nil && majAuto(t)
		s.Auto = &auto
	}
	if t, err := dire("apt-get", "--simulate", "-o", "Debug::NoLocking=1", "upgrade", "--with-new-pkgs"); err == nil {
		n, k := compterPaquets(t)
		s.Attente, s.Securite = &n, &k
	}
	if i, err := os.Stat("/var/lib/apt/lists"); err == nil {
		s.Listes = i.ModTime().UnixMilli()
	}
	return s
}

func noterSysteme(dossier string) error {
	b, err := json.Marshal(regarderSysteme())
	if err != nil {
		return err
	}
	return ecrire(filepath.Join(dossier, "etat.json"), b, 0o644)
}

func lireSysteme(dossier string) *Systeme {
	b, err := os.ReadFile(filepath.Join(dossier, "etat.json"))
	var s Systeme
	if err != nil || len(b) > 4096 || json.Unmarshal(b, &s) != nil {
		return nil
	}
	s.Nom = propre(s.Nom, 60)
	if s.Listes > 0 {
		s.listes = time.UnixMilli(s.Listes)
	}
	return &s
}
