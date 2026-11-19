import Database from "better-sqlite3";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup } from "../../backend/src/ops/backup.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })
  ));
});

describe("createBackup", () => {
  it("creates an integrity-checked database snapshot with uploaded files and a manifest", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "teranga-backup-test-"));
    temporaryDirectories.push(root);
    const databaseFile = path.join(root, "data", "teranga.sqlite");
    const uploadDirectory = path.join(root, "uploads");
    const backupRoot = path.join(root, "backups");
    await mkdir(path.dirname(databaseFile), { recursive: true });
    await mkdir(uploadDirectory);
    const db = new Database(databaseFile);
    db.exec("CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES ('preserved');");
    db.close();
    await writeFile(path.join(uploadDirectory, "document.txt"), "file content");

    const backupDirectory = await createBackup({
      databaseFile,
      uploadDirectory,
      backupRoot,
      now: new Date("2026-01-02T03:04:05.000Z"),
    });

    const backupDb = new Database(path.join(backupDirectory, "teranga.sqlite"), { readonly: true });
    expect(backupDb.prepare("SELECT value FROM sample").get()).toEqual({ value: "preserved" });
    expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
    backupDb.close();
    expect(await readFile(path.join(backupDirectory, "uploads", "document.txt"), "utf8"))
      .toBe("file content");
    expect(JSON.parse(await readFile(path.join(backupDirectory, "manifest.json"), "utf8")))
      .toMatchObject({ database: "teranga.sqlite", uploads: "uploads" });
  });

  it("rejects a backup destination overlapping live uploads", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "teranga-backup-test-"));
    temporaryDirectories.push(root);
    const databaseFile = path.join(root, "teranga.sqlite");
    const uploadDirectory = path.join(root, "uploads");
    await mkdir(uploadDirectory);
    const db = new Database(databaseFile);
    db.close();

    await expect(createBackup({
      databaseFile,
      uploadDirectory,
      backupRoot: path.join(uploadDirectory, "backups"),
    })).rejects.toThrow("chevaucher les données TERANGA");
  });
});
