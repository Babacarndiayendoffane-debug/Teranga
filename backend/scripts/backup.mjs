import "dotenv/config";
import { createBackup } from "../dist/ops/backup.js";
import { databasePath, uploadsDirectory } from "../dist/paths.js";

const backupRoot = process.env.TERANGA_BACKUP_DIR;
if (!backupRoot?.trim()) {
  throw new Error("Définissez TERANGA_BACKUP_DIR vers un emplacement de sauvegarde protégé.");
}

const directory = await createBackup({
  databaseFile: databasePath,
  uploadDirectory: uploadsDirectory,
  backupRoot,
});

console.log(`[backup] Sauvegarde SQLite et fichiers TERANGA créée: ${directory}`);
