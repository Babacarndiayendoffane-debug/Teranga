import type {
  BenchmarkQuestion,
  BenchmarkValidationStatus,
} from "./dataset.js";

export interface BenchmarkResult {
  id: string;
  fileId: string;
}

export interface PerformanceSummary {
  sampleCount: number;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface CaseMetrics {
  id: string;
  languages: BenchmarkQuestion["languages"];
  difficulty: BenchmarkQuestion["difficulty"];
  questionType: BenchmarkQuestion["questionType"];
  queryForm: BenchmarkQuestion["queryForm"];
  validationStatus: BenchmarkValidationStatus;
  validationReview: BenchmarkQuestion["validationReview"] | null;
  expectedPassageIds: string[];
  expectedDocumentIds: string[];
  retrievedPassageIds: string[];
  retrievedDocumentIds: string[];
  relevantRetrievedCount: number;
  recallAtK: number | null;
  precisionAtK: number;
  reciprocalRank: number | null;
  ndcgAtK: number | null;
  documentRecallAtK: number | null;
  precisionOnReturnedResults: number | null;
  relevantResultRate: number | null;
  falseResultRate: number | null;
  noResult: boolean;
  correctNoResult: boolean | null;
  falsePositiveOnNoAnswer: boolean | null;
}

export interface MetricSummary {
  queryCount: number;
  answerableQueryCount: number;
  noAnswerQueryCount: number;
  validationStatusCounts: Record<BenchmarkValidationStatus, number>;
  recallAtK: number | null;
  precisionAtK: number | null;
  mrr: number | null;
  ndcgAtK: number | null;
  documentRecallAtK: number | null;
  precisionOnReturnedResults: number | null;
  meanPrecisionOnReturnedResults: number | null;
  relevantResultRate: number | null;
  falseResultRate: number | null;
  noResultRate: number | null;
  correctNoResultRate: number | null;
  falsePositiveRateOnNoAnswer: number | null;
}

function mean(values: number[]): number | null {
  return values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

export function summarizePerformance(samplesMs: number[]): PerformanceSummary {
  return {
    sampleCount: samplesMs.length,
    meanMs: mean(samplesMs),
    p50Ms: percentile(samplesMs, 0.5),
    p95Ms: percentile(samplesMs, 0.95),
  };
}

export function evaluateCase(
  question: BenchmarkQuestion,
  results: BenchmarkResult[],
  k: number,
): CaseMetrics {
  const safeK = Math.max(1, Math.floor(k));
  const topResults = results.slice(0, safeK);
  const expectedPassages = new Set(question.expectedPassageIds);
  const expectedDocuments = new Set(question.expectedDocumentIds);
  const retrievedPassages = topResults.map((result) => result.id);
  const retrievedDocuments = [...new Set(topResults.map((result) => result.fileId))];
  const relevantRetrieved = retrievedPassages.filter((id) => expectedPassages.has(id)).length;
  const answerable = expectedPassages.size > 0;
  const firstRelevantRank = retrievedPassages.findIndex((id) => expectedPassages.has(id));
  const reciprocalRank = !answerable
    ? null
    : firstRelevantRank < 0 ? 0 : 1 / (firstRelevantRank + 1);
  const idealRelevantCount = Math.min(expectedPassages.size, safeK);
  const idealDcg = Array.from({ length: idealRelevantCount }, (_, index) => 1 / Math.log2(index + 2))
    .reduce((sum, value) => sum + value, 0);
  const dcg = retrievedPassages.reduce(
    (sum, id, index) => sum + (expectedPassages.has(id) ? 1 / Math.log2(index + 2) : 0),
    0,
  );
  const retrievedExpectedDocuments = retrievedDocuments.filter((id) => expectedDocuments.has(id)).length;
  const noAnswer = !answerable;
  const noResult = topResults.length === 0;
  const precisionOnReturnedResults = noResult ? null : relevantRetrieved / topResults.length;

  return {
    id: question.id,
    languages: question.languages,
    difficulty: question.difficulty,
    questionType: question.questionType,
    queryForm: question.queryForm,
    validationStatus: question.validationStatus,
    validationReview: question.validationReview ?? null,
    expectedPassageIds: question.expectedPassageIds,
    expectedDocumentIds: question.expectedDocumentIds,
    retrievedPassageIds: retrievedPassages,
    retrievedDocumentIds: retrievedDocuments,
    relevantRetrievedCount: relevantRetrieved,
    recallAtK: answerable ? relevantRetrieved / expectedPassages.size : null,
    precisionAtK: relevantRetrieved / safeK,
    reciprocalRank,
    ndcgAtK: answerable ? (idealDcg === 0 ? 0 : dcg / idealDcg) : null,
    documentRecallAtK: answerable && expectedDocuments.size > 0
      ? retrievedExpectedDocuments / expectedDocuments.size
      : null,
    precisionOnReturnedResults,
    relevantResultRate: precisionOnReturnedResults,
    falseResultRate: noResult ? null : 1 - precisionOnReturnedResults!,
    noResult,
    correctNoResult: noAnswer ? noResult : null,
    falsePositiveOnNoAnswer: noAnswer ? !noResult : null,
  };
}

export function summarizeMetrics(cases: CaseMetrics[]): MetricSummary {
  const answerable = cases.filter((item) => item.recallAtK !== null);
  const noAnswer = cases.filter((item) => item.correctNoResult !== null);
  const withResults = cases.filter((item) => !item.noResult);
  const retrievedCount = cases.reduce((sum, item) => sum + item.retrievedPassageIds.length, 0);
  const relevantRetrieved = cases.reduce((sum, item) => sum + item.relevantRetrievedCount, 0);
  const validationStatuses: BenchmarkValidationStatus[] = [
    "draft",
    "linguistic_review_required",
    "validated",
    "rejected",
  ];

  return {
    queryCount: cases.length,
    answerableQueryCount: answerable.length,
    noAnswerQueryCount: noAnswer.length,
    validationStatusCounts: Object.fromEntries(
      validationStatuses.map((status) => [
        status,
        cases.filter((item) => item.validationStatus === status).length,
      ]),
    ) as Record<BenchmarkValidationStatus, number>,
    recallAtK: mean(answerable.map((item) => item.recallAtK!)),
    precisionAtK: mean(cases.map((item) => item.precisionAtK)),
    mrr: mean(answerable.map((item) => item.reciprocalRank!)),
    ndcgAtK: mean(answerable.map((item) => item.ndcgAtK!)),
    documentRecallAtK: mean(answerable.map((item) => item.documentRecallAtK!).filter(Number.isFinite)),
    precisionOnReturnedResults: retrievedCount === 0 ? null : relevantRetrieved / retrievedCount,
    meanPrecisionOnReturnedResults: mean(withResults.map((item) => item.precisionOnReturnedResults!)),
    relevantResultRate: retrievedCount === 0 ? null : relevantRetrieved / retrievedCount,
    falseResultRate: retrievedCount === 0 ? null : (retrievedCount - relevantRetrieved) / retrievedCount,
    noResultRate: cases.length === 0 ? null : cases.filter((item) => item.noResult).length / cases.length,
    correctNoResultRate: noAnswer.length === 0
      ? null
      : noAnswer.filter((item) => item.correctNoResult).length / noAnswer.length,
    falsePositiveRateOnNoAnswer: noAnswer.length === 0
      ? null
      : noAnswer.filter((item) => item.falsePositiveOnNoAnswer).length / noAnswer.length,
  };
}
