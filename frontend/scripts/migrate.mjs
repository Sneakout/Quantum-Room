import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required.");

const sql = postgres(databaseUrl, { max: 1 });
const migrationsDirectory = path.resolve(
  process.cwd(),
  "../infrastructure/database/migrations",
);

try {
  await sql`SELECT pg_advisory_lock(hashtext('quantum-room:migrations'))`;
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT`;

  const existingFoundation = await sql`
    SELECT to_regclass('public.organizations') AS table_name
  `;
  if (existingFoundation[0]?.table_name) {
    await sql`
      INSERT INTO schema_migrations (filename) VALUES ('001_foundation.sql')
      ON CONFLICT DO NOTHING
    `;
  }

  const filenames = (await fs.readdir(migrationsDirectory))
    .filter((filename) => /^\d+_.+\.sql$/.test(filename))
    .sort();

  for (const filename of filenames) {
    const migration = await fs.readFile(path.join(migrationsDirectory, filename),"utf8");
    const checksum=createHash("sha256").update(migration).digest("hex");
    const applied = await sql`
      SELECT checksum FROM schema_migrations WHERE filename = ${filename}
    `;
    if (applied.length > 0) {if(applied[0].checksum&&applied[0].checksum!==checksum)throw new Error(`Applied migration was modified: ${filename}`);if(!applied[0].checksum)await sql`UPDATE schema_migrations SET checksum=${checksum} WHERE filename=${filename}`;continue;}
    await sql.begin(async (transaction) => {
      await transaction.unsafe(migration);
      await transaction`
        INSERT INTO schema_migrations (filename,checksum) VALUES (${filename},${checksum})
      `;
    });
    console.log(`Applied ${filename}`);
  }

  console.log("Database migrations are current.");
} finally {
  await sql`SELECT pg_advisory_unlock(hashtext('quantum-room:migrations'))`.catch(()=>undefined);
  await sql.end();
}
