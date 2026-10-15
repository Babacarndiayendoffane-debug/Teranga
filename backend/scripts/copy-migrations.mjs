// Copie les fichiers de migration SQL (que tsc ignore) vers dist/,
// pour que le binaire compilé (npm run build && npm start) les trouve
// au même chemin relatif que le code source en dev.
import { cpSync, existsSync } from "node:fs";

const src = "src/db/migrations";
const dest = "dist/db/migrations";

if (existsSync(src)) {
  cpSync(src, dest, { recursive: true });
  console.log(`[build] Migrations copiées vers ${dest}`);
} else {
  console.warn(`[build] Dossier ${src} introuvable, rien à copier.`);
}
