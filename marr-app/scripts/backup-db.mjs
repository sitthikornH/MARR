// Dumps the live database (schema + data) to a gzip-compressed .sql.gz file for disaster recovery —
// separate from db/schema_*.sql, which is structure-only and checked into Git.
//   npm run backup-db
// Keeps a fixed ring of BACKUP_KEEP slots (default 30): run N writes to slot (N mod BACKUP_KEEP), so
// after BACKUP_KEEP runs (one a day = 30 days) the next run overwrites the oldest slot, same as "keep
// 30 days then wrap around and overwrite the first one". The slot for "today" is deterministic
// (days since the Unix epoch mod BACKUP_KEEP), not a counter file, so a missed day just skips a slot
// number without breaking the cycle. Restore (check the dump's own "-- Dump completed on" line for
// its actual date — the filename only names the slot, not the date):
//   gunzip -c backups/marr_db_slot01.sql.gz | mysql -u root -p marr_db
//
// Where backups go, and the ring size, can be overridden in .env.local:
//   BACKUP_DIR=E:\MARR-backups     (e.g. a drive letter once a USB drive is plugged in; default: ../backups)
//   BACKUP_KEEP=30                 (how many slots to cycle through; default: 30)
//   MYSQLDUMP_PATH=C:\path\to\mysqldump.exe   (only needed if mysqldump isn't found automatically)
//   BACKUP_USB_DIR=/media/user/MYUSB/marr-backups   (optional: also copy the same file here, e.g. a
//                                                     USB drive; missing/unplugged only warns, never
//                                                     fails the backup itself)
import { copyFileSync, createWriteStream, mkdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
for (const line of readFileSync(path.join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^(\w+)=(.*)$/);
  if (m) env[m[1]] = m[2].replace(/\\\$/g, "$");
}

const database = env.DB_NAME || "marr_db";
const host = env.DB_HOST || "localhost";
const port = env.DB_PORT || "3306";
const user = env.DB_USER || "root";
const password = env.DB_PASSWORD || "";
const backupDir = env.BACKUP_DIR || path.join(root, "..", "backups");
const keepCount = Number(env.BACKUP_KEEP) || 30;
const usbBackupDir = env.BACKUP_USB_DIR;

// mysqldump often isn't on PATH on Windows (it wasn't here: MySQL runs from a portable CAMPP
// install). Try the override, then PATH, then the one location found on this machine.
const candidates = [
  env.MYSQLDUMP_PATH,
  "mysqldump",
  "C:\\Users\\ADMIN\\AppData\\Local\\CAMPP\\runtime\\mysql-8.4.11-winx64\\bin\\mysqldump.exe",
].filter(Boolean);

function findMysqldump() {
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (!result.error) return candidate;
  }
  throw new Error(
    `mysqldump not found. Tried: ${candidates.join(", ")}. Set MYSQLDUMP_PATH in .env.local to its full path.`
  );
}

async function main() {
  const mysqldump = findMysqldump();
  mkdirSync(backupDir, { recursive: true });

  const daysSinceEpoch = Math.floor(Date.now() / 86400000);
  const slot = (daysSinceEpoch % keepCount) + 1; // 1..keepCount, not 0-based, for a human-friendly filename
  const file = path.join(backupDir, `${database}_slot${String(slot).padStart(2, "0")}.sql.gz`);

  const dump = spawn(
    mysqldump,
    ["--host", host, "--port", port, "--user", user, "--single-transaction", "--routines", "--triggers", database],
    { env: { ...process.env, MYSQL_PWD: password }, stdio: ["ignore", "pipe", "pipe"] }
  );
  let stderr = "";
  dump.stderr.on("data", (chunk) => (stderr += chunk));
  // Attach the close listener before awaiting the pipeline below: a mysqldump that fails fast
  // (e.g. bad credentials) can emit "close" while the pipeline is still being awaited, and a
  // listener added only after that await can miss the event entirely — leaving this promise
  // unresolved forever with nothing else keeping the process alive, so Node exits silently with
  // code 0 and an empty output file, as if the backup had succeeded.
  const exitCodePromise = new Promise((resolve) => dump.on("close", resolve));

  await pipeline(dump.stdout, createGzip(), createWriteStream(file));

  const exitCode = await exitCodePromise;
  if (exitCode !== 0) {
    unlinkSync(file);
    throw new Error(`mysqldump exited with code ${exitCode}: ${stderr.trim()}`);
  }

  const sizeMb = (statSync(file).size / 1024 / 1024).toFixed(2);
  console.log(`Wrote ${file} (${sizeMb} MB, slot ${slot} of ${keepCount})`);

  if (usbBackupDir) {
    try {
      mkdirSync(usbBackupDir, { recursive: true });
      copyFileSync(file, path.join(usbBackupDir, path.basename(file)));
      console.log(`Also copied to ${usbBackupDir}`);
    } catch (error) {
      // A missing/unplugged USB drive must never fail the backup itself.
      console.warn(`Could not copy to BACKUP_USB_DIR (${usbBackupDir}): ${error.message}`);
    }
  }
}

main().catch((error) => {
  console.error("Backup failed:", error.message);
  process.exit(1);
});
