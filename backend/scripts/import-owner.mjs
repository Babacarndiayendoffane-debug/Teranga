import "dotenv/config";
import Database from "better-sqlite3";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const inputFile = process.argv[2];
if (!inputFile) {
  throw new Error("Usage: npm run owner:import -- <fichier-de-transfert-prive.json>");
}

const transferFile = path.resolve(inputFile);
if (!existsSync(transferFile)) {
  throw new Error(`Fichier de transfert introuvable: ${transferFile}`);
}

let transfer;
try {
  transfer = JSON.parse(readFileSync(transferFile, "utf8"));
} catch {
  throw new Error("Le fichier de transfert est illisible ou son JSON est invalide.");
}

if (
  !transfer ||
  transfer.format !== "teranga-owner-transfer-v1" ||
  !transfer.owner ||
  typeof transfer.owner !== "object" ||
  Array.isArray(transfer.owner)
) {
  throw new Error("Format de transfert TERANGA non reconnu.");
}

const owner = transfer.owner;
const email = typeof owner.email === "string" ? owner.email.trim().toLowerCase() : "";
const passwordHash = typeof owner.password_hash === "string" ? owner.password_hash : "";
const displayName = typeof owner.display_name === "string" ? owner.display_name.trim() : "";

if (
  typeof owner.id !== "string" || !owner.id.trim() ||
  !email || !email.includes("@") ||
  !/^\\$2[aby]\\$\\d{2}\\$[./A-Za-z0-9]{53}$/.test(passwordHash) ||
  owner.role !== "owner" ||
  !displayName ||
  typeof owner.created_at !== "string" ||
  typeof owner.updated_at !== "string"
) {
  throw new Error("Le compte propriétaire exporté est incomplet ou invalide.");
}

const databaseFile = process.env.DATABASE_PATH?.trim()
  ? path.resolve(process.env.DATABASE_PATH)
  : path.resolve(process.cwd(), "data", "teranga.db");
const db = new Database(databaseFile);
db.pragma("foreign_keys = ON");

try {
  const integrity = db.pragma("integrity_check", { simple: true });
  if (integrity !== "ok") {
    throw new Error(`La base cible n'est pas intègre: ${String(integrity)}`);
  }

  const importOwner = db.transaction(() => {
    const ownerExists = db.prepare(
      "SELECT 1 AS present FROM users WHERE role = 'owner' LIMIT 1"
    ).get();
    if (ownerExists) {
      throw new Error("Import refusé: un compte propriétaire existe déjà dans cette base.");
    }

    const conflict = db.prepare(
      "SELECT 1 AS present FROM users WHERE id = ? OR lower(email) = lower(?) LIMIT 1"
    ).get(owner.id, email);
    if (conflict) {
      throw new Error("Import refusé: l'identifiant ou l'adresse email existe déjà dans la base cible.");
    }

    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'owner', ?, ?)`
    ).run(owner.id, email, passwordHash, displayName, owner.created_at, owner.updated_at);

    const availableSettings = new Set(
      db.pragma("table_info(settings)").map((column) => column.name),
    );
    const settingsData = transfer.settings && typeof transfer.settings === "object" &&
      !Array.isArray(transfer.settings) ? transfer.settings : {};
    const settingsValues = { user_id: owner.id };

    for (const column of ["default_model_config_id", "theme", "preferences_json", "memory_enabled"]) {
      if (!availableSettings.has(column) || settingsData[column] === undefined) continue;
      const value = settingsData[column];

      if (column === "default_model_config_id") {
        if (value === null) {
          settingsValues[column] = null;
        } else if (typeof value === "string" && db.prepare(
          "SELECT 1 AS present FROM model_configs WHERE id = ?"
        ).get(value)) {
          settingsValues[column] = value;
        } else {
          settingsValues[column] = null;
        }
      } else if (column === "theme" && typeof value === "string") {
        settingsValues[column] = value;
      } else if (column === "preferences_json" && typeof value === "string") {
        try {
          JSON.parse(value);
          settingsValues[column] = value;
        } catch {
          settingsValues[column] = "{}";
        }
      } else if (column === "memory_enabled" && (value === 0 || value === 1)) {
        settingsValues[column] = value;
      }
    }

    const settingColumns = Object.keys(settingsValues);
    const placeholders = settingColumns.map(() => "?").join(", ");
    db.prepare(
      `INSERT INTO settings (${settingColumns.join(", ")}) VALUES (${placeholders})`
    ).run(...settingColumns.map((column) => settingsValues[column]));

    return db.prepare(
      "SELECT id, email, display_name, role FROM users WHERE id = ?"
    ).get(owner.id);
  });

  const imported = importOwner.immediate();
  console.log("Compte propriétaire importé avec succès.");
  console.log(`Rôle confirmé: ${imported.role}`);
  console.log("Le mot de passe habituel est conservé; reconnectez-vous pour recevoir une nouvelle session.");
  console.log("Aucune conversation, document, pièce jointe ni autre compte n'a été transféré.");
} finally {
  db.close();
}
