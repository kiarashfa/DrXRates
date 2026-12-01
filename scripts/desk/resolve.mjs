// Confirm films made it into the generated data, as JSON.
//
//   node scripts/desk/resolve.mjs --ids 1,2,3
//
// Reads data/generated/movies.json (run `npm run data` first) and prints
// { "films": [{ "id", "found", "slug", "title", "year", "rated", "omdb" }] }.
// Errors print { "error": "..." } and exit 1.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function out(obj, code = 0) {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
}

async function main() {
  const i = process.argv.indexOf('--ids');
  const raw = i < 0 ? '' : (process.argv[i + 1] ?? '');
  const ids = raw.split(',').map((s) => s.trim());
  if (!raw || ids.length > 500 || !ids.every((s) => /^[1-9]\d{0,9}$/.test(s))) {
    return out({ error: 'Usage: --ids <id>[,<id>...] (positive integers, at most 500)' }, 1);
  }
  const movies = JSON.parse(await readFile(path.join(ROOT, 'data/generated/movies.json'), 'utf8'));
  const byId = new Map(movies.map((m) => [m.id, m]));
  out({
    films: ids.map(Number).map((id) => {
      const m = byId.get(id);
      return m
        ? {
            id,
            found: true,
            slug: m.slug,
            title: m.title,
            year: m.year,
            rated: !!m.myRating,
            omdb: !!m.omdb,
          }
        : { id, found: false };
    }),
  });
}

main().catch((e) => out({ error: e?.message ?? String(e) }, 1));
