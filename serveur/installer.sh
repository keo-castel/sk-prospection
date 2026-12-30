#!/usr/bin/env bash
# Installe Le QG sur un petit serveur Ubuntu ou Debian tout neuf. À lancer une fois ; peut être relancé sans risque
# (les réglages déjà donnés sont gardés). Mode d'emploi : serveur/LISEZMOI.md.
set -euo pipefail
umask 022
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo."; exit 1; }
. /etc/os-release
case $ID in ubuntu|debian) ;; *) echo "Prévu pour Ubuntu ou Debian (ici : $PRETTY_NAME)."; exit 1 ;; esac
ici=$(cd "$(dirname "$0")" && pwd)
BRANCHE=${QG_BRANCHE:-main}
SOURCE=https://raw.githubusercontent.com/keo-castel/sk-prospection/$BRANCHE/serveur
export DEBIAN_FRONTEND=noninteractive
titre() { printf '\n— %s\n' "$*"; }

titre "Programmes nécessaires"
apt-get update -qq
apt-get install -y -qq ca-certificates curl git gpg ufw unattended-upgrades xz-utils openssl > /dev/null
if ! command -v caddy > /dev/null; then
  # Caddy (https automatique) : son dépôt officiel, tenu à jour ; à défaut, celui du système.
  if curl -fsSL --max-time 30 https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
    && curl -fsSL --max-time 30 https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list; then
    chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
  else rm -f /etc/apt/sources.list.d/caddy-stable.list; echo "Dépôt de Caddy injoignable : version du système."; fi
  apt-get install -y -qq caddy > /dev/null
fi

titre "Comptes et dossiers"
# qg fait tourner Le QG (lit le code, reçoit les clés) ; qgmaj installe les mises à jour (écrit le code, ne voit pas les clés).
for u in qg qgmaj; do id "$u" > /dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$u"; done
install -d -m 755 -o qgmaj -g qgmaj /srv/qg
install -d -m 700 /etc/qg
[ -e /etc/qg/qg.env ] || install -m 600 /dev/null /etc/qg/qg.env
# À côté de ce script s'il est dans le dépôt, sinon sur GitHub (un fichier téléchargé seul peut porter n'importe quel nom).
prendre() { if [ -e "$ici/index.mjs" ]; then cat "$ici/$1"; else curl -fsSL --max-time 30 "$SOURCE/$1"; fi; }
prendre qg.sh > /usr/local/bin/qg.neuf && chmod 755 /usr/local/bin/qg.neuf && mv /usr/local/bin/qg.neuf /usr/local/bin/qg
install -d /usr/local/lib/qg
prendre mettre-a-jour.sh > /usr/local/lib/qg/maj.neuf && chmod 755 /usr/local/lib/qg/maj.neuf && mv /usr/local/lib/qg/maj.neuf /usr/local/lib/qg/mettre-a-jour.sh

titre "Réglages (Entrée pour passer une question facultative ; les clés ne s'affichent pas)"
lire() { sed -n "s/^$1=\"\(.*\)\"\$/\1/p" /etc/qg/qg.env | sed 's/\\\(.\)/\1/g'; }
deja() { grep -q "^$1=" /etc/qg/qg.env; }
# demander NOM « question » [secret] [obligatoire] [défaut]
demander() {
  local nom=$1 question=$2 secret=${3:-} obligatoire=${4:-} defaut=${5:-} v=''
  if deja "$nom"; then return; fi
  # Relancé sans clavier : on garde ce qui est réglé.
  if ! { : < /dev/tty; } 2> /dev/null; then [ -z "$obligatoire" ] || { echo "Réglage manquant : $nom"; exit 1; }; return; fi
  while :; do
    if [ -n "$secret" ]; then read -rsp "$question : " v < /dev/tty; echo; else read -rp "$question${defaut:+ [$defaut]} : " v < /dev/tty; fi
    v=${v:-$defaut}
    [ -n "$v" ] || [ -z "$obligatoire" ] && break
    echo "  Celle-ci est nécessaire."
  done
  if [ -n "$v" ]; then printf '%s' "$v" | qg ecrire "$nom"; fi
}
demander URL "Adresse du QG" '' oui https://qg.skautomation.fr
demander SUPABASE_URL "Supabase : Project URL" '' oui
demander VITE_SUPABASE_ANON_KEY "Supabase : clé publique (anon ou publishable)" '' oui
demander SUPABASE_SERVICE_ROLE_KEY "Supabase : clé secrète (service_role ou secret)" secret oui
demander ALLOWED_EMAILS "Adresses e-mail autorisées à se connecter (séparées par des virgules)" '' oui
demander ANTHROPIC_API_KEY "Clé de l'IA (Anthropic)" secret
demander TAVILY_API_KEY "Clé Tavily" secret
demander HUNTER_API_KEY "Clé Hunter" secret
demander ZEROBOUNCE_API_KEY "Clé ZeroBounce" secret
demander SMTP_HOST "Boîte de départ : serveur d'envoi" '' '' smtp.gmail.com
demander SMTP_USER "Boîte de départ : adresse"
demander SMTP_PASS "Boîte de départ : mot de passe d'application" secret
demander IMAP_HOST "Boîte de départ : serveur de lecture" '' '' imap.gmail.com
demander SK_SMTP_USER "Boîte SK : adresse"
demander SK_SMTP_PASS "Boîte SK : mot de passe" secret
demander SK_SMTP_HOST "Boîte SK : serveur d'envoi" '' '' ssl0.ovh.net
demander SK_IMAP_HOST "Boîte SK : serveur de lecture" '' '' ssl0.ovh.net
demander DEMANDE_SECRET "Clé du formulaire du site (Entrée : j'en crée une)" secret
if ! deja DEMANDE_SECRET; then openssl rand -hex 32 | tr -d '\n' | qg ecrire DEMANDE_SECRET; echo "  Clé du formulaire créée : sudo grep DEMANDE_SECRET /etc/qg/qg.env pour la donner au site."; fi
# En essai au départ : les tâches planifiées (chasse, envois) ne partent qu'après « sudo qg taches oui ».
deja QG_TACHES || printf non | qg ecrire QG_TACHES
adresse=$(lire URL); hote=${adresse#*://}; hote=${hote%%/*}
[[ $hote =~ ^[a-z0-9.-]+$ ]] || { echo "Adresse du QG illisible : $adresse (à corriger avec : sudo qg cle URL)"; exit 1; }
# Ce que la construction des pages a besoin de connaître, et qui est public de toute façon.
{ echo "VITE_SUPABASE_URL=$(lire SUPABASE_URL)"; echo "VITE_SUPABASE_ANON_KEY=$(lire VITE_SUPABASE_ANON_KEY)"; echo "QG_BRANCHE=$BRANCHE"; } > /etc/qg/public.env

titre "Services"
cat > /etc/systemd/system/qg.service <<'U'
[Unit]
Description=Le QG de SK Automation
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=qg
WorkingDirectory=/srv/qg/actuel
EnvironmentFile=/etc/qg/qg.env
Environment=NODE_ENV=production QG_ACTUEL=/srv/qg/actuel QG_NODE=/srv/qg/node/actuel/bin/node
ExecStart=/srv/qg/node/actuel/bin/node serveur/index.mjs
Restart=always
RestartSec=1
# Une chasse en cours va au bout même si Le QG redémarre pour une mise à jour (15 minutes au plus).
KillMode=process
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/qg-maj.service <<'U'
[Unit]
Description=Mise à jour du QG
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=qgmaj
EnvironmentFile=/etc/qg/public.env
ExecStart=/usr/local/lib/qg/mettre-a-jour.sh
TimeoutStartSec=20min
Nice=10
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/srv/qg
ProtectHome=yes
PrivateTmp=yes
CapabilityBoundingSet=
U
cat > /etc/systemd/system/qg-maj.timer <<'U'
[Unit]
Description=Mise à jour du QG, toutes les 5 minutes

[Timer]
OnBootSec=2min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
U
# Pas de journal des visites : les adresses des devis et des aperçus sont des liens privés.
cat > /etc/caddy/Caddyfile <<C
$hote {
	encode zstd gzip
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3002 {
		lb_try_duration 20s
	}
}
C
# Mises à jour de sécurité toutes seules, redémarrage de nuit s'il le faut (hors des heures de travail du QG).
cat > /etc/apt/apt.conf.d/52qg <<'A'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern:: "site=dl.cloudsmith.io";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:00";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
A
chmod 644 /etc/systemd/system/qg.service /etc/systemd/system/qg-maj.{service,timer} /etc/qg/public.env /etc/caddy/Caddyfile /etc/apt/apt.conf.d/52qg
systemctl daemon-reload
# La mémoire de secours : construire les pages en demande plus que faire tourner Le QG.
if [ "$(swapon --noheadings | wc -l)" = 0 ] && [ ! -e /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || { rm -f /swapfile; echo "Pas de mémoire de secours (sans gravité)."; }
fi

titre "Pare-feu : seulement le site et la connexion d'administration"
ufw allow 80/tcp > /dev/null; ufw allow 443 > /dev/null; ufw limit 22/tcp > /dev/null
ufw --force enable > /dev/null || echo "Pare-feu non activé : à vérifier."

titre "Installation du QG (2 à 5 minutes)"
systemctl start qg-maj || { journalctl -u qg-maj -n 40 --no-pager -o cat; [ -e /srv/qg/actuel ] || exit 1; echo "La dernière version n'a pas pu être mise en service : on garde la précédente."; }
systemctl enable -q qg qg-maj.timer caddy
systemctl restart qg caddy; systemctl start qg-maj.timer
for _ in $(seq 30); do curl -s -o /dev/null --max-time 3 http://127.0.0.1:3002/.interne/version && break; sleep 1; done

titre "Résultat"
qg etat
moi=$(curl -4 -s --max-time 10 https://api.ipify.org || true); vise=$(getent ahostsv4 "$hote" | awk 'NR==1{print $1}' || true)
if [ -n "$moi" ] && [ "$moi" != "$vise" ]; then echo; echo "À faire chez OVH : une ligne « A » pour $hote qui vise $moi (aujourd'hui : ${vise:-rien}). Le https se met en place tout seul ensuite."; fi
echo; echo "Le QG est installé, tâches planifiées arrêtées. Quand l'ancien est éteint : sudo qg taches oui"
