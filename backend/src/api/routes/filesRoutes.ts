import { Router } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import path from "node:path";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { requireAuth, type AuthedRequest } from "../../middleware/requireAuth.js";
import { conversationRepo } from "../../db/repositories/conversationRepo.js";
import { db } from "../../db/client.js";
import { uploadsDirectory } from "../../paths.js";
import { provenanceRepo } from "../../db/repositories/provenanceRepo.js";

export const filesRoutes = Router();
filesRoutes.use(requireAuth);

const UPLOAD_DIR = uploadsDirectory;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_FILES = 5;
const MAX_EXTRACTED_CHARS = 120_000;
const CHUNK_SIZE = 4_000;

type SupportedKind = "pdf" | "docx" | "text" | "image";

const supportedTypes: Record<string, {
  mime: string;
  acceptedMimes: string[];
  kind: SupportedKind;
}> = {
  ".pdf": {
    mime: "application/pdf",
    acceptedMimes: ["application/pdf", "application/octet-stream"],
    kind: "pdf",
  },
  ".docx": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    acceptedMimes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/octet-stream",
    ],
    kind: "docx",
  },
  ".txt": {
    mime: "text/plain",
    acceptedMimes: ["text/plain", "application/octet-stream"],
    kind: "text",
  },
  ".md": {
    mime: "text/markdown",
    acceptedMimes: ["text/markdown", "text/plain", "application/octet-stream"],
    kind: "text",
  },
  ".csv": {
    mime: "text/csv",
    acceptedMimes: ["text/csv", "text/plain", "application/vnd.ms-excel", "application/octet-stream"],
    kind: "text",
  },
  ".png": {
    mime: "image/png",
    acceptedMimes: ["image/png", "application/octet-stream"],
    kind: "image",
  },
  ".jpg": {
    mime: "image/jpeg",
    acceptedMimes: ["image/jpeg", "application/octet-stream"],
    kind: "image",
  },
  ".jpeg": {
    mime: "image/jpeg",
    acceptedMimes: ["image/jpeg", "application/octet-stream"],
    kind: "image",
  },
  ".webp": {
    mime: "image/webp",
    acceptedMimes: ["image/webp", "application/octet-stream"],
    kind: "image",
  },
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    mkdir(UPLOAD_DIR, { recursive: true })
      .then(() => callback(null, UPLOAD_DIR))
      .catch((error) => callback(error as Error, UPLOAD_DIR));
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${nanoid(32)}${extension}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_FILES,
    fields: 3,
    parts: MAX_FILES + 3,
  },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const supported = supportedTypes[extension];

    if (!supported || !supported.acceptedMimes.includes(file.mimetype.toLowerCase())) {
      callback(new Error(
        "Format non accepté. Utilise PDF, DOCX, TXT, MD, CSV, PNG, JPG ou WEBP."
      ));
      return;
    }

    callback(null, true);
  },
});

const replaceUpload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
    fields: 1,
    parts: 2,
  },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const supported = supportedTypes[extension];
    if (!supported || !supported.acceptedMimes.includes(file.mimetype.toLowerCase())) {
      callback(new Error(
        "Format non accepté. Utilise PDF, DOCX, TXT, MD, CSV, JPG, JPEG, PNG ou WEBP."
      ));
      return;
    }
    callback(null, true);
  },
});

type ProcessedUpload = {
  file: Express.Multer.File;
  id: string;
  originalName: string;
  mimeType: string;
  extractedText: string;
  status: "uploaded" | "indexed";
};

async function removeDiskFiles(files: Express.Multer.File[]): Promise<void> {
  await Promise.all(files.map((file) => unlink(file.path).catch(() => undefined)));
}

function hasPngSignature(bytes: Buffer): boolean {
  return bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
}

function hasJpegSignature(bytes: Buffer): boolean {
  return bytes.length >= 3 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function hasWebpSignature(bytes: Buffer): boolean {
  return bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
}

async function extractAndValidate(file: Express.Multer.File): Promise<{
  mimeType: string;
  text: string;
}> {
  const extension = path.extname(file.originalname).toLowerCase();
  const type = supportedTypes[extension];

  if (!type) throw new Error("Format de fichier non pris en charge.");

  const bytes = await readFile(file.path);
  let text = "";

  if (type.kind === "image") {
    const valid =
      (type.mime === "image/png" && hasPngSignature(bytes)) ||
      (type.mime === "image/jpeg" && hasJpegSignature(bytes)) ||
      (type.mime === "image/webp" && hasWebpSignature(bytes));

    if (!valid) throw new Error(`Le fichier « ${file.originalname} » ne correspond pas à une image valide.`);
  } else if (type.kind === "pdf") {
    if (bytes.subarray(0, 1024).indexOf(Buffer.from("%PDF-")) < 0) {
      throw new Error(`Le fichier « ${file.originalname} » n'est pas un PDF valide.`);
    }

    const parser = new PDFParse({ data: bytes });
    try {
      const result = await parser.getText();
      text = result.text.slice(0, MAX_EXTRACTED_CHARS).trim();
    } finally {
      await parser.destroy();
    }
  } else if (type.kind === "docx") {
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error(`Le fichier « ${file.originalname} » n'est pas un document DOCX valide.`);
    }

    const result = await mammoth.extractRawText({ path: file.path });
    text = result.value.slice(0, MAX_EXTRACTED_CHARS).trim();
  } else {
    if (bytes.includes(0)) {
      throw new Error(`Le fichier « ${file.originalname} » contient des données binaires inattendues.`);
    }

    try {
      text = new TextDecoder("utf-8", { fatal: true })
        .decode(bytes)
        .slice(0, MAX_EXTRACTED_CHARS)
        .trim();
    } catch {
      throw new Error(`Le fichier « ${file.originalname} » doit être encodé en UTF-8.`);
    }
  }

  return { mimeType: type.mime, text };
}

function chunkText(text: string): string[] {
  const chunks: string[] = [];

  for (let offset = 0; offset < text.length; offset += CHUNK_SIZE) {
    const chunk = text.slice(offset, offset + CHUNK_SIZE).trim();
    if (chunk) chunks.push(chunk);
  }

  return chunks;
}

filesRoutes.get("/", (req: AuthedRequest, res) => {
  const conversationId = String(req.query.conversationId ?? "");
  if (!conversationId) {
    return res.status(400).json({ error: "conversationId est requis." });
  }

  const conversation = conversationRepo.getById(conversationId);
  if (!conversation || conversation.user_id !== req.userId) {
    return res.status(404).json({ error: "Conversation introuvable." });
  }

  const files = db.prepare(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.status,
            f.lifecycle_status, f.message_id, f.created_at,
            kd.id AS document_id,
            kd.current_version_id,
            kdv.version_number,
            kd.lifecycle_status AS document_lifecycle_status
     FROM files f
     LEFT JOIN knowledge_document_versions kdv ON kdv.file_id = f.id
     LEFT JOIN knowledge_documents kd ON kd.id = kdv.document_id
     WHERE f.user_id = ? AND f.conversation_id = ?
     ORDER BY f.created_at ASC`
  ).all(req.userId, conversationId);

  return res.json({ files });
});

filesRoutes.get("/documents", (req: AuthedRequest, res) => {
  const conversationId = String(req.query.conversationId ?? "");
  if (!conversationId) {
    return res.status(400).json({ error: "conversationId est requis." });
  }
  const conversation = conversationRepo.getById(conversationId);
  if (!conversation || conversation.user_id !== req.userId) {
    return res.status(404).json({ error: "Conversation introuvable." });
  }
  return res.json({
    documents: provenanceRepo.listDocuments(db, req.userId!, conversationId),
  });
});

filesRoutes.get("/:id/history", (req: AuthedRequest, res) => {
  const conversationId = String(req.query.conversationId ?? "");
  if (!conversationId) {
    return res.status(400).json({ error: "conversationId est requis." });
  }
  const conversation = conversationRepo.getById(conversationId);
  if (!conversation || conversation.user_id !== req.userId) {
    return res.status(404).json({ error: "Conversation introuvable." });
  }
  const history = provenanceRepo.getDocumentHistory(
    db,
    req.userId!,
    conversationId,
    req.params.id,
  );
  if (!history) return res.status(404).json({ error: "Document introuvable." });
  return res.json(history);
});

filesRoutes.post("/", (req: AuthedRequest, res) => {
  upload.array("files", MAX_FILES)(req, res, (uploadError: unknown) => {
    const receivedFiles = (req.files ?? []) as Express.Multer.File[];

    if (uploadError) {
      void removeDiskFiles(receivedFiles);

      const error = uploadError as Error & { code?: string };
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "Chaque fichier doit faire 10 Mo maximum." });
      }
      if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") {
        return res.status(400).json({ error: "Tu peux joindre au maximum 5 fichiers par envoi." });
      }
      return res.status(400).json({
        error: error.message || "Impossible de recevoir ces fichiers.",
      });
    }

    void (async () => {
      if (receivedFiles.length === 0) {
        return res.status(400).json({ error: "Sélectionne au moins un fichier." });
      }

      const conversationId = String(req.body?.conversationId ?? "");
      const conversation = conversationRepo.getById(conversationId);

      if (!conversation || conversation.user_id !== req.userId) {
        await removeDiskFiles(receivedFiles);
        return res.status(404).json({ error: "Conversation introuvable." });
      }

      try {
        const processed: ProcessedUpload[] = [];

        for (const file of receivedFiles) {
          const extracted = await extractAndValidate(file);
          processed.push({
            file,
            id: nanoid(),
            originalName: path.basename(file.originalname).slice(0, 255),
            mimeType: extracted.mimeType,
            extractedText: extracted.text,
            status: extracted.text ? "indexed" : "uploaded",
          });
        }

        const insertAll = db.transaction(() => {
          for (const item of processed) {
            db.prepare(
              `INSERT INTO files
               (id, user_id, conversation_id, original_name, stored_name, mime_type, size_bytes, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              item.id,
              req.userId,
              conversationId,
              item.originalName,
              path.basename(item.file.filename),
              item.mimeType,
              item.file.size,
              item.status
            );

            const chunks = chunkText(item.extractedText);
            const insertChunk = db.prepare(
              `INSERT INTO document_chunks (id, file_id, chunk_index, content)
               VALUES (?, ?, ?, ?)`
            );

            const provenanceChunks: Array<{ id: string; index: number; content: string }> = [];
            chunks.forEach((content, index) => {
              const chunkId = nanoid();
              insertChunk.run(chunkId, item.id, index, content);
              provenanceChunks.push({ id: chunkId, index, content });
            });

            provenanceRepo.registerImportedDocument(db, {
              fileId: item.id,
              ownerUserId: req.userId!,
              conversationId,
              extractedText: item.extractedText,
              mimeType: item.mimeType,
              sizeBytes: item.file.size,
              chunks: provenanceChunks,
            });
          }
        });

        insertAll();

        return res.status(201).json({
          files: processed.map((item) => ({
            id: item.id,
            original_name: item.originalName,
            mime_type: item.mimeType,
            size_bytes: item.file.size,
            status: item.status,
            note:
              item.mimeType === "application/pdf" && item.status === "uploaded"
                ? "Aucun texte extractible détecté. Les PDF scannés nécessitent une étape OCR."
                : undefined,
          })),
        });
      } catch (error) {
        console.error("[files/upload]", error);
        await removeDiskFiles(receivedFiles);
        return res.status(400).json({
          error: error instanceof Error
            ? error.message
            : "Un fichier n'a pas pu être validé ou lu.",
        });
      }
    })().catch((error) => {
      console.error("[files/unexpected]", error);
      void removeDiskFiles(receivedFiles);
      if (!res.headersSent) {
        res.status(500).json({ error: "Erreur interne lors du traitement des fichiers." });
      }
    });
  });
});

filesRoutes.post("/:id/replace", (req: AuthedRequest, res) => {
  replaceUpload.single("file")(req, res, (uploadError: unknown) => {
    const receivedFile = req.file as Express.Multer.File | undefined;
    if (uploadError) {
      if (receivedFile) void unlink(receivedFile.path).catch(() => undefined);
      const error = uploadError as Error & { code?: string };
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "Le fichier doit faire 10 Mo maximum." });
      }
      return res.status(400).json({
        error: error instanceof Error ? error.message : "Impossible de recevoir le remplacement.",
      });
    }
    if (!receivedFile) {
      return res.status(400).json({ error: "Sélectionne un fichier de remplacement." });
    }

    void (async () => {
      try {
        const oldFile = db.prepare(
          `SELECT id, conversation_id, stored_name
           FROM files
           WHERE id = ? AND user_id = ? AND lifecycle_status = 'active'`
        ).get(req.params.id, req.userId) as
          | { id: string; conversation_id: string; stored_name: string }
          | undefined;
        if (!oldFile) {
          await unlink(receivedFile.path).catch(() => undefined);
          return res.status(404).json({ error: "Document introuvable ou archivé." });
        }

        const conversation = conversationRepo.getById(oldFile.conversation_id);
        if (!conversation || conversation.user_id !== req.userId) {
          await unlink(receivedFile.path).catch(() => undefined);
          return res.status(404).json({ error: "Document introuvable." });
        }

        const extracted = await extractAndValidate(receivedFile);
        const newFileId = nanoid();
        const newStoredName = path.basename(receivedFile.filename);
        const chunks = chunkText(extracted.text);

        const replace = db.transaction(() => {
          db.prepare(
            `INSERT INTO files
             (id, user_id, conversation_id, original_name, stored_name, mime_type,
              size_bytes, status, lifecycle_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
          ).run(
            newFileId,
            req.userId,
            oldFile.conversation_id,
            path.basename(receivedFile.originalname).slice(0, 255),
            newStoredName,
            extracted.mimeType,
            receivedFile.size,
            extracted.text ? "indexed" : "uploaded",
          );

          const insertChunk = db.prepare(
            `INSERT INTO document_chunks (id, file_id, chunk_index, content)
             VALUES (?, ?, ?, ?)`
          );
          const provenanceChunks: Array<{ id: string; index: number; content: string }> = [];
          chunks.forEach((content, index) => {
            const chunkId = nanoid();
            insertChunk.run(chunkId, newFileId, index, content);
            provenanceChunks.push({ id: chunkId, index, content });
          });

          return provenanceRepo.replaceDocument(db, {
            oldFileId: oldFile.id,
            newFileId,
            ownerUserId: req.userId!,
            conversationId: oldFile.conversation_id,
            extractedText: extracted.text,
            mimeType: extracted.mimeType,
            sizeBytes: receivedFile.size,
            chunks: provenanceChunks,
          });
        });
        const result = replace();
        return res.status(201).json({
          documentId: result.documentId,
          fileId: newFileId,
          version: result.versionId,
          lifecycleStatus: "active",
        });
      } catch (error) {
        await unlink(receivedFile.path).catch(() => undefined);
        console.error("[files/replace]", error);
        return res.status(400).json({
          error: error instanceof Error ? error.message : "Impossible de remplacer le document.",
        });
      }
    })();
  });
});

filesRoutes.patch("/:id/archive", (req: AuthedRequest, res) => {
  const archived = provenanceRepo.archiveDocument(db, req.params.id, req.userId!);
  if (!archived) return res.status(404).json({ error: "Document introuvable." });
  return res.json({ lifecycleStatus: "archived" });
});

filesRoutes.patch("/:id/restore", (req: AuthedRequest, res) => {
  const restored = provenanceRepo.restoreDocument(db, req.params.id, req.userId!);
  if (!restored) return res.status(404).json({ error: "Document introuvable ou non archivé." });
  return res.json({ lifecycleStatus: "active" });
});

filesRoutes.get("/:id/content", async (req: AuthedRequest, res) => {
  try {
    const file = db.prepare(
      `SELECT * FROM files WHERE id = ? AND user_id = ?`
    ).get(req.params.id, req.userId) as {
      id: string;
      original_name: string;
      stored_name: string;
      mime_type: string;
    } | undefined;

    if (!file || path.basename(file.stored_name) !== file.stored_name) {
      return res.status(404).json({ error: "Fichier introuvable." });
    }

    const diskPath = path.join(UPLOAD_DIR, file.stored_name);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");

    if (file.mime_type.startsWith("image/")) {
      res.setHeader("Content-Type", file.mime_type);
      return res.sendFile(diskPath, (error) => {
        if (error && !res.headersSent) {
          res.status(404).json({ error: "Fichier introuvable sur le disque." });
        }
      });
    }

    return res.download(diskPath, file.original_name, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ error: "Fichier introuvable sur le disque." });
      }
    });
  } catch (error) {
    console.error("[files/content]", error);
    if (!res.headersSent) {
      return res.status(500).json({ error: "Impossible de récupérer ce fichier." });
    }
  }
});

filesRoutes.delete("/:id", async (req: AuthedRequest, res) => {
  try {
    const file = db.prepare(
      `SELECT id, stored_name FROM files WHERE id = ? AND user_id = ?`
    ).get(req.params.id, req.userId) as { id: string; stored_name: string } | undefined;

    if (!file || path.basename(file.stored_name) !== file.stored_name) {
      return res.status(404).json({ error: "Fichier introuvable." });
    }

    db.transaction(() => {
      provenanceRepo.retireDocument(db, file.id);
      db.prepare(`DELETE FROM files WHERE id = ? AND user_id = ?`).run(file.id, req.userId);
    })();
    await unlink(path.join(UPLOAD_DIR, file.stored_name)).catch(() => undefined);

    return res.status(204).end();
  } catch (error) {
    console.error("[files/delete]", error);
    return res.status(500).json({ error: "Impossible de supprimer ce fichier." });
  }
});
