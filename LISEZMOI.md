# Mon Cahier

Ton carnet de recettes privé, en application Mac, dans le style « Cahier ».
C'est une app Tauri, comme « Outils Logistique » : l'interface en HTML est dans `src/`, le reste dans `src-tauri/`.

## Ce que fait l'app

- **Accueil** : toutes tes recettes en cartes, avec une recherche (nom, ingrédient, étiquette, note), des filtres « 30 min ou moins » et par étiquette, et un tri (récentes, par nom, les plus rapides).
- **Dossiers** : Plats, Desserts, Sauces, Entrées, plus ceux que tu ajoutes. **Favoris** et **À tester** dans le menu.
- **Écrire une recette** : nom, temps, nombre de personnes, dossier, ingrédients et étapes (Entrée ajoute une ligne), photo (clique ou glisse-la), étiquettes, note perso.
- **Lire une recette** : cases à cocher pour les ingrédients, et le bouton − / + recalcule les quantités selon le nombre de personnes.
- **Mode cuisine** : une étape à la fois, en gros caractères. Flèches du clavier ou boutons pour avancer, Échap pour sortir.
- **Mises à jour** : quand une nouvelle version existe sur GitHub et que le Mac est connecté à internet, un encart jaune « Nouvelle version » apparaît dans le menu. Un clic l'installe et relance l'app.

## Où sont gardées les recettes

Tout est enregistré tout de suite, sur l'appareil, sans bouton à cliquer :

```
~/Library/Application Support/Mon Cahier/
  recettes/<id>.json   une recette = un fichier
  photos/<id>.jpg      sa photo (réduite à 1200 px)
  reglages.json        la liste des dossiers
```

Ajouter une recette crée son fichier, la modifier le met à jour, la supprimer efface son fichier et sa photo.
Rien n'est envoyé sur internet. Les mises à jour de l'app ne touchent pas à ce dossier.

## Publier une nouvelle version

Une fois le projet relié à GitHub :

1. Ouvre le **Terminal** dans ce dossier.
2. Lance `./publier.sh 0.2.0` (avec le nouveau numéro).
3. GitHub fabrique l'app pour les Mac Apple et Intel (10 à 15 minutes), puis la publie.
4. Les apps installées proposent alors la mise à jour toutes seules.

Les mises à jour sont signées. La clé de signature est sur ce Mac, dans `~/.tauri/mon-cahier.key` : ne la partage pas et garde-en une copie. Sans elle, tu ne pourras plus publier de mises à jour pour les apps déjà installées. Sur GitHub, elle est rangée dans le secret `TAURI_SIGNING_PRIVATE_KEY` du dépôt.

## Faire l'app sur ce Mac

1. Ouvre le **Terminal**.
2. Glisse `construire-mac.sh` dans la fenêtre, puis appuie sur **Entrée**.
3. À la fin, le dossier avec **Mon Cahier.app** s'ouvre. Glisse l'app dans **Applications**.

Si le Mac affiche « développeur non identifié », fais un clic droit sur l'app > **Ouvrir**.

## Continuer avec Claude

Ouvre ce dossier dans Claude Code et demande ce que tu veux changer. Pour tester vite sans tout recompiler : dans `src-tauri`, lance `cargo tauri dev`.
