type Rational = { numerator: bigint; denominator: bigint };

function gcd(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) [a, b] = [b, a % b];
  return a || 1n;
}

function rational(numerator: bigint, denominator = 1n): Rational {
  if (denominator === 0n) throw new RangeError("Division by zero.");
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor * sign, denominator: (denominator / divisor) * sign };
}

function decimal(value: string): Rational {
  const normalized = value.replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) throw new SyntaxError("Invalid number.");
  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [whole, fraction = ""] = unsigned.split(".");
  const denominator = 10n ** BigInt(fraction.length);
  const numerator = BigInt(whole) * denominator + BigInt(fraction || "0");
  return rational(negative ? -numerator : numerator, denominator);
}

function format(value: Rational): string {
  const negative = value.numerator < 0n;
  const numerator = negative ? -value.numerator : value.numerator;
  const scaled = (numerator * 1_000_000n + value.denominator / 2n) / value.denominator;
  const whole = scaled / 1_000_000n;
  const fraction = (scaled % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** Evaluate a deliberately small arithmetic language without eval or floating point. */
export function calculateExpression(source: string): string {
  if (source.length > 200) throw new RangeError("Expression is too long.");
  const normalizedSource = source.replace(/×/g, "*").replace(/÷/g, "/").replace(/(?<=\d)[\s\u00a0](?=\d{3}(?:\D|$))/g, "");
  const tokens = normalizedSource.match(/\d+(?:[.,]\d+)?|[()+\-*/%]/g) ?? [];
  const stripped = normalizedSource.replace(/\s/g, "").replace(/,/g, ".");
  if (!tokens.length || tokens.join("").replace(/,/g, ".") !== stripped) throw new SyntaxError("Unsupported expression.");
  let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];
  const primary = (): Rational => {
    if (peek() === "+") { take(); return primary(); }
    if (peek() === "-") { take(); const value = primary(); return rational(-value.numerator, value.denominator); }
    if (peek() === "(") {
      take(); const value = sum();
      if (take() !== ")") throw new SyntaxError("Unclosed parenthesis.");
      return value;
    }
    const token = take();
    if (!token || !/^\d/.test(token)) throw new SyntaxError("Expected a number.");
    const value = decimal(token);
    if (peek() === "%") { take(); return rational(value.numerator, value.denominator * 100n); }
    return value;
  };
  const product = (): Rational => {
    let value = primary();
    while (peek() === "*" || peek() === "/") {
      const operation = take(); const right = primary();
      value = operation === "*"
        ? rational(value.numerator * right.numerator, value.denominator * right.denominator)
        : rational(value.numerator * right.denominator, value.denominator * right.numerator);
    }
    return value;
  };
  const sum = (): Rational => {
    let value = product();
    while (peek() === "+" || peek() === "-") {
      const operation = take(); const right = product();
      value = operation === "+"
        ? rational(value.numerator * right.denominator + right.numerator * value.denominator, value.denominator * right.denominator)
        : rational(value.numerator * right.denominator - right.numerator * value.denominator, value.denominator * right.denominator);
    }
    return value;
  };
  const result = sum();
  if (index !== tokens.length) throw new SyntaxError("Unexpected token.");
  return format(result);
}

export function detectExplicitCalculations(message: string): Array<{ expression: string; result: string }> {
  const candidates = message.match(/(?:\d|\()(?=[\d\s\u00a0.,()+\-*/×÷%]*[+\-*/×÷])[\d\s\u00a0.,()+\-*/×÷%]+/g) ?? [];
  const calculations: Array<{ expression: string; result: string }> = [];
  for (const expression of candidates.slice(0, 5)) {
    try {
      calculations.push({ expression: expression.trim(), result: calculateExpression(expression) });
    } catch {
      // Natural-language fragments and unsupported notation remain for the model to clarify.
    }
  }
  return calculations;
}

export type DatedExchangeRate = {
  from: string;
  to: string;
  rate: number;
  rateDate: string;
};

export function convertCurrency(amount: number, exchange: DatedExchangeRate): { amount: string; currency: string; rateDate: string } {
  if (!Number.isFinite(amount)) throw new RangeError("Amount must be finite.");
  if (!Number.isFinite(exchange.rate) || exchange.rate <= 0) throw new RangeError("Exchange rate must be positive and finite.");
  const parsedDate = new Date(`${exchange.rateDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exchange.rateDate) || Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== exchange.rateDate) {
    throw new RangeError("Exchange rate date must be a valid YYYY-MM-DD date.");
  }
  if (!/^[A-Z]{3}$/.test(exchange.from) || !/^[A-Z]{3}$/.test(exchange.to)) throw new RangeError("Currency codes must be ISO-style three-letter codes.");
  return { amount: calculateExpression(`${amount} * ${exchange.rate}`), currency: exchange.to, rateDate: exchange.rateDate };
}

const UNIT_TO_BASE: Record<string, { dimension: string; factor: string }> = {
  mm: { dimension: "length", factor: "0.001" }, cm: { dimension: "length", factor: "0.01" }, m: { dimension: "length", factor: "1" }, km: { dimension: "length", factor: "1000" },
  mg: { dimension: "mass", factor: "0.000001" }, g: { dimension: "mass", factor: "0.001" }, kg: { dimension: "mass", factor: "1" }, t: { dimension: "mass", factor: "1000" },
  ml: { dimension: "volume", factor: "0.001" }, l: { dimension: "volume", factor: "1" },
};

export function convertUnit(amount: number, from: string, to: string): string {
  if (!Number.isFinite(amount)) throw new RangeError("Amount must be finite.");
  const source = UNIT_TO_BASE[from.toLowerCase()];
  const target = UNIT_TO_BASE[to.toLowerCase()];
  if (!source || !target || source.dimension !== target.dimension) throw new RangeError("Unsupported or incompatible units.");
  return calculateExpression(`${amount} * ${source.factor} / ${target.factor}`);
}

export type CommercialInputs = {
  customers?: number;
  transactionsPerCustomerPerMonth?: number;
  sellers?: number;
  averageOrderValue?: number;
  commissionRate?: number;
  monthlyOperatingCosts?: number;
};

export type CommercialAnalysis = {
  missing: string[];
  unitErrors: string[];
  monthlyGrossMerchandiseValue?: number;
  monthlyRevenue?: number;
  annualGrossMerchandiseValue?: number;
  annualRevenue?: number;
  annualOperatingCosts?: number;
  annualProfit?: number;
  monthlyProfit?: number;
  marginPercent?: number;
  breakEvenOrders?: number;
};

export function analyzeCommercialScenario(input: CommercialInputs): CommercialAnalysis {
  const missing: string[] = [];
  const unitErrors: string[] = [];
  if (input.customers !== undefined && (!Number.isFinite(input.customers) || input.customers < 0)) unitErrors.push("customers must be a non-negative count");
  if (input.transactionsPerCustomerPerMonth !== undefined && (!Number.isFinite(input.transactionsPerCustomerPerMonth) || input.transactionsPerCustomerPerMonth < 0)) unitErrors.push("transactionsPerCustomerPerMonth must be a non-negative frequency");
  if (input.sellers !== undefined && (!Number.isFinite(input.sellers) || input.sellers < 0)) unitErrors.push("sellers must be a non-negative count and cannot substitute for customers");
  if (input.averageOrderValue !== undefined && (!Number.isFinite(input.averageOrderValue) || input.averageOrderValue < 0)) unitErrors.push("averageOrderValue must be a non-negative amount per order");
  if (input.commissionRate !== undefined && (!Number.isFinite(input.commissionRate) || input.commissionRate < 0 || input.commissionRate > 1)) unitErrors.push("commissionRate must be a fraction from 0 through 1");
  if (input.monthlyOperatingCosts !== undefined && (!Number.isFinite(input.monthlyOperatingCosts) || input.monthlyOperatingCosts < 0)) unitErrors.push("monthlyOperatingCosts must be a non-negative monthly amount");
  for (const [key, label] of [["customers", "customers"], ["transactionsPerCustomerPerMonth", "transactions per customer per month"], ["averageOrderValue", "average order value"], ["commissionRate", "commission rate"]] as const) {
    if (input[key] === undefined) missing.push(label);
  }
  if (unitErrors.length || missing.length) return { missing, unitErrors };
  const gmv = input.customers! * input.transactionsPerCustomerPerMonth! * input.averageOrderValue!;
  const revenue = gmv * input.commissionRate!;
  const analysis: CommercialAnalysis = {
    missing,
    unitErrors,
    monthlyGrossMerchandiseValue: gmv,
    monthlyRevenue: revenue,
    annualGrossMerchandiseValue: gmv * 12,
    annualRevenue: revenue * 12,
  };
  if (input.monthlyOperatingCosts !== undefined) {
    analysis.annualOperatingCosts = input.monthlyOperatingCosts * 12;
    analysis.monthlyProfit = revenue - input.monthlyOperatingCosts;
    analysis.annualProfit = analysis.monthlyProfit * 12;
    analysis.marginPercent = revenue === 0 ? 0 : (analysis.monthlyProfit / revenue) * 100;
  } else {
    analysis.missing.push("monthly operating costs (needed for profit and margin)");
  }
  if (input.averageOrderValue! > 0 && input.commissionRate! > 0 && input.monthlyOperatingCosts !== undefined) {
    analysis.breakEvenOrders = Math.ceil(input.monthlyOperatingCosts / (input.averageOrderValue! * input.commissionRate!));
  }
  return analysis;
}

function parseCount(value: string): number | undefined {
  const normalized = value.replace(/[\s\u00a0]/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(/,(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Recognize a fully specified marketplace commission example; never fill missing inputs. */
export function detectCommissionScenario(message: string): CommercialAnalysis | undefined {
  const customers = message.match(/([+-]?\d[\d\s\u00a0.,]*)\s*(?:utilisateurs?|users?)\b/i)?.[1];
  const frequency = message.match(/([+-]?\d[\d\s\u00a0.,]*)\s*(?:transactions?|commandes?)\s*(?:par|\/)\s*(?:utilisateur\s*(?:et\s*)?)?(?:par\s*)?mois\b/i)?.[1];
  const order = message.match(/([+-]?\d[\d\s\u00a0.,]*)\s*(?:IDR|USD|EUR|XOF|FCFA)?\s*(?:par\s+)?(?:transaction|commande)\b/i)?.[1]
    ?? message.match(/(?:transaction|commande)[^\d+-]{0,30}([+-]?\d[\d\s\u00a0.,]*)\s*(?:IDR|USD|EUR|XOF|FCFA)\b/i)?.[1];
  const commission = message.match(/([+-]?\d+(?:[.,]\d+)?)\s*%/)?.[1];
  if (![customers, frequency, order, commission].every(Boolean)) return undefined;
  const parsed = [customers, frequency, order, commission].map((value) => parseCount(value!));
  if (parsed.some((value) => value === undefined)) return undefined;
  return analyzeCommercialScenario({
    customers: parsed[0],
    transactionsPerCustomerPerMonth: parsed[1],
    averageOrderValue: parsed[2],
    commissionRate: parsed[3]! / 100,
  });
}
