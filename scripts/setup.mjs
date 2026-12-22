// Script exécuté par `npm run setup` à la racine du projet.
// Ne remplace jamais un .env existant (pour ne pas écraser une config déjà faite).
import { existsSync, copyFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function ensureEnv(dir) {
  const envPath = path.join(root, dir, ".env");
  const examplePath = path.join(root, dir, ".env.example");
  if (existsSync(envPath)) {
    console.log(`[setup] ${dir}/.env existe déjà — non modifié.`);
    return;
  }
  if (!existsSync(examplePath)) {
    console.warn(`[setup] ${dir}/.env.example introuvable, impossible de créer .env.`);
    return;
  }
  copyFileSync(examplePath, envPath);
  console.log(`[setup] ${dir}/.env créé à partir de .env.example.`);
}

console.log("=== TERANGA — configuration initiale ===\n");

ensureEnv("backend");
ensureEnv("apps/web");

console.log("\n[setup] Application des migrations de base de données…");
try {
  execSync("npm run migrate -w @teranga/backend", { cwd: root, stdio: "inherit" });
} catch (err) {
  console.error("\n[setup] Échec des migrations. Vérifiez backend/.env (DATABASE_PATH) puis relancez :");
  console.error("        npm run migrate");
  process.exit(1);
}

console.log("\n✅ Configuration terminée.");
console.log("\n⚠️  IMPORTANT : ouvrez backend/.env et renseignez :");
console.log("    - GEMINI_API_KEY (fournisseur IA principal recommandé)");
console.log("    - Les autres clés fournisseur sont facultatives et activées selon votre configuration.");
console.log("    - JWT_SECRET (générez une valeur aléatoire, ex: openssl rand -base64 48)");
console.log("\nPuis lancez : npm run dev");
