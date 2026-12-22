import { describe, expect, it } from "vitest";
import {
  collectAuthoritativeResults,
  isValidCommissionScenario,
  validateGeneratedAnswer,
} from "../../backend/src/ai/postGenerationValidator.js";
import { analyzeCommercialScenario, detectCommissionScenario } from "../../backend/src/ai/reliabilityEngine.js";

const question = "500 000 utilisateurs, 5 transactions par mois, 50 000 IDR par transaction, commission 15 %";

describe("post-generation answer validation", () => {
  it("accepts a complete finite commission scenario within business limits", () => {
    expect(isValidCommissionScenario(detectCommissionScenario(question))).toBe(true);
  });

  it("rejects a commission rate above 100 percent", () => {
    const scenario = detectCommissionScenario("500 utilisateurs, 5 transactions par mois, 50 000 IDR par transaction, commission 150 %");
    expect(scenario?.unitErrors).toContain("commissionRate must be a fraction from 0 through 1");
    expect(isValidCommissionScenario(scenario)).toBe(false);
  });

  it("rejects incomplete commission inputs without substituting zero", () => {
    expect(isValidCommissionScenario(detectCommissionScenario("500 utilisateurs, 50 000 IDR par transaction, commission 15 %"))).toBe(false);
    expect(isValidCommissionScenario(analyzeCommercialScenario({
      transactionsPerCustomerPerMonth: 5,
      averageOrderValue: 50_000,
      commissionRate: 0.15,
    }))).toBe(false);
  });

  it.each([NaN, Infinity, -Infinity])("rejects non-finite commission inputs (%s)", (value) => {
    const scenario = analyzeCommercialScenario({
      customers: value,
      transactionsPerCustomerPerMonth: 5,
      averageOrderValue: 50_000,
      commissionRate: 0.15,
    });
    expect(scenario.unitErrors).toContain("customers must be a non-negative count");
    expect(isValidCommissionScenario(scenario)).toBe(false);
  });

  it("rejects finite assumptions whose computed totals overflow", () => {
    const scenario = analyzeCommercialScenario({
      customers: 1e308,
      transactionsPerCustomerPerMonth: 1e308,
      averageOrderValue: 1e308,
      commissionRate: 1,
    });
    expect(scenario.unitErrors).toEqual([]);
    expect(scenario.monthlyRevenue).toBe(Infinity);
    expect(isValidCommissionScenario(scenario)).toBe(false);
  });

  it("rejects negative assumptions, including signed values parsed from a request", () => {
    const negativeCommission = detectCommissionScenario("500 utilisateurs, 5 transactions par mois, 50 000 IDR par transaction, commission -15 %");
    expect(negativeCommission?.unitErrors).toContain("commissionRate must be a fraction from 0 through 1");
    expect(isValidCommissionScenario(negativeCommission)).toBe(false);

    const negativeCustomers = detectCommissionScenario("-500 utilisateurs, 5 transactions par mois, 50 000 IDR par transaction, commission 15 %");
    expect(negativeCustomers?.unitErrors).toContain("customers must be a non-negative count");
    expect(isValidCommissionScenario(negativeCustomers)).toBe(false);
  });

  it.each([
    ["Le revenu mensuel de commission est de 18 750 000 000 IDR.", "consistent"],
    ["Le revenu mensuel de commission est de 18.750.000.000 IDR.", "consistent"],
    ["Le revenu mensuel de commission est de 18,750,000,000 IDR.", "consistent"],
    ["Le revenu mensuel de commission est de 18,75 milliards IDR.", "rephrased"],
  ] as const)("accepts equivalent Indonesian, French, and international formats: %s", (answer, status) => {
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe(status);
    expect(result.checked).toBeGreaterThan(0);
    expect(result.contradictions).toHaveLength(0);
  });

  it("corrects a contradictory revenue figure and preserves the surrounding explanation", () => {
    const answer = "Le revenu mensuel de commission est de 19 000 000 000 IDR grâce à la commission annoncée.";
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe("corrected");
    expect(result.text).toContain("18 750 000 000 IDR");
    expect(result.text).toContain("grâce à la commission annoncée");
    expect(result.text).toContain("ont été rectifiés");
    expect(result.text).not.toContain("19 000 000 000 IDR");
    expect(result.contradictions).toMatchObject([{ key: "monthly_commission_revenue" }]);
  });

  it("does not treat a wrong currency as a safe numeric correction", () => {
    const answer = "Le revenu mensuel de commission est de 19 milliards USD.";
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe("needs_review");
    expect(result.text).toContain("Vérification nécessaire");
    expect(result.text).toContain("18 750 000 000 IDR/mois");
    expect(result.text).toContain("19 milliards USD");
  });

  it("checks annual revenue separately from monthly revenue", () => {
    const answer = "Revenu annuel de commission : 225 milliards IDR; revenu mensuel de commission : 18,75 milliards IDR.";
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe("rephrased");
    expect(result.checked).toBe(2);
  });

  it("does not compare unrelated numbers or mistake profit for commission revenue", () => {
    const answer = "Il y a 42 points à examiner. Le bénéfice net pourrait varier, car les coûts n'ont pas été fournis.";
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe("not_applicable");
    expect(result.text).toBe(answer);
  });

  it("flags a numeric profit claim as unverifiable when operating costs are missing", () => {
    const answer = "Le bénéfice mensuel est de 18,75 milliards IDR.";
    const result = validateGeneratedAnswer(answer, collectAuthoritativeResults(question));
    expect(result.status).toBe("needs_review");
    expect(result.text).toContain("bénéfice non vérifiable : les coûts ne sont pas fournis");
    expect(result.text).toContain(answer);
  });

  it("compares an explicit equation result but ignores other numbers in the explanation", () => {
    const authorities = collectAuthoritativeResults("Vérifie le calcul : (1 200 + 300) × 2");
    const correct = validateGeneratedAnswer("Les étapes utilisent 1 200 et 300; le résultat est 3 000.", authorities);
    expect(correct.status).toBe("consistent");
    expect(correct.checked).toBe(1);

    const incorrect = validateGeneratedAnswer("Les étapes utilisent 1 200 et 300; le résultat est 3 100.", authorities);
    expect(incorrect.status).toBe("corrected");
    expect(incorrect.text).toContain("le résultat est 3 000");
    expect(incorrect.text).toContain("rectifiés");
  });

  it("leaves responses without a relevant numeric assertion untouched", () => {
    const answer = "Voici trois pistes pour améliorer le projet. Aucune estimation fiable n'est possible avec ces données.";
    expect(validateGeneratedAnswer(answer, collectAuthoritativeResults(question))).toMatchObject({
      status: "not_applicable",
      text: answer,
      checked: 0,
      contradictions: [],
    });
  });
});
