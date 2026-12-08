// Pas de fenêtre de console en version finale
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Mon Cahier : tout est gardé sur l'appareil, dans « Application Support/Mon Cahier » :
//!   recettes/<id>.json   une recette = un fichier (créé quand on l'ajoute, effacé quand on la supprime)
//!   photos/<id>.jpg      sa photo, à part, en JPEG (plus léger que dans le texte)
//!   reglages.json        la liste des dossiers
//! Rien n'est envoyé sur internet.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::fs;
use std::path::{Path, PathBuf};
use tauri_plugin_updater::UpdaterExt;

fn racine() -> Result<PathBuf, String> {
    let base = dirs::data_dir().ok_or("Dossier de l'application introuvable")?;
    let d = base.join("Mon Cahier");
    for sous in ["recettes", "photos"] {
        fs::create_dir_all(d.join(sous)).map_err(|e| format!("Impossible de créer {}: {e}", d.display()))?;
    }
    Ok(d)
}

/// Un identifiant de recette ne contient que des lettres et des chiffres : il ne peut pas sortir du dossier.
fn id_valide(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric()) {
        Ok(id)
    } else {
        Err("Identifiant de recette invalide".into())
    }
}

/// Écrit d'abord un fichier temporaire puis le met à la place : une coupure ne peut pas abîmer le fichier.
fn ecrire_sur(chemin: &Path, octets: &[u8]) -> Result<(), String> {
    let tmp = chemin.with_extension("tmp");
    fs::write(&tmp, octets).map_err(|e| format!("Écriture impossible : {e}"))?;
    fs::rename(&tmp, chemin).map_err(|e| format!("Écriture impossible : {e}"))
}

fn effacer(chemin: &Path) {
    if chemin.exists() {
        let _ = fs::remove_file(chemin);
    }
}

/// Ancienne version (un seul gros fichier recettes.json) : on la découpe une fois en un fichier par recette.
fn migrer(d: &Path) {
    let ancien = d.join("recettes.json");
    let Ok(texte) = fs::read_to_string(&ancien) else { return };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&texte) else { return };
    if let Some(dossiers) = v.get("dossiers") {
        let _ = ecrire_sur(&d.join("reglages.json"), serde_json::json!({ "dossiers": dossiers }).to_string().as_bytes());
    }
    for mut r in v.get("recettes").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
        let Some(id) = r.get("id").and_then(|x| x.as_str()).map(String::from) else { continue };
        if id_valide(&id).is_err() {
            continue;
        }
        if let Some(photo) = r.get("photo").and_then(|x| x.as_str()).and_then(|p| p.split_once(',')).map(|(_, b)| b.to_string()) {
            if let Ok(octets) = B64.decode(photo) {
                let _ = ecrire_sur(&d.join("photos").join(format!("{id}.jpg")), &octets);
            }
        }
        r["photo"] = serde_json::Value::Null;
        let _ = ecrire_sur(&d.join("recettes").join(format!("{id}.json")), r.to_string().as_bytes());
    }
    effacer(&ancien);
    effacer(&d.join("recettes.precedent.json"));
}

/// Toutes les recettes (texte JSON de chacune), avec leur photo prête à afficher.
#[tauri::command]
fn lister_recettes() -> Result<Vec<String>, String> {
    let d = racine()?;
    migrer(&d);
    let mut liste = Vec::new();
    for e in fs::read_dir(d.join("recettes")).map_err(|e| e.to_string())?.flatten() {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let Ok(texte) = fs::read_to_string(&p) else { continue };
        let Ok(mut r) = serde_json::from_str::<serde_json::Value>(&texte) else { continue };
        let id = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
        r["id"] = id.clone().into();
        let photo = d.join("photos").join(format!("{id}.jpg"));
        r["photo"] = match fs::read(&photo) {
            Ok(o) => format!("data:image/jpeg;base64,{}", B64.encode(o)).into(),
            Err(_) => "".into(),
        };
        liste.push(r.to_string());
    }
    Ok(liste)
}

/// Ajoute ou met à jour une recette (son propre fichier).
/// photo : absente = on n'y touche pas ; vide = on l'efface ; « data:image/jpeg;base64,… » = on la remplace.
#[tauri::command]
fn enregistrer_recette(id: String, recette: String, photo: Option<String>) -> Result<(), String> {
    let id = id_valide(&id)?;
    let mut v: serde_json::Value = serde_json::from_str(&recette).map_err(|_| "Recette invalide, rien n'a été enregistré")?;
    v["photo"] = serde_json::Value::Null; // la photo vit dans son propre fichier
    let d = racine()?;
    ecrire_sur(&d.join("recettes").join(format!("{id}.json")), v.to_string().as_bytes())?;
    let chemin_photo = d.join("photos").join(format!("{id}.jpg"));
    match photo.as_deref() {
        None => {}
        Some("") => effacer(&chemin_photo),
        Some(data) => {
            let base = data.split_once(',').map(|(_, b)| b).ok_or("Photo invalide")?;
            let octets = B64.decode(base).map_err(|_| "Photo invalide")?;
            ecrire_sur(&chemin_photo, &octets)?;
        }
    }
    Ok(())
}

/// Supprime la recette et sa photo : les fichiers disparaissent de l'appareil.
#[tauri::command]
fn supprimer_recette(id: String) -> Result<(), String> {
    let id = id_valide(&id)?;
    let d = racine()?;
    effacer(&d.join("recettes").join(format!("{id}.json")));
    effacer(&d.join("photos").join(format!("{id}.jpg")));
    Ok(())
}

#[tauri::command]
fn lire_reglages() -> Result<String, String> {
    let f = racine()?.join("reglages.json");
    Ok(fs::read_to_string(f).unwrap_or_default())
}

#[tauri::command]
fn enregistrer_reglages(contenu: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&contenu).map_err(|_| "Réglages invalides")?;
    ecrire_sur(&racine()?.join("reglages.json"), contenu.as_bytes())
}

// ---------- Liste de courses dans l'app Rappels ----------
// Passe par AppleScript (osascript) : la première fois, le Mac demande
// « Mon Cahier souhaite contrôler Rappels » ; il faut répondre OK.
// Les textes sont donnés comme arguments, jamais collés dans le script : un nom bizarre ne peut rien casser.

const SCRIPT_RAPPELS: &str = r#"on run argv
  set nomListe to item 1 of argv
  set noteRecette to item 2 of argv
  set ajoutes to 0
  tell application "Reminders"
    if not (exists list nomListe) then make new list with properties {name:nomListe}
    set laListe to list nomListe
    set dejaLa to name of (reminders of laListe whose completed is false)
    repeat with i from 3 to count of argv
      set article to item i of argv
      if dejaLa does not contain article then
        make new reminder at end of laListe with properties {name:article, body:noteRecette}
        set ajoutes to ajoutes + 1
      end if
    end repeat
  end tell
  return ajoutes
end run"#;

/// Ajoute les articles à la liste (créée si besoin). Renvoie combien ont été ajoutés
/// (un article déjà présent et pas encore coché n'est pas ajouté deux fois).
#[tauri::command]
async fn ajouter_courses(liste: String, note: String, articles: Vec<String>) -> Result<u32, String> {
    let liste = liste.trim().to_string();
    let articles: Vec<String> = articles.into_iter().map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).collect();
    if liste.is_empty() {
        return Err("Donne un nom à la liste".into());
    }
    if articles.is_empty() {
        return Err("Aucun ingrédient choisi".into());
    }
    let sortie = tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("/usr/bin/osascript")
            .arg("-e")
            .arg(SCRIPT_RAPPELS)
            .arg(&liste)
            .arg(&note)
            .args(&articles)
            .output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Impossible d'ouvrir Rappels : {e}"))?;
    if !sortie.status.success() {
        let err = String::from_utf8_lossy(&sortie.stderr);
        if err.contains("-1743") || err.contains("-10004") || err.to_lowercase().contains("not authorized") {
            return Err("Mon Cahier n'a pas le droit d'utiliser Rappels. Va dans Réglages Système › Confidentialité et sécurité › Automatisation, et coche Rappels sous Mon Cahier.".into());
        }
        return Err(format!("Rappels a refusé : {}", err.trim()));
    }
    Ok(String::from_utf8_lossy(&sortie.stdout).trim().parse().unwrap_or(0))
}

// ---------- Mises à jour ----------
// Chaque version publiée sur GitHub (voir publier.sh) contient un fichier latest.json signé.
// L'app le lit au démarrage quand internet est là, et propose la nouvelle version.

#[derive(serde::Serialize)]
struct MajDispo {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
fn version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Regarde sur GitHub s'il existe une version plus récente. Rien si l'app est à jour.
#[tauri::command]
async fn maj_verifier(app: tauri::AppHandle) -> Result<Option<MajDispo>, String> {
    let maj = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(maj.map(|m| MajDispo { version: m.version.clone(), notes: m.body.clone() }))
}

/// Télécharge la nouvelle version, vérifie sa signature, la met à la place de l'ancienne et relance l'app.
#[tauri::command]
async fn maj_installer(app: tauri::AppHandle) -> Result<(), String> {
    let Some(maj) = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Err("Aucune mise à jour à installer".into());
    };
    maj.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            lister_recettes,
            enregistrer_recette,
            supprimer_recette,
            lire_reglages,
            enregistrer_reglages,
            ajouter_courses,
            version,
            maj_verifier,
            maj_installer
        ])
        .run(tauri::generate_context!())
        .expect("impossible de démarrer l'application");
}

#[cfg(test)]
mod tests {
    use super::*;

    // Un seul test : il change HOME pour travailler dans un dossier temporaire.
    #[test]
    fn un_fichier_par_recette() {
        let tmp = std::env::temp_dir().join(format!("mon-cahier-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        std::env::set_var("HOME", &tmp);
        let d = racine().unwrap();
        assert!(d.starts_with(&tmp));

        // ancienne version : un seul gros fichier -> découpé
        let photo = format!("data:image/jpeg;base64,{}", B64.encode([0xFFu8, 0xD8, 0xFF, 1, 2, 3]));
        let ancien = serde_json::json!({"dossiers": ["Plats", "Pains"], "recettes": [
            {"id": "a1", "nom": "Blanquette", "photo": photo},
            {"id": "b2", "nom": "Clafoutis", "photo": ""}]});
        fs::write(d.join("recettes.json"), ancien.to_string()).unwrap();
        let liste = lister_recettes().unwrap();
        assert_eq!(liste.len(), 2);
        assert!(!d.join("recettes.json").exists());
        assert!(d.join("recettes/a1.json").exists() && d.join("photos/a1.jpg").exists());
        assert!(!d.join("photos/b2.jpg").exists());
        assert!(lire_reglages().unwrap().contains("Pains"));
        let a1: serde_json::Value = serde_json::from_str(liste.iter().find(|t| t.contains("a1")).unwrap()).unwrap();
        assert_eq!(a1["photo"].as_str().unwrap(), photo);
        // le fichier de la recette ne contient pas la photo
        assert!(!fs::read_to_string(d.join("recettes/a1.json")).unwrap().contains("base64"));

        // ajout -> un fichier de plus ; photo inchangée quand on ne l'envoie pas
        enregistrer_recette("c3".into(), r#"{"id":"c3","nom":"Soupe"}"#.into(), Some(photo.clone())).unwrap();
        assert!(d.join("recettes/c3.json").exists() && d.join("photos/c3.jpg").exists());
        enregistrer_recette("c3".into(), r#"{"id":"c3","nom":"Soupe de potiron"}"#.into(), None).unwrap();
        assert!(d.join("photos/c3.jpg").exists());
        assert!(fs::read_to_string(d.join("recettes/c3.json")).unwrap().contains("potiron"));
        // photo retirée
        enregistrer_recette("c3".into(), r#"{"id":"c3","nom":"Soupe"}"#.into(), Some(String::new())).unwrap();
        assert!(!d.join("photos/c3.jpg").exists());

        // suppression -> les fichiers disparaissent
        supprimer_recette("a1".into()).unwrap();
        assert!(!d.join("recettes/a1.json").exists() && !d.join("photos/a1.jpg").exists());
        assert_eq!(lister_recettes().unwrap().len(), 2);

        // un identifiant ne peut pas sortir du dossier
        assert!(supprimer_recette("../reglages".into()).is_err());
        assert!(enregistrer_recette("../x".into(), "{}".into(), None).is_err());
        let _ = fs::remove_dir_all(&tmp);
    }
}
