#!/usr/bin/env bash
# Carte du code (graphify) : construite sur la machine à partir du code seul, sans IA et sans coût.
# Appelé par les hooks de .claude/settings.json : graphify.sh demarrage | search | read | compact
# Si graphify n'est pas disponible, le script ne fait rien : il ne bloque jamais le travail.
mode="${1:-}"
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
export PATH="$HOME/.local/bin:$PATH" GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1

case "$mode" in
  search|read|compact)
    command -v graphify >/dev/null 2>&1 || exit 0
    exec graphify hook-guard "$mode" ;;
  demarrage) ;;
  *) exit 0 ;;
esac

# Démarrage d'une session : installe graphify s'il manque, puis construit ou met à jour la carte.
# Le tout tourne en arrière-plan pour ne pas retarder la session (journal : graphify-out/demarrage.log).
mkdir -p graphify-out
nohup bash -c '
  if ! command -v graphify >/dev/null 2>&1; then
    if command -v uv >/dev/null 2>&1; then uv tool install -q "graphifyy[sql]"
    elif command -v pipx >/dev/null 2>&1; then pipx install "graphifyy[sql]"
    else python3 -m pip install -q --user "graphifyy[sql]"; fi
  fi
  command -v graphify >/dev/null 2>&1 || { echo "graphify indisponible : pas de carte"; exit 0; }
  if [ -f graphify-out/graph.json ]; then graphify update .
  else graphify extract . --code-only && graphify cluster-only . --no-label; fi
' >graphify-out/demarrage.log 2>&1 </dev/null &
exit 0
