import { Router } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { requireAuth, type AuthedRequest } from "../../middleware/requireAuth.js";
import { conversationRepo } from "../../db/repositories/conversationRepo.js";
import { db } from "../../db/client.js";

export const filesRoutes = Router();
filesRoutes.use(requireAuth);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, "../../../uploads");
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
    `SELECT id, original_name, mime_type, size_bytes, status, message_id, created_at
     FROM files
     WHERE user_id = ? AND conversation_id = ?
     ORDER BY created_at ASC`
  ).all(req.userId, conversationId);

  return res.json({ files });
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

            chunks.forEach((content, index) => {
              insertChunk.run(nanoid(), item.id, index, content);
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

    db.prepare(`DELETE FROM files WHERE id = ? AND user_id = ?`).run(file.id, req.userId);
    await unlink(path.join(UPLOAD_DIR, file.stored_name)).catch(() => undefined);

    return res.status(204).end();
  } catch (error) {
    console.error("[files/delete]", error);
    return res.status(500).json({ error: "Impossible de supprimer ce fichier." });
  }
});
