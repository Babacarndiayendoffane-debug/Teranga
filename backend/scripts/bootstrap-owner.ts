import "../src/db/migrate.js";
import { db } from "../src/db/client.js";
import { userRepo } from "../src/db/repositories/userRepo.js";

const email = process.argv[2]?.trim();

if (!email) {
  console.error("Usage: npm run owner:bootstrap -- <email-du-compte-existant>");
  process.exitCode = 1;
} else {
  try {
    const owner = userRepo.promoteFirstOwner(email);
    console.log(`Le compte ${owner.email} est maintenant propriétaire de TERANGA.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Impossible d'initialiser le propriétaire.");
    process.exitCode = 1;
  }
}

db.close();
