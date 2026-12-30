import { randomUUID } from "node:crypto";

type Upload = { revision: string; uploadedAt: string };

export function latestBc02(): Promise<Upload | null> {
  return require("./income-snapshot.cjs").latestUpload();
}

export async function bc02CacheKey() {
  // Never reuse an earlier report if the upload history cannot be checked.
  return (await latestBc02())?.revision ?? randomUUID();
}
