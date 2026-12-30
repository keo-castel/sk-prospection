#!/usr/bin/env bash
# Met Le QG à jour depuis GitHub, tout seul (qg-maj.timer, toutes les 5 minutes). Une nouvelle version n'est mise en
# service que si elle s'installe, se construit et répond ; si elle tombe une fois en service, l'ancienne revient.
# Tourne sous le compte « qgmaj », qui n'a accès ni aux clés, ni au programme en marche.
set -euo pipefail
umask 022
QG=${QG:-/srv/qg}
DEPOT=${QG_DEPOT:-https://github.com/keo-castel/sk-prospection.git}
BRANCHE=${QG_BRANCHE:-main}
PORT=${PORT:-3002}
NODE_LIGNE=latest-v24.x
export HOME=$QG/maison npm_config_update_notifier=false
mkdir -p "$QG"/{maison,node,versions}
exec 9>"$QG/.verrou"; flock -n 9 || { echo "Une mise à jour est déjà en cours."; exit 0; }
dire() { echo "$(date -u +%H:%M:%S) $*"; }
poser() { ln -sfn "$1" "$2.neuf" && mv -Tf "$2.neuf" "$2"; }   # remplace un lien d'un coup

# ---------- Node : une fois par jour, dernière version corrigée de la même ligne ----------
if [ ! -e "$QG/node/actuel" ] || [ -z "$(find "$QG/node/vu" -mmin -1440 2>/dev/null)" ]; then
  case $(uname -m) in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) echo "Machine non prévue : $(uname -m)"; exit 1 ;; esac
  if ligne=$(curl -fsS --max-time 30 "https://nodejs.org/dist/$NODE_LIGNE/SHASUMS256.txt" | grep "linux-$arch.tar.xz$"); then
    fichier=${ligne##* } ; dossier=${fichier%.tar.xz}
    if [ ! -d "$QG/node/$dossier" ]; then
      dire "Node : $dossier"
      tmp=$(mktemp -d "$QG/node/.prep.XXXX")
      curl -fsS --max-time 300 -o "$tmp/$fichier" "https://nodejs.org/dist/$NODE_LIGNE/$fichier"
      (cd "$tmp" && echo "$ligne" | sha256sum -c --quiet -)
      tar -xJf "$tmp/$fichier" -C "$tmp" && mv "$tmp/$dossier" "$QG/node/$dossier"
      rm -rf "$tmp"
    fi
    [ "$(readlink "$QG/node/actuel" 2>/dev/null)" = "$dossier" ] || poser "$dossier" "$QG/node/actuel"
    touch "$QG/node/vu"
  elif [ ! -e "$QG/node/actuel" ]; then echo "nodejs.org ne répond pas"; exit 1; fi
fi
export PATH=$QG/node/actuel/bin:/usr/local/bin:/usr/bin:/bin

# ---------- Le code ----------
[ -d "$QG/depot.git" ] || git init -q --bare "$QG/depot.git"
git -C "$QG/depot.git" fetch -q --depth 1 "$DEPOT" "$BRANCHE"
sha=$(git -C "$QG/depot.git" rev-parse FETCH_HEAD)
avant=$(readlink "$QG/actuel" 2>/dev/null || true)
[ "$avant" != "versions/$sha" ] || exit 0
if grep -qx "$sha" "$QG/refusees" 2>/dev/null; then exit 0; fi   # déjà essayée, ne marche pas : on attend la suivante
dire "Nouvelle version : ${sha:0:7}"
refuser() { echo "$sha" >> "$QG/refusees"; echo "Version ${sha:0:7} refusée : $1"; exit 1; }

neuve=$QG/versions/$sha
rm -rf "$neuve"; mkdir -p "$neuve"
git -C "$QG/depot.git" archive "$sha" | tar -x -C "$neuve"
cd "$neuve"
# Les paquets n'exécutent rien à l'installation. Un réseau en panne n'est pas la faute de la version : on réessaiera.
npm ci --ignore-scripts --no-audit --no-fund --loglevel=error || { rm -rf "$neuve"; echo "Installation des paquets impossible, nouvel essai dans 5 minutes."; exit 1; }
npm run build --silent > "$QG/construction.log" 2>&1 || { tail -20 "$QG/construction.log"; refuser "la construction échoue"; }
npm prune --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error

# ---------- Essai à blanc, sans aucune clé ni donnée ----------
essai=$(mktemp -d)
env -i PATH="$PATH" HOME="$essai" PORT=3999 QG_TACHES=non ALLOWED_EMAILS=essai@exemple.fr SKP_DATA_DIR="$essai" \
  node serveur/index.mjs > "$essai/journal" 2>&1 & pid=$!
code() { curl -s -o /dev/null --max-time "${3:-5}" -w '%{http_code}' "http://127.0.0.1:$1$2" || true; }
for _ in $(seq 40); do [ "$(code 3999 /.interne/version)" = 200 ] && break; sleep 0.5; done
vu="$(code 3999 /) $(code 3999 /api/public/sante) $(code 3999 /api/status)"
kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
if [ "$vu" != "200 200 401" ]; then tail -20 "$essai/journal"; rm -rf "$essai"; refuser "elle ne répond pas comme prévu ($vu)"; fi
rm -rf "$essai"

# ---------- En service ----------
poser "versions/$sha" "$QG/actuel"
if systemctl is-active -q qg 2>/dev/null; then
  bon=''
  # La nouvelle version doit prendre la place en 20 secondes (elle en met 3 à 5)…
  for _ in $(seq 20); do
    if curl -s --max-time 2 "http://127.0.0.1:$PORT/.interne/version" | grep -q "$sha"; then bon=1; break; fi
    sleep 1
  done
  # … et répondre. Base de données injoignable : la réponse tarde (7 secondes) mais arrive, ce n'est pas sa faute.
  if [ -n "$bon" ] && [ "$(code "$PORT" /api/public/sante 20)" != 200 ]; then bon=''; fi
  if [ -z "$bon" ] && [ -n "$avant" ]; then poser "$avant" "$QG/actuel"; refuser "elle ne démarre pas, l'ancienne revient"; fi
fi
dire "En service : ${sha:0:7}"
# On garde les trois dernières versions (retour en arrière, et travail encore en cours sur la précédente).
ls -1dt "$QG"/versions/*/ | tail -n +4 | while read -r v; do [ "$(readlink -f "$QG/actuel")" = "$(readlink -f "$v")" ] || rm -rf "$v"; done
