import {
  detectCommissionScenario,
  detectExplicitCalculations,
} from "./reliabilityEngine.js";

type CommissionScenario = NonNullable<ReturnType<typeof detectCommissionScenario>>;
type VerifiedCommissionScenario = CommissionScenario & Required<Pick<
  CommissionScenario,
  "monthlyGrossMerchandiseValue" | "monthlyRevenue" | "annualGrossMerchandiseValue" | "annualRevenue"
>>;

export type AuthoritativeResult = {
  key: string;
  label: string;
  value: number;
  currency?: string;
  period?: "monthly" | "annual";
};

export type AnswerVerification = {
  status: "not_applicable" | "consistent" | "rephrased" | "corrected" | "needs_review";
  text: string;
  checked: number;
  contradictions: Array<{ key: string; stated: string; expected: string }>;
};

const CURRENCY = /\b(IDR|USD|EUR|XOF|FCFA|Rp)\b/i;

export function isValidCommissionScenario(
  scenario: ReturnType<typeof detectCommissionScenario>,
): scenario is VerifiedCommissionScenario {
  if (!scenario || scenario.unitErrors.length > 0) return false;

  const requiredInputs = [
    "customers",
    "transactions per customer per month",
    "average order value",
    "commission rate",
  ];
  if (requiredInputs.some((input) => scenario.missing.includes(input))) return false;

  return [
    scenario.monthlyGrossMerchandiseValue,
    scenario.monthlyRevenue,
    scenario.annualGrossMerchandiseValue,
    scenario.annualRevenue,
  ].every((value) => typeof value === "number" && Number.isFinite(value));
}

export function collectAuthoritativeResults(message: string): AuthoritativeResult[] {
  return analyzeReliabilityInputs(message).authoritativeResults;
}

export function analyzeReliabilityInputs(message: string): {
  commissionScenario: ReturnType<typeof detectCommissionScenario>;
  explicitCalculations: ReturnType<typeof detectExplicitCalculations>;
  authoritativeResults: AuthoritativeResult[];
} {
  const commissionScenario = detectCommissionScenario(message);
  const explicitCalculations = commissionScenario ? [] : detectExplicitCalculations(message);
  const scenario = commissionScenario;
  if (!isValidCommissionScenario(scenario)) {
    return {
      commissionScenario,
      explicitCalculations,
      authoritativeResults: explicitCalculations.map(({ result }, index) => ({
      key: `expression_${index + 1}`,
      label: `expression result ${index + 1}`,
      value: Number(result),
      })),
    };
  }

  const currency = message.match(CURRENCY)?.[1]?.toUpperCase();
  const results: AuthoritativeResult[] = [];
  const add = (key: string, label: string, value: number | undefined, period: "monthly" | "annual") => {
    if (value !== undefined && Number.isFinite(value)) results.push({ key, label, value, currency, period });
  };
  add("monthly_gmv", "volume brut mensuel", scenario.monthlyGrossMerchandiseValue, "monthly");
  add("monthly_commission_revenue", "revenu mensuel de commission", scenario.monthlyRevenue, "monthly");
  add("annual_commission_revenue", "revenu annuel de commission", scenario.annualRevenue, "annual");
  return { commissionScenario, explicitCalculations, authoritativeResults: results };
}

type NumericToken = {
  raw: string;
  start: number;
  end: number;
  value: number;
  magnitude: number;
  currency?: string;
  currencyLabel?: string;
  magnitudeLabel?: string;
  hasMagnitude: boolean;
};

const NUMBER_SOURCE = "[+-]?\\d[\\d.,\\s\\u00a0\\u202f]*\\d|[+-]?\\d";
const MAGNITUDE_SOURCE = "milliards?|billions?|miliyar|miliar|miliun|million(?:s)?|juta|ribu|bn|b|mn|m";
const CURRENCY_SOURCE = "IDR|USD|EUR|XOF|FCFA|Rp|\\$|€";
const NUMBER_TOKEN = new RegExp(`(?<![\\p{L}\\d])(${NUMBER_SOURCE})(?:\\s*(${MAGNITUDE_SOURCE}))?(?:\\s*(${CURRENCY_SOURCE}))?(?![\\p{L}\\d])`, "giu");

function parseLocalizedNumber(source: string): number | undefined {
  let value = source.trim().replace(/[\s\u00a0\u202f]/g, "");
  const commas = (value.match(/,/g) ?? []).length;
  const dots = (value.match(/\./g) ?? []).length;
  if (commas && dots) {
    const decimalSeparator = value.lastIndexOf(",") > value.lastIndexOf(".") ? "," : ".";
    const groupingSeparator = decimalSeparator === "," ? /\./g : /,/g;
    value = value.replace(groupingSeparator, "").replace(decimalSeparator, ".");
  } else if (commas || dots) {
    const separator = commas ? "," : ".";
    const pieces = value.split(separator);
    const grouped = pieces.length > 2 && pieces.slice(1).every((piece) => piece.length === 3);
    if (grouped || (pieces.length === 2 && pieces[1].length === 3)) value = pieces.join("");
    else if (pieces.length > 2) {
      const fraction = pieces.pop()!;
      value = `${pieces.join("")}.${fraction}`;
    } else value = value.replace(separator, ".");
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function magnitudeFactor(value = ""): number {
  const normalized = value.toLocaleLowerCase();
  if (/milliards?|billions?|miliyar|miliar/.test(normalized)) return 1_000_000_000;
  if (/million|miliun|juta|\bmn\b/.test(normalized)) return 1_000_000;
  if (/ribu/.test(normalized)) return 1_000;
  if (/^(?:bn|b)$/.test(normalized)) return 1_000_000_000;
  if (/^m$/.test(normalized)) return 1_000_000;
  return 1;
}

function extractNumbers(text: string): NumericToken[] {
  const tokens: NumericToken[] = [];
  NUMBER_TOKEN.lastIndex = 0;
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const parsed = parseLocalizedNumber(match[1]);
    if (parsed === undefined) continue;
    const factor = magnitudeFactor(match[2]);
    const tokenEnd = match.index! + match[0].length;
    tokens.push({
      raw: match[0].trim(),
      start: match.index!,
      end: tokenEnd,
      value: parsed * factor,
      magnitude: factor,
      currency: match[3]?.toUpperCase(),
      currencyLabel: match[3],
      magnitudeLabel: match[2],
      hasMagnitude: factor !== 1,
    });
  }
  return tokens;
}

type LabelPattern = { key: string; pattern: RegExp };
const LABELS: LabelPattern[] = [
  { key: "monthly_gmv", pattern: /\b(?:volume brut(?: mensuel)?|gmv|gross merchandise value|gross transaction volume)\b/giu },
  { key: "annual_commission_revenue", pattern: /\b(?:revenu(?:s)?(?: de commission)?|chiffre d['’]affaires|ca|revenue|commission income|pendapatan|omzet)\b[^\n.!?]{0,35}\b(?:annuel(?:le)?|annual(?:ly)?|per year|par an|tahunan|setahun)\b/giu },
  { key: "monthly_commission_revenue", pattern: /\b(?:revenu(?:s)?(?: de commission)?|chiffre d['’]affaires|ca|revenue|commission income|pendapatan|omzet)\b[^\n.!?]{0,35}\b(?:mensuel(?:le)?|monthly|per month|par mois|bulanan|per bulan)\b/giu },
  { key: "monthly_commission_revenue", pattern: /\b(?:revenu mensuel(?: de commission)?|commission mensuelle|chiffre d['’]affaires mensuel|mensual revenue|monthly revenue|monthly commission|monthly income|pendapatan bulanan|omzet bulanan)\b/giu },
  { key: "annual_commission_revenue", pattern: /\b(?:revenu annuel(?: de commission)?|commission annuelle|chiffre d['’]affaires annuel|annual revenue|annual commission|annual income|pendapatan tahunan|omzet tahunan)\b/giu },
];

function roundTolerance(token: NumericToken): number {
  const numericPart = token.raw.replace(new RegExp(`\\s*(?:${MAGNITUDE_SOURCE})(?:\\s*(?:${CURRENCY_SOURCE}))?$`, "i"), "").trim();
  const normalized = numericPart.replace(/[\s\u00a0\u202f]/g, "");
  const decimalPart = /[.,](\d+)$/.exec(normalized)?.[1];
  if (!token.hasMagnitude || !decimalPart) return 0.5;
  return 0.5 * 10 ** (-(decimalPart.length)) * token.magnitude;
}

function closeEnough(token: NumericToken, expected: number): boolean {
  return Math.abs(token.value - expected) <= Math.max(roundTolerance(token), Math.abs(expected) * 1e-12);
}

function findRelatedToken(text: string, labelStart: number, labelEnd: number, tokens: NumericToken[]): NumericToken | undefined {
  const forward = tokens
    .filter((token) => token.start >= labelEnd && token.start - labelEnd <= 90)
    .filter((token) => !/[.!?\n]/.test(text.slice(labelEnd, token.start)))
    .sort((a, b) => a.start - b.start)[0];
  if (forward) {
    const bridge = text.slice(labelEnd, forward.start);
    if (!/\b(?:users?|utilisateurs?|sellers?|vendeurs?|transactions?|commandes?|orders?|taux|rate)\b/i.test(bridge)) return forward;
  }
  const backward = tokens
    .filter((token) => token.end <= labelStart && labelStart - token.end <= 45)
    .filter((token) => !/[.!?\n]/.test(text.slice(token.end, labelStart)))
    .sort((a, b) => b.end - a.end)[0];
  if (backward) {
    const bridge = text.slice(backward.end, labelStart);
    if (/\b(?:IDR|USD|EUR|XOF|FCFA|Rp|milliards?|billions?|miliar|juta|billion|million|bn|b)\b/i.test(bridge)) return backward;
  }
  return undefined;
}

function relationFor(token: NumericToken, text: string, key: string): boolean {
  const before = text.slice(Math.max(0, token.start - 110), token.start);
  const after = text.slice(token.end, Math.min(text.length, token.end + 80));
  const clauseBefore = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf("\n")) + 1);
  const clauseAfter = after.split(/[;.!?\n]/, 1)[0];
  const neighborhood = `${clauseBefore} ${clauseAfter}`;
  if (/\b(?:profit|bénéfice|benefice|laba|net income)\b/i.test(neighborhood)) return false;
  if (key.startsWith("expression_")) return /(?:=|\b(?:résultat|result(?:at)?|total|égale?|equals?|soit|donne|gives)(?:\s+\w+){0,2})\s*$/iu.test(before);
  if (key === "monthly_gmv") return /\b(?:volume brut|gmv|gross merchandise value|gross transaction volume)\b/i.test(neighborhood);
  const annualPattern = /\b(?:annuel(?:le)?|annual(?:ly)?|per year|par an|tahunan|setahun)\b/gi;
  const monthlyPattern = /\b(?:mensuel(?:le)?|monthly|per month|par mois|bulanan|per bulan)\b/gi;
  const nearestMarker = (pattern: RegExp): number => {
    let nearest = -1;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const match of neighborhood.matchAll(pattern)) {
      const absolute = match.index!;
      const distance = Math.abs(absolute - before.length);
      if (distance < nearestDistance) { nearest = absolute; nearestDistance = distance; }
    }
    return nearest;
  };
  const annualIndex = nearestMarker(annualPattern);
  const monthlyIndex = nearestMarker(monthlyPattern);
  const annual = annualIndex >= 0 && (monthlyIndex < 0 || annualIndex === monthlyIndex || Math.abs(annualIndex - before.length) < Math.abs(monthlyIndex - before.length));
  const monthly = monthlyIndex >= 0 && (annualIndex < 0 || monthlyIndex === annualIndex || Math.abs(monthlyIndex - before.length) < Math.abs(annualIndex - before.length));
  if (key === "annual_commission_revenue") return annual;
  if (key === "monthly_commission_revenue") return !annual && (monthly || /\b(?:revenu|revenue|chiffre d['’]affaires|commission|pendapatan|omzet)\b/i.test(neighborhood));
  return false;
}

function groupInteger(value: string, separator: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

function correctedNumber(token: NumericToken, expected: number): string {
  const scaled = expected / token.magnitude;
  if (token.hasMagnitude) {
    const original = token.raw.replace(new RegExp(`\\s*(?:${MAGNITUDE_SOURCE})(?:\\s*(?:${CURRENCY_SOURCE}))?$`, "i"), "").trim();
    const decimalSeparator = original.includes(",") && !original.includes(".") ? "," : ".";
    const fixed = Number(scaled.toPrecision(12)).toString();
    const [whole, fraction] = fixed.split(".");
    return `${whole}${fraction ? `${decimalSeparator}${fraction.replace(/0+$/, "")}` : ""}${token.magnitudeLabel ? ` ${token.magnitudeLabel}` : ""}${token.currencyLabel ? ` ${token.currencyLabel}` : ""}`;
  }
  const originalNumber = token.raw.match(new RegExp(NUMBER_SOURCE))?.[0] ?? "";
  const groupSeparator = originalNumber.match(/[.,\s\u00a0\u202f]/)?.[0];
  const integer = Math.round(expected).toString();
  if (!groupSeparator || integer.length <= 3) return `${integer}${token.currencyLabel ? ` ${token.currencyLabel}` : ""}`;
  if (groupSeparator === " " || groupSeparator === "\u00a0" || groupSeparator === "\u202f") return `${groupInteger(integer, groupSeparator)}${token.currencyLabel ? ` ${token.currencyLabel}` : ""}`;
  const segments = originalNumber.split(groupSeparator);
  const grouped = segments.length > 2 || (segments.length === 2 && segments[1].length === 3);
  return `${grouped ? groupInteger(integer, groupSeparator) : integer}${token.currencyLabel ? ` ${token.currencyLabel}` : ""}`;
}

function displayExpected(result: AuthoritativeResult): string {
  const formatted = groupInteger(Math.round(result.value).toString(), " ");
  return `${formatted}${result.currency ? ` ${result.currency}` : ""}${result.period ? `/${result.period === "monthly" ? "mois" : "an"}` : ""}`;
}

function verifyExpressionResults(text: string, results: AuthoritativeResult[], tokens: NumericToken[]): {
  checked: number;
  contradictions: Array<{ key: string; stated: string; expected: string }>;
  edits: Array<{ start: number; end: number; replacement: string }>;
} {
  let checked = 0;
  const contradictions: Array<{ key: string; stated: string; expected: string }> = [];
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  for (const result of results.filter((item) => item.key.startsWith("expression_"))) {
    for (const token of tokens.filter((item) => relationFor(item, text, result.key))) {
      checked += 1;
      if (closeEnough(token, result.value)) break;
      const repeatedClaim = contradictions.some((item) => item.key === result.key);
      if (!repeatedClaim) {
        contradictions.push({ key: result.key, stated: token.raw, expected: result.value.toString() });
        edits.push({ start: token.start, end: token.end, replacement: correctedNumber(token, result.value) });
      }
      break;
    }
  }
  return { checked, contradictions, edits };
}

export function validateGeneratedAnswer(text: string, results: AuthoritativeResult[]): AnswerVerification {
  if (!results.length || !text.trim()) return { status: "not_applicable", text, checked: 0, contradictions: [] };
  const tokens = extractNumbers(text);
  const contradictions: AnswerVerification["contradictions"] = [];
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  let checked = 0;
  let rephrased = false;

  for (const result of results.filter((item) => !item.key.startsWith("expression_"))) {
    const label = LABELS.find((item) => item.key === result.key);
    if (!label) continue;
    label.pattern.lastIndex = 0;
    for (const match of text.matchAll(label.pattern)) {
      const token = findRelatedToken(text, match.index!, match.index! + match[0].length, tokens);
      if (!token || !relationFor(token, text, result.key)) continue;
      // A stated currency must match the unit attached to the deterministic inputs.
      if (result.currency && token.currency && token.currency !== result.currency.toUpperCase()) {
        contradictions.push({ key: result.key, stated: token.raw, expected: displayExpected(result) });
        continue;
      }
      checked += 1;
      if (closeEnough(token, result.value)) {
        if (token.hasMagnitude || token.value !== result.value) rephrased = true;
        continue;
      }
      contradictions.push({ key: result.key, stated: token.raw, expected: displayExpected(result) });
      // Correct only when the answer explicitly labels the same metric and does not supply a conflicting currency.
      if (!result.currency || !token.currency || token.currency === result.currency.toUpperCase()) {
        edits.push({ start: token.start, end: token.end, replacement: correctedNumber(token, result.value) });
      }
    }
  }

  const expressionResults = verifyExpressionResults(text, results, tokens);
  checked += expressionResults.checked;
  contradictions.push(...expressionResults.contradictions);
  edits.push(...expressionResults.edits);

  if (results.some((item) => item.key === "monthly_commission_revenue") && !results.some((item) => item.key === "monthly_profit")) {
    for (const match of text.matchAll(/\b(?:profit|bénéfice|benefice|bénéfices|laba|net income)\b/giu)) {
      const clauseStart = Math.max(text.lastIndexOf(".", match.index), text.lastIndexOf("!", match.index), text.lastIndexOf("?", match.index), text.lastIndexOf("\n", match.index), text.lastIndexOf(";", match.index)) + 1;
      const nextBoundary = text.slice(match.index! + match[0].length).search(/[.!?;\n]/);
      const clauseEnd = nextBoundary < 0 ? text.length : match.index! + match[0].length + nextBoundary;
      const nearbyAmount = tokens.find((token) =>
        token.start >= clauseStart && token.end <= clauseEnd &&
        (Math.abs(token.start - match.index!) <= 22 || token.currency || token.hasMagnitude),
      );
      if (nearbyAmount) {
        contradictions.push({ key: "unknown_profit", stated: nearbyAmount.raw, expected: "bénéfice non vérifiable : les coûts ne sont pas fournis" });
      }
    }
  }

  if (!checked && !contradictions.length) return { status: "not_applicable", text, checked: 0, contradictions: [] };
  let validatedText = text;
  const uniqueEdits = edits.filter((edit, index) => edits.findIndex((other) => other.start === edit.start && other.end === edit.end) === index);
  for (const edit of uniqueEdits.sort((left, right) => right.start - left.start)) {
    validatedText = `${validatedText.slice(0, edit.start)}${edit.replacement}${validatedText.slice(edit.end)}`;
  }
  if (contradictions.length) {
    const safelyCorrected = uniqueEdits.length === contradictions.length;
    const notes = contradictions.map(({ key, expected }) => {
      const result = results.find((item) => item.key === key);
      return `${result?.label ?? (key === "unknown_profit" ? "Bénéfice" : "Résultat")} : ${expected}`;
    });
    const notice = safelyCorrected
      ? `\n\nVérification arithmétique : les chiffres contradictoires ont été rectifiés à partir des hypothèses fournies (${[...new Set(notes)].join("; ")}).`
      : `\n\nVérification nécessaire : un chiffre annoncé contredit le calcul déterministe. Résultat selon les hypothèses fournies : ${[...new Set(notes)].join("; ")}.`;
    validatedText += notice;
    return { status: safelyCorrected ? "corrected" : "needs_review", text: validatedText, checked, contradictions };
  }
  return { status: rephrased ? "rephrased" : "consistent", text: validatedText, checked, contradictions };
}
