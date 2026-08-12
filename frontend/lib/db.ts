import "server-only";

import postgres from "postgres";

declare global {
  var quantumSql: ReturnType<typeof postgres> | undefined;
}

export function getDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!global.quantumSql) {
    global.quantumSql = postgres(databaseUrl, {
      max: process.env.NODE_ENV === "production" ? 10 : 3,
      idle_timeout: 20,
      connect_timeout: 10,
    });
  }

  return global.quantumSql;
}
