import Database from "better-sqlite3";
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface BackupOptions {
  databaseFile: string;
  uploadDirectory: string;
  backupRoot: string;
  now?: Date;
}

export async function createBackup({
  databaseFile,
  uploadDirectory,
  backupRoot,
  now = new Date(),
}: BackupOptions): Promise<string> {
  const resolvedDatabase = path.resolve(databaseFile);
  const resolvedUploads = path.resolve(uploadDirectory);
  const resolvedRoot = path.resolve(backupRoot);

  if (databaseFile === ":memory:" || resolvedDatabase === path.parse(resolvedDatabase).root) {
    throw new Error("Le chemin de base de données ne permet pas de créer une sauvegarde.");
  }
  if (
    pathsOverlap(resolvedRoot, resolvedUploads) ||
    isWithin(resolvedRoot, resolvedDatabase)
  ) {
    throw new Error("Le répertoire de sauvegarde ne peut pas chevaucher les données TERANGA.");
  }

  const source = new Database(resolvedDatabase, { readonly: true, fileMustExist: true });
  let stagingDirectory: string | undefined;
  try {
    await mkdir(resolvedRoot, { recursive: true });
    stagingDirectory = await mkdtemp(path.join(resolvedRoot, ".teranga-backup-"));
    const databaseBackup = path.join(stagingDirectory, "teranga.sqlite");
    await source.backup(databaseBackup);

    const integrity = new Database(databaseBackup, { readonly: true, fileMustExist: true });
    try {
      const result = integrity.pragma("integrity_check", { simple: true });
      if (result !== "ok") {
        throw new Error(`La vérification SQLite de la sauvegarde a échoué: ${String(result)}`);
      }
    } finally {
      integrity.close();
    }

    const copiedUploads = path.join(stagingDirectory, "uploads");
    try {
      await cp(resolvedUploads, copiedUploads, { recursive: true, errorOnExist: true, force: false });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(copiedUploads);
    }

    const timestamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const backupName = `teranga-${timestamp}`;
    const completedDirectory = path.join(resolvedRoot, backupName);
    await writeFile(
      path.join(stagingDirectory, "manifest.json"),
      `${JSON.stringify({
        createdAt: now.toISOString(),
        database: "teranga.sqlite",
        uploads: "uploads",
      }, null, 2)}\n`,
      { flag: "wx" },
    );
    await rename(stagingDirectory, completedDirectory);
    stagingDirectory = undefined;
    return completedDirectory;
  } finally {
    source.close();
    if (stagingDirectory) {
      await rm(stagingDirectory, { recursive: true, force: true });
    }
  }
}

function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function pathsOverlap(first: string, second: string): boolean {
  return isWithin(first, second) || isWithin(second, first);
}
