import { describe, expect, it } from "vitest";
import { rankDocumentChunks, type DocumentChunkCandidate } from "../../backend/src/ai/retrievalScoring.js";

const candidates: DocumentChunkCandidate[] = [
  {
    id: "c-computing",
    fileId: "f-study",
    chunkIndex: 0,
    originalName: "cours-informatique.txt",
    content: "L'architecture logicielle et les bases de données sont des éléments essentiels du génie informatique.",
  },
  {
    id: "c-cooking",
    fileId: "f-cooking",
    chunkIndex: 0,
    originalName: "recette.txt",
    content: "Pour préparer le pain, mélangez la farine, l'eau, la levure et le sel.",
  },
  {
    id: "c-network",
    fileId: "f-study",
    chunkIndex: 1,
    originalName: "cours-informatique.txt",
    content: "Les réseaux informatiques transportent des données entre plusieurs ordinateurs.",
  },
];

describe("rankDocumentChunks", () => {
  it("classe les passages correspondant aux termes de la question", () => {
    const result = rankDocumentChunks("Quelles sont les bases de données et l'architecture logicielle ?", candidates, 3);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].id).toBe("c-computing");
  });

  it("normalise les accents pour la recherche en français", () => {
    const result = rankDocumentChunks("genie informatique", candidates, 3);
    expect(result[0]?.id).toBe("c-computing");
  });

  it("renvoie des extraits répartis pour une demande générale de résumé", () => {
    const longDocument = Array.from({ length: 8 }, (_, index) => ({
      id: `chunk-${index}`,
      fileId: "file-long",
      chunkIndex: index,
      originalName: "long-document.txt",
      content: `Partie documentaire numéro ${index}. Informations générales de la partie ${index}.`,
    }));
    const result = rankDocumentChunks("resume ce document en presentant les informations importantes de chaque section", longDocument, 3);
    expect(result.map((item) => item.chunkIndex)).toEqual([0, 4, 7]);
  });

  it("ne retourne pas de passages sans correspondance pour une question précise", () => {
    const result = rankDocumentChunks("astrophysique quantique", candidates, 5);
    expect(result).toEqual([]);
  });

  it("retient le document de marché pertinent dans le scénario business en Indonésie", () => {
    const mixedDocuments: DocumentChunkCandidate[] = [
      {
        id: "math",
        fileId: "math-file",
        chunkIndex: 0,
        originalName: "mathematiques.pdf",
        content: "Calculer l'aire d'un rectangle et résoudre les exercices de géométrie.",
      },
      {
        id: "physics",
        fileId: "physics-file",
        chunkIndex: 0,
        originalName: "physique.pdf",
        content: "Étudier la vitesse, la force et l'accélération du mobile.",
      },
      {
        id: "unrelated",
        fileId: "unrelated-file",
        chunkIndex: 0,
        originalName: "roman.pdf",
        content: "Un récit familial se déroule dans un village au bord d'une rivière.",
      },
      {
        id: "indonesia-business",
        fileId: "market-file",
        chunkIndex: 0,
        originalName: "marche-indonesien.pdf",
        content: "En Indonésie, tester un service de collecte et de vente directe des récoltes aux restaurants locaux avant d'investir.",
      },
    ];

    const result = rankDocumentChunks("Donne-moi une idée de business en Indonésie.", mixedDocuments, 12);

    expect(result.map((item) => item.id)).toEqual(["indonesia-business"]);
    expect(result[0].score).toBeGreaterThan(0);
  });
});
