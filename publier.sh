#!/bin/bash
# Publie une nouvelle version de Mon Cahier.
#   ./publier.sh 0.2.0            (ou glisse ce fichier dans le Terminal puis tape la version)
#   ./publier.sh 0.2.0 "Ce qui change dans cette version"
# 1. met le numéro de version dans tauri.conf.json et Cargo.toml
# 2. enregistre les changements et les envoie sur GitHub avec l'étiquette v0.2.0
# 3. GitHub fabrique l'app (10 à 15 min) : les apps installées proposent ensuite la mise à jour.
set -e
cd "$(dirname "$0")"

VERSION="$1"
NOTES="${2:-Nouvelle version de Mon Cahier}"
if [ -z "$VERSION" ]; then
  ACTUELLE=$(python3 -c "import json;print(json.load(open('src-tauri/tauri.conf.json'))['version'])")
  read -r -p "Version actuelle : $ACTUELLE. Nouvelle version (ex. 0.2.0) : " VERSION
fi
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Version attendue au format 1.2.3 (reçu : $VERSION)"; exit 1
fi
if git rev-parse "v$VERSION" >/dev/null 2>&1; then
  echo "La version $VERSION existe déjà."; exit 1
fi

# 1. numéro de version
python3 - "$VERSION" <<'EOF'
import json, re, sys
v = sys.argv[1]
p = 'src-tauri/tauri.conf.json'
c = json.load(open(p)); c['version'] = v
json.dump(c, open(p, 'w'), ensure_ascii=False, indent=2); open(p, 'a').write('\n')
p = 'src-tauri/Cargo.toml'
t = open(p).read()
t = re.sub(r'(?m)^version = "[^"]*"', f'version = "{v}"', t, count=1)
open(p, 'w').write(t)
EOF

# 2. envoi sur GitHub
git add -A
git commit -m "Version $VERSION : $NOTES"
git tag -a "v$VERSION" -m "$NOTES"
git push origin HEAD
git push origin "v$VERSION"

echo
echo "Version $VERSION envoyée. GitHub la fabrique (10 à 15 minutes) :"
git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)#https://github.com/#; s#\.git$##; s#$#/actions#'
