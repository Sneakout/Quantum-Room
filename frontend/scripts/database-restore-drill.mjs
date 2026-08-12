import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import postgres from "postgres";

const source = process.env.DATABASE_URL;
const target = process.env.RESTORE_DATABASE_URL;
const file = process.argv[2];
if (!source || !target || !file) {
  throw new Error("Usage: DATABASE_URL=... RESTORE_DATABASE_URL=... node scripts/database-restore-drill.mjs backup.dump");
}
if (source === target) throw new Error("Restore target must never be the source database.");

const manifest = JSON.parse(await fs.readFile(`${file}.json`, "utf8"));
const actual = createHash("sha256").update(await fs.readFile(file)).digest("hex");
if (actual !== manifest.sha256) throw new Error("Backup checksum mismatch.");

const pgRestore = process.env.PG_RESTORE_BIN ?? "/opt/homebrew/opt/libpq/bin/pg_restore";
try {
  await command(pgRestore, ["--clean", "--if-exists", "--no-owner", "--no-acl", "--dbname", target, file]);
} catch (error) {
  if (error.code !== "ENOENT" || process.env.PG_RESTORE_BIN) throw error;
  await command("pg_restore", ["--clean", "--if-exists", "--no-owner", "--no-acl", "--dbname", target, file]);
}

const sourceSql = postgres(source, { max: 1 });
const targetSql = postgres(target, { max: 1 });
try {
  const tables = ["organizations", "users", "meetings", "transcript_segments", "meeting_outcomes", "agent_runs"];
  const counts = {};
  for (const table of tables) {
    const [original] = await sourceSql.unsafe(`SELECT count(*)::int AS count FROM ${table}`);
    const [restored] = await targetSql.unsafe(`SELECT count(*)::int AS count FROM ${table}`);
    counts[table] = { source: original.count, restored: restored.count };
    if (original.count !== restored.count) throw new Error(`Restore mismatch in ${table}`);
  }
  console.log(JSON.stringify({ status: "passed", backup: manifest, counts }, null, 2));
} finally {
  await sourceSql.end();
  await targetSql.end();
}

function command(name, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(name, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${name} exited ${code}`)),
    );
  });
}
