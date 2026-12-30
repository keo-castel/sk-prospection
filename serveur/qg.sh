#!/usr/bin/env bash
# « sudo qg … » : les gestes utiles sur le serveur du QG (installé par serveur/installer.sh).
set -euo pipefail
umask 022
F=/etc/qg/qg.env
aide() { cat <<'A'
sudo qg etat             tout va bien ?
sudo qg journal          ce qui s'est passé récemment
sudo qg cle NOM          changer une clé (exemple : sudo qg cle ANTHROPIC_API_KEY)
sudo qg taches oui|non   mettre en marche ou arrêter les tâches planifiées (chasse, envois, relève)
sudo qg maj              chercher une mise à jour tout de suite
A
}
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo."; exit 1; }
# Écrit NOM="valeur" dans les réglages, sans l'afficher. Guillemets, dollars et barres sont protégés pour systemd.
ecrire() {
  local nom=$1 valeur=$2 tmp
  tmp=$(mktemp /etc/qg/.reglages.XXXX)
  { grep -v "^$nom=" "$F" 2>/dev/null || true; printf '%s="%s"\n' "$nom" "$(printf '%s' "$valeur" | sed 's/[\\"`$]/\\&/g')"; } > "$tmp"
  chmod 600 "$tmp"; mv "$tmp" "$F"
}
case ${1:-} in
  etat)
    for s in qg caddy qg-maj.timer; do printf '%-14s %s\n' "$s" "$(systemctl is-active "$s" || true)"; done
    echo "version        $(basename "$(readlink -f /srv/qg/actuel)" | cut -c1-7)"
    echo "tâches         $(curl -s --max-time 5 http://127.0.0.1:3002/.interne/version | grep -q '"taches":true' && echo 'en marche' || echo 'arrêtées')"
    echo "santé          $(curl -s --max-time 10 http://127.0.0.1:3002/api/public/sante || echo 'ne répond pas')"
    df -h / | awk 'NR==2{print "disque         " $5 " utilisé"}'
    if [ -e /var/run/reboot-required ]; then echo "redémarrage    prévu cette nuit (mise à jour de sécurité)"; fi ;;
  journal) journalctl -u qg -u qg-maj -n "${2:-80}" --no-pager ;;
  cle)
    [[ ${2:-} =~ ^[A-Z][A-Z0-9_]*$ ]] || { aide; exit 1; }
    read -rsp "Nouvelle valeur de $2 (rien ne s'affiche) : " v < /dev/tty; echo
    ecrire "$2" "$v"; systemctl restart qg; echo "$2 enregistrée, QG relancé." ;;
  taches)
    [[ ${2:-} =~ ^(oui|non)$ ]] || { aide; exit 1; }
    ecrire QG_TACHES "$2"; systemctl restart qg; echo "Tâches planifiées : $2." ;;
  maj) systemctl start qg-maj; journalctl -u qg-maj -n 12 --no-pager -o cat ;;
  ecrire) ecrire "$2" "$(cat)" ;;   # pour installer.sh : la valeur arrive par l'entrée, jamais dans la ligne de commande
  *) aide ;;
esac
