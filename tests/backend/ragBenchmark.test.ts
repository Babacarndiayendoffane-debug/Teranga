import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  DOCUMENTS,
  QUESTIONS,
  type BenchmarkQuestion,
} from "../../backend/scripts/rag-benchmark/dataset.js";
import {
  createBenchmarkDatabase,
  findMissingExpectedIds,
  runBenchmark,
  runSecurityChecks,
  seedBenchmarkDataset,
} from "../../backend/scripts/rag-benchmark/harness.js";
import {
  evaluateCase,
  summarizeMetrics,
  type BenchmarkResult,
} from "../../backend/scripts/rag-benchmark/metrics.js";

describe("RAG benchmark metrics", () => {
  it("calculates recall, precision, reciprocal rank, NDCG and document recall at K", () => {
    const question: BenchmarkQuestion = {
      id: "metric-example",
      question: "fixture query",
      expectedPassageIds: ["p-a", "p-b"],
      expectedDocumentIds: ["doc-a", "doc-b"],
      difficulty: "medium",
      languages: ["en"],
      questionType: "exact_keyword",
      queryForm: "medium",
      validationStatus: "validated",
    };
    const results: BenchmarkResult[] = [
      { id: "p-x", fileId: "doc-x" },
      { id: "p-b", fileId: "doc-b" },
      { id: "p-a", fileId: "doc-a" },
    ];

    const metrics = evaluateCase(question, results, 3);

    expect(metrics.recallAtK).toBe(1);
    expect(metrics.precisionAtK).toBeCloseTo(2 / 3);
    expect(metrics.reciprocalRank).toBe(0.5);
    expect(metrics.ndcgAtK).toBeCloseTo(
      (1 / Math.log2(3) + 1 / Math.log2(4)) /
        (1 + 1 / Math.log2(3)),
    );
    expect(metrics.documentRecallAtK).toBe(1);
    const resultRates = summarizeMetrics([metrics]);
    expect(resultRates.relevantResultRate).toBeCloseTo(2 / 3);
    expect(resultRates.falseResultRate).toBeCloseTo(1 / 3);
    const oneResult = evaluateCase(
      question,
      [{ id: "p-a", fileId: "doc-a" }],
      3,
    );
    const aggregate = summarizeMetrics([metrics, oneResult]);
    expect(aggregate.precisionOnReturnedResults).toBeCloseTo(3 / 4);
    expect(aggregate.meanPrecisionOnReturnedResults).toBeCloseTo((2 / 3 + 1) / 2);
  });

  it("measures correct no-result abstention separately from answerable-query ranking", () => {
    const question: BenchmarkQuestion = {
      id: "no-answer",
      question: "no matching passage",
      expectedPassageIds: [],
      expectedDocumentIds: [],
      difficulty: "easy",
      languages: ["fr"],
      questionType: "no_answer",
      queryForm: "short",
      validationStatus: "linguistic_review_required",
    };
    const noResult = evaluateCase(question, [], 3);
    const falsePositive = evaluateCase(
      question,
      [{ id: "irrelevant-passage", fileId: "irrelevant-document" }],
      3,
    );
    const summary = summarizeMetrics([noResult, falsePositive]);

    expect(noResult.recallAtK).toBeNull();
    expect(noResult.reciprocalRank).toBeNull();
    expect(noResult.ndcgAtK).toBeNull();
    expect(noResult.correctNoResult).toBe(true);
    expect(noResult.falsePositiveOnNoAnswer).toBe(false);
    expect(falsePositive.correctNoResult).toBe(false);
    expect(falsePositive.falsePositiveOnNoAnswer).toBe(true);
    expect(summary.correctNoResultRate).toBe(0.5);
    expect(summary.falsePositiveRateOnNoAnswer).toBe(0.5);
    expect(summary.relevantResultRate).toBe(0);
    expect(summary.falseResultRate).toBe(1);
  });
});

describe("RAG benchmark fixtures and security", () => {
  it("has referentially valid synthetic questions across all requested languages", () => {
    expect(findMissingExpectedIds()).toEqual([]);
    expect(new Set(QUESTIONS.flatMap((question) => question.languages))).toEqual(
      new Set(["fr", "en", "wo", "id", "ar", "es", "zh"]),
    );
    expect(DOCUMENTS.length).toBeGreaterThan(0);
    expect(DOCUMENTS.every((document) => document.chunks.length > 0)).toBe(true);
    expect(QUESTIONS.every((question) =>
      (question.expectedDocumentIds.length === 0) === (question.expectedPassageIds.length === 0)
    )).toBe(true);
    expect(QUESTIONS.every((question) =>
      question.validationStatus === "draft" ||
      question.validationStatus === "linguistic_review_required" ||
      question.validationStatus === "validated" ||
      question.validationStatus === "rejected"
    )).toBe(true);
    expect(QUESTIONS.filter((question) => question.validationStatus === "validated")).toHaveLength(0);
  });

  it("enforces owner, conversation, index, deletion, no-result and injection-data boundaries", () => {
    const database: Database.Database = createBenchmarkDatabase();
    try {
      seedBenchmarkDataset(database);
      const checks = runSecurityChecks(database);
      expect(checks).toHaveLength(6);
      expect(checks.every((check) => check.passed), JSON.stringify(checks)).toBe(true);
    } finally {
      database.close();
    }
  });

  it("runs end-to-end and groups measured results by language and difficulty", () => {
    const report = runBenchmark(1, 3);

    expect(report.dataset.questionCount).toBe(QUESTIONS.length);
    expect(report.dataset.questionCountsByLanguage.fr).toBe(16);
    expect(report.dataset.questionCountsByLanguage.en).toBe(3);
    expect(report.dataset.questionCountsByLanguage.wo).toBe(1);
    expect(report.dataset.questionCountsByValidationStatus.validated).toBe(0);
    expect(report.quality.allCases.queryCount).toBe(QUESTIONS.length);
    expect(report.quality.validatedOnly.queryCount).toBe(0);
    expect(report.quality.byLanguage).toHaveProperty("fr");
    expect(report.quality.byLanguage).toHaveProperty("zh");
    expect(report.quality.byDifficulty).toHaveProperty("easy");
    expect(report.quality.byQueryForm).toHaveProperty("long");
    expect(report.quality.byQuestionType).toHaveProperty("typo");
    expect(report.quality.byValidationStatus.linguistic_review_required.queryCount).toBe(QUESTIONS.length);
    expect(report.quality.cases.find((item) => item.id === "fr-no-answer")?.correctNoResult).toBe(true);
    expect(report.quality.cases.every((item) => item.validationStatus === "linguistic_review_required")).toBe(true);
    expect(report.security.every((check) => check.passed)).toBe(true);
    expect(report.performance.overall.sampleCount).toBe(QUESTIONS.length * 3);
    expect(report.performance.overall.meanMs).toEqual(expect.any(Number));
    expect(report.methodology.chineseSegmentationPrototype.usedForRetrievalScores).toBe(false);
    if (report.methodology.chineseSegmentationPrototype.available) {
      expect(report.methodology.chineseSegmentationPrototype.sampleSegments).toContain("维护");
      expect(report.methodology.chineseSegmentationPrototype.sampleSegments).toContain("窗口");
    }
  });
});
