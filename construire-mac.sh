#!/bin/bash
# Construit « Mon Cahier.app » sur Mac.
# Usage : ouvre le Terminal, glisse ce fichier dedans, appuie sur Entrée.
set -e
cd "$(dirname "$0")"

# 1. Outils nécessaires (une seule fois)
if ! xcode-select -p >/dev/null 2>&1; then
  echo "Il faut d'abord les outils Apple. Une fenêtre va s'ouvrir : clique sur Installer, puis relance ce script."
  xcode-select --install || true
  exit 1
fi
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
if ! command -v cargo >/dev/null 2>&1; then
  echo "Installation de Rust..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  . "$HOME/.cargo/env"
fi
if ! cargo tauri --version >/dev/null 2>&1; then
  echo "Installation de l'outil Tauri (5 à 10 minutes la première fois)..."
  cargo install tauri-cli --version "^2" --locked
fi

# 2. Icônes de l'app, à partir du logo
if [ ! -f src-tauri/icons/icon.icns ]; then
  (cd src-tauri && cargo tauri icon ../logo-app.svg && rm -rf icons/android icons/ios)
fi

# 3. Compilation de l'app Mac
# La clé de signature des mises à jour reste sur ce Mac (~/.tauri), jamais dans le projet.
if [ -f "$HOME/.tauri/mon-cahier.key" ]; then
  export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/mon-cahier.key"
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
  (cd src-tauri && cargo tauri build --bundles app,dmg)
else
  (cd src-tauri && cargo tauri build --bundles app,dmg --config '{"bundle":{"createUpdaterArtifacts":false}}')
fi

echo
echo "C'est prêt : src-tauri/target/release/bundle/macos/Mon Cahier.app"
echo "Tu peux la glisser dans le dossier Applications."
open "src-tauri/target/release/bundle/macos"
