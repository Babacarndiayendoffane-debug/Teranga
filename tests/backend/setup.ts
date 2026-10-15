import { beforeAll } from "vitest";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
process.env.DATABASE_PATH = ":memory:";

beforeAll(() => {
  // Les migrations sont appliquées via l'import de db/migrate.ts dans chaque test
  // qui en a besoin, pour garder les tests indépendants les uns des autres.
});
