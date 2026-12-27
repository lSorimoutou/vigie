<p align="center">
  <img src="docs/captures/banniere.svg" alt="Vigie" width="100%">
</p>

<h3 align="center">Your home network, explained in plain words.</h3>

<p align="center">
  Who is connected, what just went down, what is weak, and how to fix it.
</p>

<p align="center">
  <a href="https://github.com/lSorimoutou/vigie/stargazers"><img src="https://img.shields.io/github/stars/lSorimoutou/vigie?style=flat-square&label=stars&color=f2935f&labelColor=1b1b1a" alt="stars"></a>
  <a href="https://github.com/lSorimoutou/vigie/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lSorimoutou/vigie/ci.yml?branch=main&style=flat-square&label=tests&labelColor=1b1b1a" alt="tests"></a>
  <a href="https://github.com/lSorimoutou/vigie/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/lSorimoutou/vigie/codeql.yml?branch=main&style=flat-square&label=CodeQL&labelColor=1b1b1a" alt="CodeQL"></a>
  <a href="https://github.com/lSorimoutou/vigie/releases"><img src="https://img.shields.io/github/v/release/lSorimoutou/vigie?style=flat-square&label=release&color=5b5b57&labelColor=1b1b1a" alt="release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-5b5b57?style=flat-square&labelColor=1b1b1a" alt="license AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="docs/guide.md">Guide (French)</a> ·
  <a href="docs/securite.md">Security (French)</a> ·
  <a href="README.md">Français</a>
</p>

![Map of a made-up home](docs/captures/carte.jpg)

> [!NOTE]
> **Beta, and the interface is in French only.** Vigie runs daily on a server, through a VPN. The on-site agent, the honeypot and Raspberry Pi installs are tested, but not yet proven in a real home.

## What it does

- **Map**: what depends on what, so an outage shows its cause.
- **Alerts**: triaged like in a security team, from new to real problem or false positive. Twenty editable rules, five levels, by e-mail.
- **Audit**: what is weak in the home, how to fix it, and the source behind each point.
- **Your router**, when supported: traffic per device, Wi-Fi, ports open to the Internet. Only the Orange Livebox for now. [Request yours](https://github.com/lSorimoutou/vigie/issues/new?template=box.yml); the map, outages and scan work with any router.
- **Optional Go agent** on a Linux machine in the home: fast scans, some gateway spoofing, network log, honeypot.

| Alerts                                                      | Audit                                     |
| ----------------------------------------------------------- | ----------------------------------------- |
| ![Alerts to handle, worst first](docs/captures/alertes.jpg) | ![Points to fix](docs/captures/audit.jpg) |

**Vigie watches and explains, it blocks nothing.** It does not see visited sites, malware on a PC, or most direct device-to-device attacks. It complements updates, a strong Wi-Fi password and a DNS filter such as Pi-hole. An empty alert page does not prove there is no intruder.

**Privacy**: no telemetry, no AI, no account with us, no presence history for recognised phones, tablets and computers. The optional agent contacts `1.1.1.1` and `9.9.9.9` to detect outages, and Cloudflare for speed tests.

> [!IMPORTANT]
> Only monitor networks you own, or whose residents agree.

## Install

You need Docker with Compose on a 64-bit machine that stays on.

1. `git clone https://github.com/lSorimoutou/vigie.git && cd vigie`
2. `echo "VIGIE_CLE=$(openssl rand -hex 32)" > .env` creates the key that encrypts stored passwords.
3. `docker compose up -d`
4. Open `http://localhost:48240` and choose your password. Vigie asks for a code, shown by `docker compose logs web`.

To reach it from another device, set `VIGIE_ECOUTE` in `.env` to the machine's home or VPN address. Over plain `http://` the password is readable on the network, so prefer a VPN or an `https://` proxy. **Never expose Vigie to the Internet.**

**Update** with `git pull && docker compose pull && docker compose up -d`. Keep a copy of `.env`: without its key, stored passwords must be entered again.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md); issues in English are welcome. Report vulnerabilities privately: [SECURITY.md](SECURITY.md). Licensed under [AGPL-3.0](LICENSE).

## Stars

<a href="https://www.star-history.com/#lSorimoutou/vigie&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=lSorimoutou/vigie&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=lSorimoutou/vigie&type=Date" alt="Star history" width="640">
  </picture>
</a>
