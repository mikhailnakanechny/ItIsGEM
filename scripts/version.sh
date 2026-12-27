#!/usr/bin/env bash
# ItIsGEM — версия сборки = номер коммита (v0.001, v0.002, ...)
# --stamp пишет версию в двое мест: index.html (бейдж v0.0NN) и sw.js
# (const CACHE = 'itisgem-v0.0NN' — смена имени кеша на каждый деплой
# гарантирует, что возвращающийся пользователь не останется на старом JS).
# Использование:
#   scripts/version.sh            — показать текущую версию из index.html
#   scripts/version.sh --stamp    — записать версию по числу коммитов
#   scripts/version.sh --stamp N  — записать конкретную версию
set -euo pipefail
cd "$(dirname "$0")/.."

FILE=index.html
CURRENT=$(sed -n 's/.*id="app-version"[^>]*>\(v[0-9.]*\).*/\1/p' "$FILE" | head -1 || true)

if [ "${1:-}" = "--stamp" ]; then
  if [ -n "${2:-}" ]; then
    VERSION="$2"
  else
    N=$(git rev-list --count HEAD)
    VERSION=$(printf "v0.0%02d" "$N")
  fi
  if [ -z "$CURRENT" ]; then
    echo "version badge not found in $FILE" >&2; exit 1
  fi
  # заменяем только содержимое span#app-version
  perl -0pi -e "s/(id=\"app-version\"[^>]*>)v[0-9.]+(\s*<)/\${1}$VERSION\${2}/" "$FILE"
  # имя кеша Service Worker привязано к версии (см. sw.js CACHE)
  if [ -f sw.js ]; then
    perl -pi -e "s/(const CACHE = ')itisgem-v[0-9.]+(')/\${1}itisgem-$VERSION\${2}/" sw.js
  fi
  echo "version: $CURRENT -> $VERSION"
else
  echo "${CURRENT:-unknown}"
fi
