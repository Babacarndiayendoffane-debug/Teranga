import Database from "better-sqlite3";
import {
  constants as fsConstants,
  cp,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const INCOMPLETE_MARKER = ".teranga-restore-incomplete";

interface BackupManifest {
  createdAt: string;
  database: "teranga.sqlite";
  uploads: "uploads";
}

export interface RestoreOptions {
  backupDirectory: string;
  restoreDirectory: string;
}

export interface RestoreFileOperations {
  copyFile(source: string, destination: string): Promise<void>;
  copyDirectory(source: string, destination: string): Promise<void>;
  writeFile(destination: string, contents: string | Buffer): Promise<void>;
  unlink(filePath: string): Promise<void>;
  removeDirectory(directoryPath: string): Promise<void>;
}

interface OwnedDirectory {
  path: string;
  realPath: string;
  device: number;
  inode: number;
}

const defaultFileOperations: RestoreFileOperations = {
  copyFile: async (source, destination) => {
    await copyFile(source, destination, fsConstants.COPYFILE_EXCL);
  },
  copyDirectory: copyDirectoryWithoutOverwrite,
  writeFile: async (destination, contents) => {
    await writeFile(destination, contents, { flag: "wx" });
  },
  unlink,
  removeDirectory: async (directoryPath) => {
    await rm(directoryPath, { recursive: true, force: false });
  },
};

export async function restoreBackup({
  backupDirectory,
  restoreDirectory,
}: RestoreOptions, fileOperations: RestoreFileOperations = defaultFileOperations): Promise<string> {
  const backupPath = path.resolve(backupDirectory);
  const backupEntry = await lstat(backupPath);
  if (!backupEntry.isDirectory() || backupEntry.isSymbolicLink()) {
    throw new Error("La source de sauvegarde doit être un répertoire réel.");
  }
  const source = await realpath(backupPath);
  const destination = await resolveNewDestination(restoreDirectory);
  if (pathsOverlap(source, destination)) {
    throw new Error("La destination ne peut pas chevaucher la sauvegarde source.");
  }

  const sourceEntries = (await readdir(source)).sort();
  if (
    sourceEntries.length !== 3 ||
    sourceEntries[0] !== "manifest.json" ||
    sourceEntries[1] !== "teranga.sqlite" ||
    sourceEntries[2] !== "uploads"
  ) {
    throw new Error("La sauvegarde doit contenir uniquement manifest.json, teranga.sqlite et uploads.");
  }

  const manifestPath = path.join(source, "manifest.json");
  const databasePath = path.join(source, "teranga.sqlite");
  const uploadsPath = path.join(source, "uploads");
  await requireRegularFile(manifestPath);
  await requireRegularFile(databasePath);
  await requireSafeDirectoryTree(uploadsPath);
  await validateManifest(manifestPath);
  await verifyDatabase(databasePath);

  const destinationParent = path.dirname(destination);
  const finalDestination = destination;
  await ensureDoesNotExist(finalDestination);

  let stagingDirectory: OwnedDirectory | undefined;
  let destinationDirectory: OwnedDirectory | undefined;
  try {
    const stagingPath = await mkdtemp(
      path.join(destinationParent, `.teranga-restore-${path.basename(finalDestination)}-`),
    );
    stagingDirectory = await identifyOwnedDirectory(stagingPath);
    await cp(databasePath, path.join(stagingPath, "teranga.sqlite"), { errorOnExist: true });
    await cp(uploadsPath, path.join(stagingPath, "uploads"), {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    await writeFile(
      path.join(stagingPath, "manifest.json"),
      await readFile(manifestPath),
      { flag: "wx" },
    );
    await verifyDatabase(path.join(stagingPath, "teranga.sqlite"));
    await ensureDoesNotExist(finalDestination);
    await mkdir(finalDestination);
    destinationDirectory = await identifyOwnedDirectory(finalDestination);
    const completionMarker = path.join(finalDestination, INCOMPLETE_MARKER);
    await fileOperations.writeFile(completionMarker, "Restoration incomplete\n");
    await fileOperations.copyFile(
      path.join(stagingPath, "teranga.sqlite"),
      path.join(finalDestination, "teranga.sqlite"),
    );
    await fileOperations.copyDirectory(
      path.join(stagingPath, "uploads"),
      path.join(finalDestination, "uploads"),
    );
    await verifyDatabase(path.join(finalDestination, "teranga.sqlite"));
    await fileOperations.copyFile(
      path.join(stagingPath, "manifest.json"),
      path.join(finalDestination, "manifest.json"),
    );
    await fileOperations.unlink(completionMarker);
    await removeOwnedDirectory(stagingDirectory, fileOperations);
    stagingDirectory = undefined;
    destinationDirectory = undefined;
    return finalDestination;
  } catch (error) {
    const cleanupErrors: Error[] = [];
    if (destinationDirectory) {
      try {
        await removeOwnedDirectory(destinationDirectory, fileOperations);
      } catch (cleanupError) {
        cleanupErrors.push(asError(cleanupError));
      }
    }
    if (stagingDirectory) {
      try {
        await removeOwnedDirectory(stagingDirectory, fileOperations);
      } catch (cleanupError) {
        cleanupErrors.push(asError(cleanupError));
      }
    }
    if (cleanupErrors.length) {
      throw new AggregateError(
        [asError(error), ...cleanupErrors],
        "La restauration a échoué et au moins un répertoire temporaire n'a pas pu être nettoyé. " +
        "Tout répertoire de destination restant porte un marqueur d'incomplétude.",
      );
    }
    throw error;
  }
}

async function identifyOwnedDirectory(directoryPath: string): Promise<OwnedDirectory> {
  const [canonicalPath, details] = await Promise.all([realpath(directoryPath), lstat(directoryPath)]);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error("Le répertoire créé par la restauration n'est plus un répertoire normal.");
  }
  return {
    path: directoryPath,
    realPath: canonicalPath,
    device: details.dev,
    inode: details.ino,
  };
}

async function removeOwnedDirectory(
  ownedDirectory: OwnedDirectory,
  fileOperations: RestoreFileOperations,
): Promise<void> {
  let current: OwnedDirectory;
  try {
    current = await identifyOwnedDirectory(ownedDirectory.path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error("Le répertoire temporaire a changé; suppression automatique refusée.", { cause: error });
  }

  if (
    current.realPath !== ownedDirectory.realPath ||
    current.device !== ownedDirectory.device ||
    current.inode !== ownedDirectory.inode
  ) {
    throw new Error("L'identité du répertoire temporaire a changé; suppression automatique refusée.");
  }
  await fileOperations.removeDirectory(ownedDirectory.path);
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

async function resolveNewDestination(destinationPath: string): Promise<string> {
  const resolved = path.resolve(destinationPath);
  if (resolved === path.parse(resolved).root) {
    throw new Error("La destination de restauration ne peut pas être une racine de volume.");
  }
  const parent = path.dirname(resolved);
  const parentStats = await stat(parent).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      throw new Error("Le dossier parent de restauration doit déjà exister.");
    }
    throw error;
  });
  if (!parentStats.isDirectory()) {
    throw new Error("Le dossier parent de restauration doit être un répertoire.");
  }
  return path.join(await realpath(parent), path.basename(resolved));
}

async function ensureDoesNotExist(targetPath: string): Promise<void> {
  try {
    await lstat(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error("La destination existe déjà; aucune donnée n'a été remplacée.");
}

async function requireRegularFile(filePath: string): Promise<void> {
  const entry = await lstat(filePath);
  if (!entry.isFile() || entry.isSymbolicLink()) {
    throw new Error(`Entrée de sauvegarde non valide: ${path.basename(filePath)} doit être un fichier normal.`);
  }
}

async function requireSafeDirectoryTree(directoryPath: string): Promise<void> {
  const entry = await lstat(directoryPath);
  if (!entry.isDirectory() || entry.isSymbolicLink()) {
    throw new Error("L'entrée uploads de la sauvegarde doit être un répertoire réel.");
  }

  for (const child of await readdir(directoryPath, { withFileTypes: true })) {
    const childPath = path.join(directoryPath, child.name);
    const childStats = await lstat(childPath);
    if (childStats.isSymbolicLink() || (!childStats.isFile() && !childStats.isDirectory())) {
      throw new Error(`Entrée non prise en charge dans les uploads sauvegardés: ${child.name}`);
    }
    if (childStats.isDirectory()) await requireSafeDirectoryTree(childPath);
  }
}

async function validateManifest(manifestPath: string): Promise<void> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    throw new Error("Le manifeste de sauvegarde est illisible ou invalide.");
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Le manifeste de sauvegarde ne décrit pas une sauvegarde TERANGA valide.");
  }
  const fields = manifest as Partial<BackupManifest>;
  if (
    fields.database !== "teranga.sqlite" ||
    fields.uploads !== "uploads" ||
    typeof fields.createdAt !== "string" ||
    !Number.isFinite(Date.parse(fields.createdAt)) ||
    new Date(fields.createdAt).toISOString() !== fields.createdAt
  ) {
    throw new Error("Le manifeste de sauvegarde ne décrit pas une sauvegarde TERANGA valide.");
  }
}

async function copyDirectoryWithoutOverwrite(source: string, destination: string): Promise<void> {
  await mkdir(destination);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    const details = await lstat(sourcePath);
    if (details.isDirectory()) {
      await copyDirectoryWithoutOverwrite(sourcePath, destinationPath);
    } else if (details.isFile()) {
      await copyFile(sourcePath, destinationPath, fsConstants.COPYFILE_EXCL);
    } else {
      throw new Error(`Entrée non prise en charge dans les uploads sauvegardés: ${entry.name}`);
    }
  }
}

async function verifyDatabase(databasePath: string): Promise<void> {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const result = database.pragma("integrity_check", { simple: true });
    if (result !== "ok") {
      throw new Error(`La vérification SQLite a échoué: ${String(result)}`);
    }
  } finally {
    database.close();
  }
}

function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function pathsOverlap(first: string, second: string): boolean {
  return isWithin(first, second) || isWithin(second, first);
}
