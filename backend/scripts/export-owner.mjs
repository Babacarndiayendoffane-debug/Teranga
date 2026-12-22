import "dotenv/config";
import Database from "better-sqlite3";
import { existsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const databaseFile = process.env.DATABASE_PATH?.trim()
  ? path.resolve(process.env.DATABASE_PATH)
  : path.resolve(process.cwd(), "data", "teranga.db");
const outputFile = path.resolve(
  process.argv[2] || path.join(os.homedir(), "teranga-owner-transfer.json"),
);

if (!existsSync(databaseFile)) {
  throw new Error(`Base TERANGA introuvable: ${databaseFile}`);
}
if (existsSync(outputFile)) {
  throw new Error(`Le fichier de destination existe déjà; refus de l'écraser: ${outputFile}`);
}

const db = new Database(databaseFile, { readonly: true, fileMustExist: true });
try {
  const integrity = db.pragma("integrity_check", { simple: true });
  if (integrity !== "ok") {
    throw new Error(`La base source n'est pas intègre: ${String(integrity)}`);
  }

  const owners = db.prepare(
    `SELECT id, email, password_hash, display_name, role, created_at, updated_at
     FROM users WHERE role = 'owner'`
  ).all();

  if (owners.length !== 1) {
    throw new Error(
      `Transfert refusé: exactement un compte propriétaire est attendu; trouvé: ${owners.length}.`,
    );
  }

  const owner = owners[0];
  const settingsColumns = new Set(
    db.pragma("table_info(settings)").map((column) => column.name),
  );
  const transferableSettings = [
    "default_model_config_id",
    "theme",
    "preferences_json",
    "memory_enabled",
  ].filter((column) => settingsColumns.has(column));
  const settings = transferableSettings.length
    ? db.prepare(
        `SELECT ${transferableSettings.join(", ")} FROM settings WHERE user_id = ?`
      ).get(owner.id) ?? null
    : null;

  const transfer = {
    format: "teranga-owner-transfer-v1",
    exportedAt: new Date().toISOString(),
    owner,
    settings,
  };

  writeFileSync(outputFile, `${JSON.stringify(transfer, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });

  console.log("Transfert préparé: un seul compte propriétaire et ses préférences.");
  console.log("Le mot de passe en clair n'est pas exporté; seul son hash est transféré.");
  console.log(`Fichier privé créé: ${outputFile}`);
  console.log("Ne le publiez pas, ne le committez pas et ne le partagez pas dans un chat.");
} finally {
  db.close();
}
