import "dotenv/config";
import { restoreBackup } from "../src/ops/restore.js";

const backupDirectory = process.env.TERANGA_RESTORE_BACKUP;
const restoreDirectory = process.env.TERANGA_RESTORE_DIR;

if (!backupDirectory?.trim() || !restoreDirectory?.trim()) {
  throw new Error(
    "Définissez TERANGA_RESTORE_BACKUP et TERANGA_RESTORE_DIR. La destination doit être nouvelle et vide d'existence.",
  );
}

const restoredDirectory = await restoreBackup({ backupDirectory, restoreDirectory });
console.log(`[restore] Sauvegarde restaurée dans un nouveau répertoire: ${restoredDirectory}`);
