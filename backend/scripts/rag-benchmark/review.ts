import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DATASET_VERSION,
  DOCUMENTS,
  QUESTIONS,
  type BenchmarkQuestion,
  type BenchmarkValidationChecks,
  type BenchmarkValidationReview,
  type BenchmarkValidationStatus,
} from "./dataset.js";

const SCHEMA_VERSION = 1;
const CHECK_KEYS: Array<keyof BenchmarkValidationChecks> = [
  "grammarCorrectness",
  "naturalness",
  "meaningFidelity",
  "sourceConsistency",
  "expectedAnswerRelevance",
  "synonymsActuallyUsed",
  "noUnintendedAmbiguity",
];
const STATUSES: BenchmarkValidationStatus[] = [
  "draft",
  "linguistic_review_required",
  "validated",
  "rejected",
];
const REVIEW_STATE_PATH = fileURLToPath(new URL("./review-state.json", import.meta.url));

export async function persistReviewStore(
  store: ReviewStore,
  statePath = REVIEW_STATE_PATH,
): Promise<void> {
  const temporaryPath = `${statePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, { flag: "wx" });
  await rename(temporaryPath, statePath);
}

function resolveReviewFilePath(path: string): string {
  const resolved = resolve(path);
  if (/^\.env(?:\.|$)/i.test(basename(resolved))) {
    throw new Error("Environment files cannot be used for review export or import.");
  }
  return resolved;
}

export interface ReviewStore {
  schemaVersion: 1;
  datasetVersion: string;
  reviews: Record<string, BenchmarkValidationReview>;
  history: Record<string, BenchmarkValidationReview[]>;
}

export interface ReviewExportQuestion {
  id: string;
  languages: BenchmarkQuestion["languages"];
  question: string;
  sourceDocuments: Array<{ id: string; name: string }>;
  expectedPassages: Array<{ id: string; documentId: string; documentName: string; text: string }>;
  expectedAnswerOrInformationSought: string;
  difficulty: BenchmarkQuestion["difficulty"];
  questionType: BenchmarkQuestion["questionType"];
  referenceTranslation: string | null;
  validationStatus: BenchmarkValidationStatus;
  reviewerId: string;
  reviewedAt: string;
  reviewerComments: string;
  checks: BenchmarkValidationChecks;
  reviewHistory: BenchmarkValidationReview[];
}

export interface ReviewExportBundle {
  schemaVersion: 1;
  datasetVersion: string;
  reviewChecklist: string[];
  questions: ReviewExportQuestion[];
}

export interface ReviewChange {
  questionId: string;
  previousStatus: BenchmarkValidationStatus;
  newStatus: BenchmarkValidationStatus;
  previousReviewerId: string | null;
  reviewerId: string;
}

export interface ReviewImportReport {
  datasetVersion: string;
  added: ReviewChange[];
  replaced: ReviewChange[];
  unchanged: string[];
  skipped: string[];
}

export function createEmptyReviewStore(): ReviewStore {
  return {
    schemaVersion: SCHEMA_VERSION,
    datasetVersion: DATASET_VERSION,
    reviews: {},
    history: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptyChecks(): BenchmarkValidationChecks {
  return {
    grammarCorrectness: null,
    naturalness: null,
    meaningFidelity: null,
    sourceConsistency: null,
    expectedAnswerRelevance: null,
    synonymsActuallyUsed: null,
    noUnintendedAmbiguity: null,
  };
}

function emptyReview(status: BenchmarkValidationStatus): BenchmarkValidationReview {
  return {
    status,
    reviewerId: "",
    reviewedAt: "",
    referenceTranslation: null,
    comments: "",
    checks: emptyChecks(),
  };
}

function isValidTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function parseReview(value: unknown, questionId: string): BenchmarkValidationReview {
  if (!isRecord(value)) throw new Error(`${questionId}: review must be an object.`);
  const { status, reviewerId, reviewedAt, referenceTranslation, comments, checks } = value;
  if (typeof status !== "string" || !STATUSES.includes(status as BenchmarkValidationStatus)) {
    throw new Error(`${questionId}: invalid validation status.`);
  }
  if (typeof reviewerId !== "string" || typeof reviewedAt !== "string") {
    throw new Error(`${questionId}: reviewerId and reviewedAt must be strings.`);
  }
  if (referenceTranslation !== null && typeof referenceTranslation !== "string") {
    throw new Error(`${questionId}: referenceTranslation must be a string or null.`);
  }
  if (typeof comments !== "string") throw new Error(`${questionId}: comments must be a string.`);
  if (!isRecord(checks)) throw new Error(`${questionId}: checks must be an object.`);

  const parsedChecks = {} as BenchmarkValidationChecks;
  for (const key of CHECK_KEYS) {
    const check = checks[key];
    if (check !== null && typeof check !== "boolean") {
      throw new Error(`${questionId}: check "${key}" must be true, false, or null.`);
    }
    parsedChecks[key] = check;
  }

  return {
    status: status as BenchmarkValidationStatus,
    reviewerId,
    reviewedAt,
    referenceTranslation: referenceTranslation as string | null,
    comments,
    checks: parsedChecks,
  };
}

function validateCompletedReview(
  question: BenchmarkQuestion,
  review: BenchmarkValidationReview,
): void {
  if (!review.reviewerId.trim()) throw new Error(`${question.id}: reviewerId is required.`);
  if (!isValidTimestamp(review.reviewedAt)) {
    throw new Error(`${question.id}: reviewedAt must be an ISO 8601 timestamp with timezone.`);
  }
  if (review.status === "validated") {
    const requiredChecks: Array<keyof BenchmarkValidationChecks> = [
      "grammarCorrectness",
      "naturalness",
      "meaningFidelity",
      "sourceConsistency",
      "expectedAnswerRelevance",
      "noUnintendedAmbiguity",
    ];
    const failed = requiredChecks.filter((key) => review.checks[key] !== true);
    if (question.questionType === "synonym" && review.checks.synonymsActuallyUsed !== true) {
      failed.push("synonymsActuallyUsed");
    }
    if (question.questionType !== "synonym" && review.checks.synonymsActuallyUsed !== null) {
      failed.push("synonymsActuallyUsed");
    }
    if (failed.length > 0) {
      throw new Error(`${question.id}: validated status requires positive applicable checks: ${failed.join(", ")}.`);
    }
  }
  if (review.status === "rejected" && !review.comments.trim()) {
    throw new Error(`${question.id}: rejected reviews require reviewer comments.`);
  }
}

function reviewsEqual(left: BenchmarkValidationReview, right: BenchmarkValidationReview): boolean {
  return left.status === right.status &&
    left.reviewerId === right.reviewerId &&
    left.reviewedAt === right.reviewedAt &&
    left.referenceTranslation === right.referenceTranslation &&
    left.comments === right.comments &&
    CHECK_KEYS.every((key) => left.checks[key] === right.checks[key]);
}

function validateStore(value: unknown, questions: BenchmarkQuestion[]): ReviewStore {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION ||
      value.datasetVersion !== DATASET_VERSION || !isRecord(value.reviews) ||
      (value.history !== undefined && !isRecord(value.history))) {
    throw new Error("Review state has an unsupported schema or dataset version.");
  }
  const knownQuestions = new Map(questions.map((question) => [question.id, question]));
  const reviews: Record<string, BenchmarkValidationReview> = {};
  for (const [questionId, rawReview] of Object.entries(value.reviews)) {
    const question = knownQuestions.get(questionId);
    if (!question) throw new Error(`Review state contains unknown question ID "${questionId}".`);
    const review = parseReview(rawReview, questionId);
    validateCompletedReview(question, review);
    reviews[questionId] = review;
  }
  const history: Record<string, BenchmarkValidationReview[]> = {};
  const rawHistory = value.history ?? {};
  for (const [questionId, rawEntries] of Object.entries(rawHistory)) {
    const question = knownQuestions.get(questionId);
    if (!question) throw new Error(`Review history contains unknown question ID "${questionId}".`);
    if (!Array.isArray(rawEntries)) throw new Error(`${questionId}: review history must be an array.`);
    history[questionId] = rawEntries.map((entry) => {
      const review = parseReview(entry, questionId);
      validateCompletedReview(question, review);
      return review;
    });
  }
  return { schemaVersion: SCHEMA_VERSION, datasetVersion: DATASET_VERSION, reviews, history };
}

export function loadReviewStore(path = REVIEW_STATE_PATH): ReviewStore {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return validateStore(parsed, QUESTIONS);
}

export function applyReviewStore(
  questions: BenchmarkQuestion[],
  store: ReviewStore,
): BenchmarkQuestion[] {
  return questions.map((question) => {
    const review = store.reviews[question.id];
    return review
      ? { ...question, validationStatus: review.status, validationReview: review }
      : question;
  });
}

export function buildReviewExport(
  store: ReviewStore = loadReviewStore(),
  questions: BenchmarkQuestion[] = QUESTIONS,
): ReviewExportBundle {
  const documentById = new Map(DOCUMENTS.map((document) => [document.id, document]));
  const passageOwners = new Map(
    DOCUMENTS.flatMap((document) =>
      document.chunks.map((chunk) => [chunk.id, { documentId: document.id, documentName: document.name, text: chunk.content }] as const)
    ),
  );
  const rows = questions.map((question) => {
    const currentReview = store.reviews[question.id];
    const status = currentReview?.status ?? question.validationStatus;
    const review = currentReview ?? emptyReview(status);
    const sourceDocuments = question.expectedDocumentIds.map((id) => {
      const document = documentById.get(id);
      if (!document) throw new Error(`${question.id}: unknown source document "${id}".`);
      return { id: document.id, name: document.name };
    });
    const expectedPassages = question.expectedPassageIds.map((id) => {
      const passage = passageOwners.get(id);
      if (!passage) throw new Error(`${question.id}: unknown expected passage "${id}".`);
      return { id, ...passage };
    });
    return {
      id: question.id,
      languages: question.languages,
      question: question.question,
      sourceDocuments,
      expectedPassages,
      expectedAnswerOrInformationSought: expectedPassages.length > 0
        ? expectedPassages.map((passage) => passage.text).join("\n\n")
        : "Aucune réponse attendue dans le corpus ; vérifier qu’aucun passage ne répond à cette question.",
      difficulty: question.difficulty,
      questionType: question.questionType,
      referenceTranslation: review.referenceTranslation,
      validationStatus: status,
      reviewerId: review.reviewerId,
      reviewedAt: review.reviewedAt,
      reviewerComments: review.comments,
      checks: review.checks,
      reviewHistory: store.history[question.id] ?? [],
    };
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    datasetVersion: DATASET_VERSION,
    reviewChecklist: [
      "Check grammar correctness and natural phrasing with a competent speaker.",
      "Check fidelity of meaning against the source passage; do not infer missing facts.",
      "Check that the expected answer matches the source passage(s).",
      "For synonym questions, confirm that the proposed synonym is actually used in this language.",
      "Check for unintended ambiguity. Leave synonymsActuallyUsed null for non-synonym questions.",
      "Set status to validated only after human review; rejected status requires a comment.",
      "Enter reviewerId and an ISO 8601 reviewedAt timestamp for every submitted review.",
    ],
    questions: rows,
  };
}

function isBlankReview(review: BenchmarkValidationReview): boolean {
  return review.reviewerId === "" &&
    review.reviewedAt === "" &&
    review.referenceTranslation === null &&
    review.comments === "" &&
    CHECK_KEYS.every((key) => review.checks[key] === null);
}

export function importReviewBundle(
  value: unknown,
  existingStore: ReviewStore,
  questions: BenchmarkQuestion[] = QUESTIONS,
  replaceExisting = false,
): { store: ReviewStore; report: ReviewImportReport } {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION ||
      value.datasetVersion !== DATASET_VERSION || !Array.isArray(value.questions)) {
    throw new Error("Review import has an unsupported schema or dataset version.");
  }

  const knownQuestions = new Map(questions.map((question) => [question.id, question]));
  const seenIds = new Set<string>();
  const nextReviews = { ...existingStore.reviews };
  const nextHistory = Object.fromEntries(
    Object.entries(existingStore.history).map(([id, entries]) => [id, [...entries]]),
  );
  const report: ReviewImportReport = {
    datasetVersion: DATASET_VERSION,
    added: [],
    replaced: [],
    unchanged: [],
    skipped: [],
  };

  for (const row of value.questions) {
    if (!isRecord(row) || typeof row.id !== "string") {
      throw new Error("Each imported question must contain a string ID.");
    }
    const questionId = row.id;
    if (seenIds.has(questionId)) throw new Error(`Duplicate question ID "${questionId}" in review import.`);
    seenIds.add(questionId);

    const question = knownQuestions.get(questionId);
    if (!question) throw new Error(`Unknown question ID "${questionId}" in review import.`);
    const review = parseReview({
      status: row.validationStatus,
      reviewerId: row.reviewerId,
      reviewedAt: row.reviewedAt,
      referenceTranslation: row.referenceTranslation,
      comments: row.reviewerComments,
      checks: row.checks,
    }, questionId);
    const previous = existingStore.reviews[questionId];
    const previousStatus = previous?.status ?? question.validationStatus;

    if (isBlankReview(review)) {
      if (previous || previousStatus === "validated" || previousStatus === "rejected") {
        throw new Error(`${questionId}: an existing validation cannot be removed by import.`);
      }
      if (review.status !== previousStatus) {
        throw new Error(`${questionId}: status changed without reviewer data.`);
      }
      report.skipped.push(questionId);
      continue;
    }

    validateCompletedReview(question, review);
    if (previous && reviewsEqual(previous, review)) {
      report.unchanged.push(questionId);
      continue;
    }
    if ((previous || previousStatus === "validated" || previousStatus === "rejected") && !replaceExisting) {
      throw new Error(`${questionId}: an existing validation would be overwritten; use --replace-existing explicitly.`);
    }

    nextReviews[questionId] = review;
    const change = {
      questionId,
      previousStatus,
      newStatus: review.status,
      previousReviewerId: previous?.reviewerId ?? null,
      reviewerId: review.reviewerId,
    };
    if (previous || previousStatus === "validated" || previousStatus === "rejected") {
      if (previous) (nextHistory[questionId] ??= []).push(previous);
      report.replaced.push(change);
    } else {
      report.added.push(change);
    }
  }

  return {
    store: {
      schemaVersion: SCHEMA_VERSION,
      datasetVersion: DATASET_VERSION,
      reviews: nextReviews,
      history: nextHistory,
    },
    report,
  };
}

async function main(args: string[]): Promise<void> {
  const [command, filePath, ...options] = args;
  if (!filePath || (command !== "export" && command !== "import")) {
    throw new Error(
      "Usage: review.ts export <new-file.json> | review.ts import <review-file.json> [--replace-existing]",
    );
  }

  if (command === "export") {
    if (options.length > 0) throw new Error("The export command accepts no options.");
    const outputPath = resolveReviewFilePath(filePath);
    const bundle = buildReviewExport();
    await writeFile(outputPath, `${JSON.stringify(bundle, null, 2)}\n`, { flag: "wx" });
    console.log(JSON.stringify({ outputPath, questionCount: bundle.questions.length }, null, 2));
    return;
  }

  const replaceExisting = options.length === 1 && options[0] === "--replace-existing";
  if (options.length > 0 && !replaceExisting) throw new Error(`Unknown import option: ${options.join(" ")}`);
  const inputPath = resolveReviewFilePath(filePath);
  const input: unknown = JSON.parse(await readFile(inputPath, "utf8"));
  const existingStore = loadReviewStore();
  const result = importReviewBundle(input, existingStore, QUESTIONS, replaceExisting);
  const changes = result.report.added.length + result.report.replaced.length;
  if (changes > 0) {
    await persistReviewStore(result.store);
  }
  console.log(JSON.stringify(result.report, null, 2));
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
