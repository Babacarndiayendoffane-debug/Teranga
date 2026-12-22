import Database from "better-sqlite3";
import {
  constants as fsConstants,
  copyFile,
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup } from "../../backend/src/ops/backup.js";
import {
  restoreBackup,
  type RestoreFileOperations,
} from "../../backend/src/ops/restore.js";

const temporaryDirectories: string[] = [];

async function createFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "teranga-restore-test-"));
  temporaryDirectories.push(root);
  const databaseFile = path.join(root, "live", "teranga.sqlite");
  const uploadDirectory = path.join(root, "live", "uploads");
  const backupRoot = path.join(root, "backups");
  await mkdir(uploadDirectory, { recursive: true });

  const database = new Database(databaseFile);
  database.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, content TEXT NOT NULL);
    INSERT INTO notes (content) VALUES ('restore fixture');
  `);
  database.close();
  await mkdir(path.join(uploadDirectory, "nested"));
  await writeFile(path.join(uploadDirectory, "document.txt"), "uploaded fixture");
  await writeFile(path.join(uploadDirectory, "nested", "image.bin"), Buffer.from([0, 1, 2, 255]));

  const backupDirectory = await createBackup({
    databaseFile,
    uploadDirectory,
    backupRoot,
    now: new Date("2026-03-04T05:06:07.000Z"),
  });
  return { root, backupDirectory };
}

function restoreFileOperations(
  overrides: Partial<RestoreFileOperations> = {},
): RestoreFileOperations {
  return {
    copyFile: async (source, destination) => {
      await copyFile(source, destination, fsConstants.COPYFILE_EXCL);
    },
    copyDirectory: async (source, destination) => {
      await cp(source, destination, { recursive: true, errorOnExist: true, force: false });
    },
    writeFile: async (destination, contents) => {
      await writeFile(destination, contents, { flag: "wx" });
    },
    unlink,
    removeDirectory: async (directoryPath) => {
      await rm(directoryPath, { recursive: true, force: false });
    },
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })
  ));
});

describe("restoreBackup", () => {
  it("restores SQLite data, uploaded files, and the manifest into a new directory", async () => {
    const { root, backupDirectory } = await createFixture();
    const restoreDirectory = path.join(root, "restored", "instance");
    await mkdir(path.dirname(restoreDirectory));

    const restored = await restoreBackup({ backupDirectory, restoreDirectory });

    expect(restored).toBe(await realpath(restoreDirectory));
    const database = new Database(path.join(restored, "teranga.sqlite"), { readonly: true });
    expect(database.prepare("SELECT content FROM notes").get()).toEqual({ content: "restore fixture" });
    expect(database.pragma("integrity_check", { simple: true })).toBe("ok");
    database.close();
    expect(await readFile(path.join(restored, "uploads", "document.txt"), "utf8"))
      .toBe("uploaded fixture");
    expect(await readFile(path.join(restored, "uploads", "nested", "image.bin")))
      .toEqual(Buffer.from([0, 1, 2, 255]));
    expect(JSON.parse(await readFile(path.join(restored, "manifest.json"), "utf8")))
      .toMatchObject({
        createdAt: "2026-03-04T05:06:07.000Z",
        database: "teranga.sqlite",
        uploads: "uploads",
      });
    expect(await readdir(path.dirname(restoreDirectory))).toEqual(["instance"]);
    expect(await readdir(restoreDirectory)).toEqual(["manifest.json", "teranga.sqlite", "uploads"]);
  });

  it("refuses an existing destination without modifying its contents", async () => {
    const { root, backupDirectory } = await createFixture();
    const restoreDirectory = path.join(root, "existing");
    await mkdir(restoreDirectory);
    await writeFile(path.join(restoreDirectory, "keep.txt"), "do not replace");

    await expect(restoreBackup({ backupDirectory, restoreDirectory }))
      .rejects.toThrow("existe déjà");
    expect(await readFile(path.join(restoreDirectory, "keep.txt"), "utf8")).toBe("do not replace");
    expect(await readdir(restoreDirectory)).toEqual(["keep.txt"]);
  });

  it("rejects a destination nested inside the backup source", async () => {
    const { backupDirectory } = await createFixture();
    const restoreDirectory = path.join(backupDirectory, "restored");

    await expect(restoreBackup({ backupDirectory, restoreDirectory }))
      .rejects.toThrow("chevaucher la sauvegarde source");
    expect(await readdir(backupDirectory)).toEqual(["manifest.json", "teranga.sqlite", "uploads"]);
  });

  it("rejects a volume root as a restore destination", async () => {
    const { backupDirectory } = await createFixture();

    await expect(restoreBackup({
      backupDirectory,
      restoreDirectory: path.parse(process.cwd()).root,
    })).rejects.toThrow("racine de volume");
  });

  it("rejects a manifest that names paths outside the fixed TERANGA layout", async () => {
    const { root, backupDirectory } = await createFixture();
    await writeFile(
      path.join(backupDirectory, "manifest.json"),
      JSON.stringify({
        createdAt: "2026-03-04T05:06:07.000Z",
        database: "..\\production.sqlite",
        uploads: "uploads",
      }),
    );
    const restoreDirectory = path.join(root, "must-not-exist");

    await expect(restoreBackup({ backupDirectory, restoreDirectory }))
      .rejects.toThrow("manifeste de sauvegarde");
    await expect(readdir(restoreDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a corrupt SQLite backup before creating the destination", async () => {
    const { root, backupDirectory } = await createFixture();
    await writeFile(path.join(backupDirectory, "teranga.sqlite"), "not a SQLite database");
    const restoreDirectory = path.join(root, "must-not-exist");

    await expect(restoreBackup({ backupDirectory, restoreDirectory })).rejects.toThrow();
    await expect(readdir(restoreDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("cleans up only its newly created destination after a simulated file write error", async () => {
    const { root, backupDirectory } = await createFixture();
    const restoreDirectory = path.join(root, "write-error");
    const protectedSibling = path.join(root, "keep-existing");
    await mkdir(protectedSibling);
    await writeFile(path.join(protectedSibling, "keep.txt"), "preserve");
    const operations = restoreFileOperations({
      copyFile: async () => {
        throw new Error("simulated file write failure");
      },
    });

    await expect(restoreBackup({ backupDirectory, restoreDirectory }, operations))
      .rejects.toThrow("simulated file write failure");

    await expect(readdir(restoreDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(protectedSibling, "keep.txt"), "utf8")).toBe("preserve");
    expect((await readdir(root)).filter((entry) => entry.startsWith(".teranga-restore-")))
      .toEqual([]);
  });

  it("leaves an explicit incomplete marker if interruption cleanup cannot remove its owned directory", async () => {
    const { root, backupDirectory } = await createFixture();
    const restoreDirectory = path.join(root, "interrupted");
    const canonicalRestoreDirectory = path.join(await realpath(root), "interrupted");
    const operations = restoreFileOperations({
      copyDirectory: async (_source, destination) => {
        await mkdir(destination);
        await writeFile(path.join(destination, "partial.txt"), "partial upload");
        throw new Error("simulated interruption during uploads write");
      },
      removeDirectory: async (directoryPath) => {
        if (directoryPath === canonicalRestoreDirectory) {
          throw new Error("simulated cleanup failure");
        }
        await rm(directoryPath, { recursive: true, force: false });
      },
    });

    await expect(restoreBackup({ backupDirectory, restoreDirectory }, operations))
      .rejects.toThrow("marqueur d'incomplétude");

    expect(await readFile(path.join(restoreDirectory, ".teranga-restore-incomplete"), "utf8"))
      .toBe("Restoration incomplete\n");
    expect(await readFile(path.join(restoreDirectory, "uploads", "partial.txt"), "utf8"))
      .toBe("partial upload");
    await expect(readFile(path.join(restoreDirectory, "manifest.json"), "utf8"))
      .rejects.toMatchObject({ code: "ENOENT" });
    expect((await readdir(root)).filter((entry) => entry.startsWith(".teranga-restore-")))
      .toEqual([]);
  });

  it("refuses to delete a destination whose filesystem identity changed", async () => {
    const { root, backupDirectory } = await createFixture();
    const restoreDirectory = path.join(root, "replaced");
    const canonicalRestoreDirectory = path.join(await realpath(root), "replaced");
    const displacedDirectory = path.join(root, "displaced-owned-restore");
    const operations = restoreFileOperations({
      copyFile: async () => {
        await rename(canonicalRestoreDirectory, displacedDirectory);
        await mkdir(canonicalRestoreDirectory);
        await writeFile(path.join(canonicalRestoreDirectory, "preexisting.txt"), "preserve");
        throw new Error("simulated interruption after destination substitution");
      },
    });

    const failure = await restoreBackup({ backupDirectory, restoreDirectory }, operations)
      .then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    if (!(failure instanceof AggregateError)) throw failure;
    expect(failure.errors.some((error) =>
      String(error).includes("identité du répertoire temporaire a changé")
    )).toBe(true);

    expect(await readFile(path.join(canonicalRestoreDirectory, "preexisting.txt"), "utf8"))
      .toBe("preserve");
    expect(await readFile(path.join(displacedDirectory, ".teranga-restore-incomplete"), "utf8"))
      .toBe("Restoration incomplete\n");
  });
});
