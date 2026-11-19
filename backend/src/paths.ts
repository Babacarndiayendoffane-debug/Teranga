import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const databasePath =
  process.env.DATABASE_PATH || path.join(backendRoot, "data", "teranga.db");
export const uploadsDirectory = path.join(backendRoot, "uploads");
