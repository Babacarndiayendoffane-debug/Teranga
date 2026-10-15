// Script exécuté par `npm run diagnose`. Ne modifie rien, se contente de vérifier
// et d'afficher un rapport clair, y compris sur Windows.
import { existsSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const checks = [];

function check(label, fn) {
  try {
    const result = fn();
    checks.push({ label, ok: result.ok, detail: result.detail });
  } catch (err) {
    checks.push({ label, ok: false, detail: err.message });
  }
}

function readEnvFile(relPath) {
  const full = path.join(root, relPath);
  if (!existsSync(full)) return null;
  const content = readFileSync(full, "utf-8");
  const vars = {};
  for (const line of content.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) vars[m[1]] = m[2].trim();
  }
  return vars;
}

// --- Node / npm ---
check("Node.js installé", () => {
  const v = process.version;
  const major = parseInt(v.slice(1).split(".")[0], 10);
  return { ok: major >= 18, detail: `${v}${major < 18 ? " (⚠️ version 18+ recommandée)" : ""}` };
});

check("npm installé", () => {
  const v = execSync("npm --version").toString().trim();
  return { ok: true, detail: v };
});

// --- Fichiers .env ---
const backendEnv = readEnvFile("backend/.env");
check("backend/.env existe", () => ({
  ok: backendEnv !== null,
  detail: backendEnv === null ? "Manquant — lancez: npm run setup" : "OK",
}));

if (backendEnv) {
  check("ANTHROPIC_API_KEY renseignée", () => ({
    ok: !!backendEnv.ANTHROPIC_API_KEY,
    detail: backendEnv.ANTHROPIC_API_KEY
      ? `Renseignée (${backendEnv.ANTHROPIC_API_KEY.slice(0, 8)}…)`
      : "Manquante — le chat ne fonctionnera pas sans elle",
  }));
  check("JWT_SECRET renseigné", () => ({
    ok: !!backendEnv.JWT_SECRET,
    detail: backendEnv.JWT_SECRET ? "Renseigné" : "Manquant — le serveur refusera de démarrer",
  }));
}

const webEnv = readEnvFile("apps/web/.env");
check("apps/web/.env existe", () => ({
  ok: webEnv !== null,
  detail: webEnv === null ? "Manquant — lancez: npm run setup" : "OK",
}));

// --- Dépendances installées ---
check("node_modules (racine) installé", () => ({
  ok: existsSync(path.join(root, "node_modules")),
  detail: existsSync(path.join(root, "node_modules")) ? "OK" : "Manquant — lancez: npm install",
}));

// --- Base de données ---
check("Base de données SQLite créée", () => {
  const dbPath = backendEnv?.DATABASE_PATH || path.join(root, "backend/data/teranga.db");
  const exists = existsSync(dbPath);
  return { ok: exists, detail: exists ? dbPath : "Non trouvée — lancez: npm run migrate" };
});

// --- Backend en cours d'exécution (best-effort) ---
check("Backend joignable sur http://localhost:4000", () => {
  try {
    const out = execSync(
      process.platform === "win32"
        ? 'curl.exe -s -m 2 http://localhost:4000/api/health'
        : 'curl -s -m 2 http://localhost:4000/api/health',
      { stdio: ["ignore", "pipe", "ignore"] }
    ).toString();
    const parsed = JSON.parse(out);
    return { ok: parsed.status === "ok", detail: `providers actifs: ${parsed.providers.join(", ") || "aucun"}` };
  } catch {
    return { ok: false, detail: "Pas de réponse (le backend est-il démarré avec `npm run dev`?)" };
  }
});

// --- Rapport ---
console.log("\n=== TERANGA — Diagnostic ===\n");
let hasFailure = false;
for (const c of checks) {
  const icon = c.ok ? "✅" : "❌";
  if (!c.ok) hasFailure = true;
  console.log(`${icon} ${c.label}${c.detail ? ` — ${c.detail}` : ""}`);
}

console.log("");
if (hasFailure) {
  console.log("⚠️  Des problèmes ont été détectés ci-dessus. Corrigez-les puis relancez: npm run diagnose");
} else {
  console.log("✅ Tout semble en ordre.");
}
