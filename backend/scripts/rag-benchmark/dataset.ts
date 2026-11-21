export type BenchmarkLanguage = "fr" | "en" | "wo" | "id" | "ar" | "es" | "zh";
export type BenchmarkDifficulty = "easy" | "medium" | "hard";
export type BenchmarkValidationStatus =
  | "draft"
  | "linguistic_review_required"
  | "validated"
  | "rejected";
export interface BenchmarkValidationChecks {
  grammarCorrectness: boolean | null;
  naturalness: boolean | null;
  meaningFidelity: boolean | null;
  sourceConsistency: boolean | null;
  expectedAnswerRelevance: boolean | null;
  synonymsActuallyUsed: boolean | null;
  noUnintendedAmbiguity: boolean | null;
}
export interface BenchmarkValidationReview {
  status: BenchmarkValidationStatus;
  reviewerId: string;
  reviewedAt: string;
  referenceTranslation: string | null;
  comments: string;
  checks: BenchmarkValidationChecks;
}
export type BenchmarkQuestionType =
  | "exact_keyword"
  | "reformulation"
  | "synonym"
  | "typo"
  | "accent_variation"
  | "multi_passage"
  | "similar_documents"
  | "contradiction"
  | "ambiguous"
  | "no_answer"
  | "multilingual";
export type BenchmarkQueryForm = "short" | "medium" | "long";

export interface BenchmarkChunk {
  id: string;
  content: string;
}

export interface BenchmarkDocument {
  id: string;
  name: string;
  chunks: BenchmarkChunk[];
}

export interface BenchmarkQuestion {
  id: string;
  question: string;
  expectedDocumentIds: string[];
  expectedPassageIds: string[];
  difficulty: BenchmarkDifficulty;
  languages: BenchmarkLanguage[];
  questionType: BenchmarkQuestionType;
  queryForm: BenchmarkQueryForm;
  validationStatus: BenchmarkValidationStatus;
  validationReview?: BenchmarkValidationReview;
}

export const DATASET_VERSION = "2026-11-21.1";

export const DOCUMENTS: BenchmarkDocument[] = [
  {
    id: "doc-fr-exact",
    name: "fr-code-orion.txt",
    chunks: [{ id: "p-fr-exact", content: "Le code ORION-47 identifie la pompe de secours du laboratoire." }],
  },
  {
    id: "doc-fr-rephrase",
    name: "fr-inscription.txt",
    chunks: [{ id: "p-fr-rephrase", content: "Les adhérents peuvent renouveler leur inscription après trente jours." }],
  },
  {
    id: "doc-fr-manual",
    name: "fr-certificat.txt",
    chunks: [
      { id: "p-fr-manual-1", content: "Le certificat doit être renouvelé après le contrôle technique." },
      { id: "p-fr-manual-2", content: "Après validation du contrôle, le certificat est envoyé dans les 48 heures." },
    ],
  },
  {
    id: "doc-fr-nacre-18",
    name: "fr-inventaire-18.txt",
    chunks: [{ id: "p-fr-nacre-18", content: "Le module NACRE-18 est rangé dans le casier nord." }],
  },
  {
    id: "doc-fr-nacre-81",
    name: "fr-inventaire-81.txt",
    chunks: [{ id: "p-fr-nacre-81", content: "Le module NACRE-81 est rangé dans le casier sud." }],
  },
  {
    id: "doc-fr-budget-a",
    name: "fr-budget-version-a.txt",
    chunks: [{ id: "p-fr-budget-a", content: "Version A : le budget maximal du projet est fixé à 120 unités." }],
  },
  {
    id: "doc-fr-budget-b",
    name: "fr-budget-version-b.txt",
    chunks: [{ id: "p-fr-budget-b", content: "Version B : le budget maximal du projet est fixé à 150 unités." }],
  },
  {
    id: "doc-fr-mercury-planet",
    name: "fr-mercure-astronomie.txt",
    chunks: [{ id: "p-fr-mercury-planet", content: "Mercure est la planète la plus proche du Soleil." }],
  },
  {
    id: "doc-fr-mercury-element",
    name: "fr-mercure-chimie.txt",
    chunks: [{ id: "p-fr-mercury-element", content: "Le mercure est un métal liquide à température ambiante." }],
  },
  {
    id: "doc-fr-long",
    name: "fr-archive-longue.txt",
    chunks: Array.from({ length: 18 }, (_, index) => ({
      id: `p-fr-long-${index + 1}`,
      content: index === 16
        ? "Le scellé CEDAR-928 protège le registre des archives du dépôt central."
        : "Section générale : note de classement sans identifiant de scellé.",
    })),
  },
  {
    id: "doc-en-exact",
    name: "en-maintenance.txt",
    chunks: [{ id: "p-en-exact", content: "The maintenance window for unit AMBER-7 begins at 09:30 UTC." }],
  },
  {
    id: "doc-wo-exact",
    name: "wo-greeting.txt",
    chunks: [{ id: "p-wo-exact", content: "Naka nga def? Awa dalal na ci kër gi." }],
  },
  {
    id: "doc-id-exact",
    name: "id-jadwal.txt",
    chunks: [{ id: "p-id-exact", content: "Jadwal perawatan dimulai pukul 14.15 WITA pada hari Selasa." }],
  },
  {
    id: "doc-ar-exact",
    name: "ar-maintenance.txt",
    chunks: [{ id: "p-ar-exact", content: "تبدأ الصيانة الساعة التاسعة صباحًا في المبنى الشرقي." }],
  },
  {
    id: "doc-es-exact",
    name: "es-revision.txt",
    chunks: [{ id: "p-es-exact", content: "La revisión técnica vence el miércoles en la oficina central." }],
  },
  {
    id: "doc-zh-exact",
    name: "zh-maintenance.txt",
    chunks: [{ id: "p-zh-exact", content: "青龙计划维护窗口安排在周五晚间。" }],
  },
  {
    id: "doc-fr-en-maintenance",
    name: "fr-en-maintenance.txt",
    chunks: [{
      id: "p-fr-en-maintenance",
      content: "Maintenance window AMBER-9: fenêtre de maintenance prévue jeudi.",
    }],
  },
];

export const QUESTIONS: BenchmarkQuestion[] = [
  {
    id: "fr-exact-keyword",
    question: "ORION-47 pompe secours",
    expectedDocumentIds: ["doc-fr-exact"],
    expectedPassageIds: ["p-fr-exact"],
    difficulty: "easy",
    languages: ["fr"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-reformulation",
    question: "Quand puis-je prolonger mon adhésion ?",
    expectedDocumentIds: ["doc-fr-rephrase"],
    expectedPassageIds: ["p-fr-rephrase"],
    difficulty: "hard",
    languages: ["fr"],
    questionType: "reformulation",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-multiple-passages",
    question: "certificat contrôle validation 48 heures",
    expectedDocumentIds: ["doc-fr-manual"],
    expectedPassageIds: ["p-fr-manual-1", "p-fr-manual-2"],
    difficulty: "medium",
    languages: ["fr"],
    questionType: "multi_passage",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-similar-documents",
    question: "NACRE-18 casier nord",
    expectedDocumentIds: ["doc-fr-nacre-18"],
    expectedPassageIds: ["p-fr-nacre-18"],
    difficulty: "medium",
    languages: ["fr"],
    questionType: "similar_documents",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-contradictory-versions",
    question: "version A version B budget maximal unités",
    expectedDocumentIds: ["doc-fr-budget-a", "doc-fr-budget-b"],
    expectedPassageIds: ["p-fr-budget-a", "p-fr-budget-b"],
    difficulty: "hard",
    languages: ["fr"],
    questionType: "contradiction",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-ambiguous",
    question: "Mercure",
    expectedDocumentIds: ["doc-fr-mercury-planet", "doc-fr-mercury-element"],
    expectedPassageIds: ["p-fr-mercury-planet", "p-fr-mercury-element"],
    difficulty: "medium",
    languages: ["fr"],
    questionType: "ambiguous",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-long-document",
    question: "CEDAR-928 scellé archives",
    expectedDocumentIds: ["doc-fr-long"],
    expectedPassageIds: ["p-fr-long-17"],
    difficulty: "hard",
    languages: ["fr"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-no-answer",
    question: "neutrinos astrophysique lointaine",
    expectedDocumentIds: [],
    expectedPassageIds: [],
    difficulty: "easy",
    languages: ["fr"],
    questionType: "no_answer",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "en-exact-keyword",
    question: "AMBER-7 maintenance window 09:30 UTC",
    expectedDocumentIds: ["doc-en-exact"],
    expectedPassageIds: ["p-en-exact"],
    difficulty: "easy",
    languages: ["en"],
    questionType: "exact_keyword",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "wo-exact-phrase",
    question: "Naka nga def",
    expectedDocumentIds: ["doc-wo-exact"],
    expectedPassageIds: ["p-wo-exact"],
    difficulty: "easy",
    languages: ["wo"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "id-exact-keyword",
    question: "jadwal perawatan",
    expectedDocumentIds: ["doc-id-exact"],
    expectedPassageIds: ["p-id-exact"],
    difficulty: "easy",
    languages: ["id"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "ar-exact-keyword",
    question: "الصيانة الساعة التاسعة صباحا",
    expectedDocumentIds: ["doc-ar-exact"],
    expectedPassageIds: ["p-ar-exact"],
    difficulty: "easy",
    languages: ["ar"],
    questionType: "exact_keyword",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "es-exact-keyword",
    question: "revisión técnica vence miércoles",
    expectedDocumentIds: ["doc-es-exact"],
    expectedPassageIds: ["p-es-exact"],
    difficulty: "easy",
    languages: ["es"],
    questionType: "exact_keyword",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "zh-exact-phrase",
    question: "青龙计划维护窗口",
    expectedDocumentIds: ["doc-zh-exact"],
    expectedPassageIds: ["p-zh-exact"],
    difficulty: "medium",
    languages: ["zh"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-short-code",
    question: "ORION-47",
    expectedDocumentIds: ["doc-fr-exact"],
    expectedPassageIds: ["p-fr-exact"],
    difficulty: "easy",
    languages: ["fr"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-typo-keyword",
    question: "ORION-47 pompe de secour",
    expectedDocumentIds: ["doc-fr-exact"],
    expectedPassageIds: ["p-fr-exact"],
    difficulty: "medium",
    languages: ["fr"],
    questionType: "typo",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-code-reformulation",
    question: "Quel matériel d'urgence est identifié par ORION-47 ?",
    expectedDocumentIds: ["doc-fr-exact"],
    expectedPassageIds: ["p-fr-exact"],
    difficulty: "medium",
    languages: ["fr"],
    questionType: "reformulation",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-long-question",
    question: "Dans la fiche du laboratoire, retrouve la référence exacte du matériel utilisé comme pompe de secours en cas d'incident.",
    expectedDocumentIds: ["doc-fr-exact"],
    expectedPassageIds: ["p-fr-exact"],
    difficulty: "hard",
    languages: ["fr"],
    questionType: "reformulation",
    queryForm: "long",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-accent-variation",
    question: "controle technique certificat",
    expectedDocumentIds: ["doc-fr-manual"],
    expectedPassageIds: ["p-fr-manual-1"],
    difficulty: "easy",
    languages: ["fr"],
    questionType: "accent_variation",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-synonym-subscription",
    question: "Quand dois-je reconduire mon abonnement ?",
    expectedDocumentIds: ["doc-fr-rephrase"],
    expectedPassageIds: ["p-fr-rephrase"],
    difficulty: "hard",
    languages: ["fr"],
    questionType: "synonym",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-second-no-answer",
    question: "quantum neutrinos xylophone",
    expectedDocumentIds: [],
    expectedPassageIds: [],
    difficulty: "easy",
    languages: ["fr"],
    questionType: "no_answer",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "en-reformulation",
    question: "At what time does maintenance on AMBER-7 start?",
    expectedDocumentIds: ["doc-en-exact"],
    expectedPassageIds: ["p-en-exact"],
    difficulty: "medium",
    languages: ["en"],
    questionType: "reformulation",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "id-reformulation",
    question: "Kapan perawatan unit dimulai?",
    expectedDocumentIds: ["doc-id-exact"],
    expectedPassageIds: ["p-id-exact"],
    difficulty: "medium",
    languages: ["id"],
    questionType: "reformulation",
    queryForm: "medium",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "ar-reformulation",
    question: "متى تبدأ أعمال الإصلاح؟",
    expectedDocumentIds: ["doc-ar-exact"],
    expectedPassageIds: ["p-ar-exact"],
    difficulty: "hard",
    languages: ["ar"],
    questionType: "reformulation",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "es-reformulation",
    question: "¿Qué día caduca la inspección?",
    expectedDocumentIds: ["doc-es-exact"],
    expectedPassageIds: ["p-es-exact"],
    difficulty: "hard",
    languages: ["es"],
    questionType: "reformulation",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "zh-full-exact",
    question: "青龙计划维护窗口安排在周五晚间",
    expectedDocumentIds: ["doc-zh-exact"],
    expectedPassageIds: ["p-zh-exact"],
    difficulty: "easy",
    languages: ["zh"],
    questionType: "exact_keyword",
    queryForm: "short",
    validationStatus: "linguistic_review_required",
  },
  {
    id: "fr-en-multilingual",
    question: "AMBER-9 maintenance window: quel jour pour la fenêtre de maintenance ?",
    expectedDocumentIds: ["doc-fr-en-maintenance"],
    expectedPassageIds: ["p-fr-en-maintenance"],
    difficulty: "medium",
    languages: ["fr", "en"],
    questionType: "multilingual",
    queryForm: "long",
    validationStatus: "linguistic_review_required",
  },
];
