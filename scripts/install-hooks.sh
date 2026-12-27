#!/usr/bin/env bash
# Установка git-хука, который проставляет версию (v0.0NN) после каждого коммита.
# Запускать один раз после клонирования: scripts/install-hooks.sh
set -euo pipefail
cd "$(dirname "$0")/.."
HOOK=.git/hooks/post-commit
cat > "$HOOK" <<'HOOK_EOF'
#!/usr/bin/env bash
# Обновляет версию в index.html после каждого коммита (v0.0NN = число коммитов)
cd "$(dirname "$0")/../.."
[ -f scripts/version.sh ] || exit 0
BEFORE=$(sed -n 's/.*id="app-version"[^>]*>\(v[0-9.]*\).*/\1/p' index.html 2>/dev/null | head -1 || true)
scripts/version.sh --stamp >/dev/null 2>&1 || exit 0
AFTER=$(sed -n 's/.*id="app-version"[^>]*>\(v[0-9.]*\).*/\1/p' index.html 2>/dev/null | head -1 || true)
if [ "$BEFORE" != "$AFTER" ]; then
  git add index.html sw.js 2>/dev/null || git add index.html
  git commit --amend --no-edit --quiet
  echo "🔄 версия обновлена: $AFTER"
fi
HOOK_EOF
chmod +x "$HOOK"
echo "post-commit hook installed: $(pwd)/$HOOK"
