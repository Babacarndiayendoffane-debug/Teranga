import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  QUESTIONS,
} from "../../backend/scripts/rag-benchmark/dataset.js";
import { runBenchmark } from "../../backend/scripts/rag-benchmark/harness.js";
import {
  applyReviewStore,
  buildReviewExport,
  createEmptyReviewStore,
  importReviewBundle,
  persistReviewStore,
  type ReviewExportBundle,
  type ReviewExportQuestion,
} from "../../backend/scripts/rag-benchmark/review.js";

function rowFor(bundle: ReviewExportBundle, id: string): ReviewExportQuestion {
  const row = bundle.questions.find((item) => item.id === id);
  if (!row) throw new Error(`Missing fixture question ${id}`);
  return structuredClone(row);
}

function markValidated(row: ReviewExportQuestion): void {
  row.validationStatus = "validated";
  row.reviewerId = "reviewer-fixture-01";
  row.reviewedAt = "2026-11-21T12:00:00.000Z";
  row.referenceTranslation = "TEST-REFERENCE-TRANSLATION";
  row.reviewerComments = "Reviewed against the synthetic source fixture.";
  row.checks = {
    grammarCorrectness: true,
    naturalness: true,
    meaningFidelity: true,
    sourceConsistency: true,
    expectedAnswerRelevance: true,
    synonymsActuallyUsed: row.questionType === "synonym" ? true : null,
    noUnintendedAmbiguity: true,
  };
}

function markRejected(row: ReviewExportQuestion): void {
  row.validationStatus = "rejected";
  row.reviewerId = "reviewer-fixture-02";
  row.reviewedAt = "2026-11-21T13:00:00.000Z";
  row.reviewerComments = "The fixture question needs revision.";
}

describe("RAG benchmark linguistic review workflow", () => {
  it("exports every question with source context and blank, unvalidated review fields", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const row = rowFor(bundle, "fr-exact-keyword");

    expect(bundle.questions).toHaveLength(QUESTIONS.length);
    expect(row.languages).toEqual(["fr"]);
    expect(row.question).toBe("ORION-47 pompe secours");
    expect(row.sourceDocuments).toEqual([
      { id: "doc-fr-exact", name: "fr-code-orion.txt" },
    ]);
    expect(row.expectedPassages[0]).toMatchObject({
      id: "p-fr-exact",
      documentId: "doc-fr-exact",
      text: "Le code ORION-47 identifie la pompe de secours du laboratoire.",
    });
    expect(row.expectedAnswerOrInformationSought).toContain("ORION-47");
    expect(row.referenceTranslation).toBeNull();
    expect(row.validationStatus).toBe("linguistic_review_required");
    expect(row.reviewerComments).toBe("");
    expect(row.checks.grammarCorrectness).toBeNull();
    expect(row.reviewHistory).toEqual([]);
    expect(row.validationStatus).not.toBe("validated");
    const noAnswerRow = rowFor(bundle, "fr-no-answer");
    expect(noAnswerRow.expectedPassages).toEqual([]);
    expect(noAnswerRow.expectedAnswerOrInformationSought).toContain("Aucune réponse attendue");
  });

  it("imports a complete human decision, preserves comments and is idempotent", () => {
    const row = rowFor(buildReviewExport(createEmptyReviewStore()), "fr-synonym-subscription");
    markValidated(row);
    const input: unknown = {
      schemaVersion: 1,
      datasetVersion: "2026-11-21.1",
      questions: [row],
    };

    const imported = importReviewBundle(input, createEmptyReviewStore());
    expect(imported.report.added).toEqual([{
      questionId: row.id,
      previousStatus: "linguistic_review_required",
      newStatus: "validated",
      previousReviewerId: null,
      reviewerId: "reviewer-fixture-01",
    }]);
    expect(imported.store.reviews[row.id].comments).toBe(row.reviewerComments);
    expect(imported.store.reviews[row.id].checks.synonymsActuallyUsed).toBe(true);
    expect(importReviewBundle(input, imported.store).report.unchanged).toEqual([row.id]);
  });

  it("rejects unknown IDs, duplicate IDs, invalid statuses and incomplete validations", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const validRow = rowFor(bundle, "fr-exact-keyword");
    markValidated(validRow);

    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [{ ...validRow, id: "unknown-question" }],
    }, createEmptyReviewStore())).toThrow(/Unknown question ID/);
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [validRow, validRow],
    }, createEmptyReviewStore())).toThrow(/Duplicate question ID/);
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [{
        ...validRow,
        validationStatus: "approved",
      }],
    }, createEmptyReviewStore())).toThrow(/invalid validation status/);
    const partialValidation = rowFor(bundle, "fr-exact-keyword");
    markValidated(partialValidation);
    partialValidation.checks.sourceConsistency = false;
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [partialValidation],
    }, createEmptyReviewStore())).toThrow(/validated status requires/);
    const rejectedWithoutComment = rowFor(bundle, "fr-exact-keyword");
    markRejected(rejectedWithoutComment);
    rejectedWithoutComment.reviewerComments = " ";
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [rejectedWithoutComment],
    }, createEmptyReviewStore())).toThrow(/rejected reviews require reviewer comments/);
  });

  it("does not overwrite an existing validation without explicit replacement", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const original = rowFor(bundle, "fr-exact-keyword");
    markValidated(original);
    const originalStore = importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [original],
    }, createEmptyReviewStore()).store;
    const changed = structuredClone(original);
    changed.reviewerComments = "Edited comment.";

    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [changed],
    }, originalStore)).toThrow(/--replace-existing/);
    expect(originalStore.reviews[original.id].comments).toBe(original.reviewerComments);

    const replacement = importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [changed],
    }, originalStore, QUESTIONS, true);
    expect(replacement.report.replaced).toHaveLength(1);
    expect(replacement.store.reviews[original.id].comments).toBe("Edited comment.");
    expect(replacement.store.history[original.id]).toHaveLength(1);
    expect(replacement.store.history[original.id][0].comments).toBe(original.reviewerComments);
  });

  it("persists imported review state without losing its replacement history", async () => {
    const directory = await mkdtemp(join(tmpdir(), "teranga-rag-review-"));
    const statePath = join(directory, "review-state.json");
    try {
      const bundle = buildReviewExport(createEmptyReviewStore());
      const original = rowFor(bundle, "fr-exact-keyword");
      markValidated(original);
      const imported = importReviewBundle({
        schemaVersion: 1,
        datasetVersion: bundle.datasetVersion,
        questions: [original],
      }, createEmptyReviewStore());
      await persistReviewStore(imported.store, statePath);

      const corrected = structuredClone(original);
      corrected.reviewerComments = "Corrected after a second review.";
      const replacement = importReviewBundle({
        schemaVersion: 1,
        datasetVersion: bundle.datasetVersion,
        questions: [corrected],
      }, imported.store, QUESTIONS, true);
      await persistReviewStore(replacement.store, statePath);

      const saved = JSON.parse(await readFile(statePath, "utf8")) as {
        reviews: Record<string, { comments: string }>;
        history: Record<string, Array<{ comments: string }>>;
      };
      expect(saved.reviews[original.id].comments).toBe(corrected.reviewerComments);
      expect(saved.history[original.id]).toHaveLength(1);
      expect(saved.history[original.id][0].comments).toBe(original.reviewerComments);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("skips untouched rows and rejects removal of an existing validation", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const untouched = rowFor(bundle, "fr-exact-keyword");
    const skipped = importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [untouched],
    }, createEmptyReviewStore());
    expect(skipped.report.skipped).toEqual([untouched.id]);

    const reviewed = structuredClone(untouched);
    markValidated(reviewed);
    const state = importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [reviewed],
    }, createEmptyReviewStore()).store;
    const blank = rowFor(bundle, "fr-exact-keyword");
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [blank],
    }, state)).toThrow(/cannot be removed/);
  });

  it("separates validated and exploratory metrics and flags small groups", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const validated = rowFor(bundle, "fr-exact-keyword");
    markValidated(validated);
    const rejected = rowFor(bundle, "en-exact-keyword");
    markRejected(rejected);
    const store = importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [validated, rejected],
    }, createEmptyReviewStore()).store;
    const report = runBenchmark(0, 1, store);

    expect(report.quality.allCases.queryCount).toBe(27);
    expect(report.quality.validatedOnly.queryCount).toBe(1);
    expect(report.quality.nonValidated.queryCount).toBe(26);
    expect(report.quality.nonValidated.validationStatusCounts.rejected).toBe(1);
    expect(report.quality.byValidationStatus.validated.queryCount).toBe(1);
    expect(report.quality.byValidationStatus.rejected.queryCount).toBe(1);
    expect(report.quality.byLanguageEvidence.fr.validatedCount).toBe(1);
    expect(report.quality.byLanguageEvidence.fr.nonValidatedCount).toBe(15);
    expect(report.quality.byLanguageEvidence.en.smallSample).toBe(true);
    expect(report.quality.byLanguageEvidence.en.validatedOnly.queryCount).toBe(0);
    expect(report.quality.byLanguageEvidence.en.warnings).toContain(
      "No linguistically validated questions; this group is not language-performance evidence.",
    );
    expect(report.quality.byDifficultyEvidence.easy.validatedCount).toBe(1);
    expect(report.quality.cases.find((item) => item.id === validated.id)?.validationReview?.comments)
      .toBe(validated.reviewerComments);
    const effectiveQuestions = applyReviewStore(QUESTIONS, store);
    expect(effectiveQuestions.find((item) => item.id === validated.id)?.validationStatus)
      .toBe("validated");
    expect(effectiveQuestions.find((item) => item.id === rejected.id)?.validationStatus)
      .toBe("rejected");
  });

  it("requires explicit reviewer metadata rather than auto-promoting questions", () => {
    const bundle = buildReviewExport(createEmptyReviewStore());
    const row = rowFor(bundle, "fr-exact-keyword");
    row.validationStatus = "validated";
    row.referenceTranslation = "A submitted review with no reviewer identity.";
    expect(row.reviewerId).toBe("");
    expect(() => importReviewBundle({
      schemaVersion: 1,
      datasetVersion: bundle.datasetVersion,
      questions: [row],
    }, createEmptyReviewStore())).toThrow(/reviewerId is required/);
  });
});
