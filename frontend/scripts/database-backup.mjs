import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const url = process.env.BACKUP_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("BACKUP_DATABASE_URL or DATABASE_URL is required.");

const directory = path.resolve(process.env.BACKUP_DIRECTORY ?? "../backups");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = path.join(directory, `quantum-room-${stamp}.dump`);
const pgDump = process.env.PG_DUMP_BIN ?? "/opt/homebrew/opt/libpq/bin/pg_dump";

await fs.mkdir(directory, { recursive: true });
try {
  await command(pgDump, ["--format=custom", "--no-owner", "--no-acl", "--file", file, url]);
} catch (error) {
  if (error.code !== "ENOENT" || process.env.PG_DUMP_BIN) throw error;
  await command("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--file", file, url]);
}

const bytes = await fs.readFile(file);
const checksum = createHash("sha256").update(bytes).digest("hex");
const manifest = {
  createdAt: new Date().toISOString(),
  file: path.basename(file),
  bytes: bytes.length,
  sha256: checksum,
  format: "pg_custom",
};
await fs.writeFile(`${file}.json`, JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest));

function command(name, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(name, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${name} exited ${code}`)),
    );
  });
}
