import { describe, expect, it } from "vitest";
import {
  analyzeCommercialScenario,
  calculateExpression,
  convertCurrency,
  convertUnit,
  detectCommissionScenario,
  detectExplicitCalculations,
} from "../../backend/src/ai/reliabilityEngine.js";

describe("deterministic reliability engine", () => {
  it("calculates a commission and monthly revenue using distinct customer and transaction units", () => {
    const result = detectCommissionScenario("500 000 utilisateurs, 5 transactions par mois, 50 000 IDR par transaction, commission 15 %");
    expect(result?.monthlyGrossMerchandiseValue).toBe(125_000_000_000);
    expect(result?.monthlyRevenue).toBe(18_750_000_000);
  });

  it("calculates arithmetic exactly without eval", () => {
    expect(calculateExpression("500000 * 5 * 50000 * 15%" )).toBe("18750000000");
    expect(calculateExpression("(25 + 15) / 4")).toBe("10");
    expect(calculateExpression("19.99 * 3")).toBe("59.97");
  });

  it("detects and verifies explicit arithmetic in a message", () => {
    expect(detectExplicitCalculations("Calcule (1 200 + 300) × 2 puis 15 %" )).toEqual([
      { expression: "(1 200 + 300) × 2", result: "3000" },
    ]);
  });

  it("converts currencies only with a positive, dated exchange rate", () => {
    expect(convertCurrency(100, { from: "USD", to: "IDR", rate: 16000, rateDate: "2026-12-01" }))
      .toEqual({ amount: "1600000", currency: "IDR", rateDate: "2026-12-01" });
    expect(() => convertCurrency(100, { from: "USD", to: "IDR", rate: 16000, rateDate: "2026-02-30" })).toThrow(/valid/);
    expect(() => convertCurrency(100, { from: "USD", to: "IDR", rate: 0, rateDate: "2026-12-01" })).toThrow(/positive/);
  });

  it("converts compatible measurement units and rejects mismatched dimensions", () => {
    expect(convertUnit(2.5, "kg", "g")).toBe("2500");
    expect(convertUnit(1, "km", "m")).toBe("1000");
    expect(() => convertUnit(1, "kg", "l")).toThrow(/incompatible/);
  });

  it("calculates commercial margin from revenue and operating costs", () => {
    const result = analyzeCommercialScenario({ customers: 100, transactionsPerCustomerPerMonth: 2, averageOrderValue: 50, commissionRate: 0.2, monthlyOperatingCosts: 500 });
    expect(result).toMatchObject({ monthlyRevenue: 2000, monthlyProfit: 1500, marginPercent: 75 });
  });

  it("calculates profit as revenue less costs, not as revenue", () => {
    const result = analyzeCommercialScenario({ customers: 10, transactionsPerCustomerPerMonth: 1, averageOrderValue: 100, commissionRate: 0.1, monthlyOperatingCosts: 60 });
    expect(result?.monthlyRevenue).toBe(100);
    expect(result?.monthlyProfit).toBe(40);
    expect(result?.annualRevenue).toBe(1200);
    expect(result?.annualProfit).toBe(480);
  });

  it("reports a loss and the order count needed to break even", () => {
    const result = analyzeCommercialScenario({ customers: 5, transactionsPerCustomerPerMonth: 1, averageOrderValue: 100, commissionRate: 0.1, monthlyOperatingCosts: 100 });
    expect(result?.monthlyRevenue).toBe(50);
    expect(result?.monthlyProfit).toBe(-50);
    expect(result?.breakEvenOrders).toBe(10);
  });

  it("does not label revenue as profit when costs are absent", () => {
    const result = analyzeCommercialScenario({ customers: 10, transactionsPerCustomerPerMonth: 1, averageOrderValue: 100, commissionRate: 0.1 });
    expect(result?.monthlyRevenue).toBe(100);
    expect(result?.monthlyProfit).toBeUndefined();
    expect(result?.missing).toContain("monthly operating costs (needed for profit and margin)");
  });

  it("reports missing assumptions instead of filling them in", () => {
    expect(analyzeCommercialScenario({ customers: 100 }).missing).toEqual([
      "transactions per customer per month", "average order value", "commission rate",
    ]);
    expect(detectCommissionScenario("100 utilisateurs, commission 10 %")).toBeUndefined();
  });

  it("rejects unit confusion and invalid frequency/rate values", () => {
    const result = analyzeCommercialScenario({ customers: 100, sellers: -2, transactionsPerCustomerPerMonth: -1, averageOrderValue: 20, commissionRate: 15 });
    expect(result.unitErrors).toContain("sellers must be a non-negative count and cannot substitute for customers");
    expect(result.unitErrors).toContain("transactionsPerCustomerPerMonth must be a non-negative frequency");
    expect(result.unitErrors).toContain("commissionRate must be a fraction from 0 through 1");
    expect(result.monthlyRevenue).toBeUndefined();
  });

  it("labels computed scenario totals as assumption-based estimates, not verified market facts", () => {
    const result = detectCommissionScenario("100 utilisateurs, 2 transactions par mois, 50 IDR par transaction, 10 % commission");
    expect(result?.monthlyRevenue).toBe(1000);
    // The engine computes arithmetic only; it does not assert that the assumptions are true.
    expect(result?.missing).toContain("monthly operating costs (needed for profit and margin)");
  });

  it("returns an incomplete commercial analysis when real inputs are insufficient", () => {
    expect(analyzeCommercialScenario({ sellers: 20, monthlyOperatingCosts: 300 }).missing).toEqual([
      "customers", "transactions per customer per month", "average order value", "commission rate",
    ]);
  });

  it("does not claim Web research for an unverified estimate", () => {
    const result = detectCommissionScenario("100 utilisateurs, 2 transactions par mois, 50 IDR par transaction, 10 % commission");
    expect(result?.monthlyRevenue).toBe(1000);
    expect(JSON.stringify(result)).not.toMatch(/web|internet|recherch/i);
  });
});
