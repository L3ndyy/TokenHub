/** SQL files from db/ that have not been recorded in schema_migrations yet. */
export function pendingMigrations(files, applied) {
  const done = new Set(applied);
  return files
    .filter((name) => name.endsWith(".sql") && !done.has(name))
    .sort((a, b) => a.localeCompare(b));
}
