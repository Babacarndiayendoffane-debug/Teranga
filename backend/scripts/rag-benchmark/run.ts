import { findMissingExpectedIds, runBenchmark } from "./harness.js";

const missingIds = findMissingExpectedIds();
if (missingIds.length > 0) {
  throw new Error(`Benchmark dataset has invalid IDs or gold labels: ${missingIds.join(", ")}`);
}

const report = runBenchmark();
console.log(JSON.stringify(report, null, 2));

if (report.security.some((check) => !check.passed)) {
  process.exitCode = 1;
}
