// One film from TMDB (and its OMDb ratings) through the cached clients, as JSON.
//
//   node scripts/desk/lookup.mjs --tmdb <id> [--offline]
//
// Prints one JSON object on stdout. Errors print { "error": "..." } and exit 1.
// TMDB details cost no request when cached; OMDb costs one request for a film not
// cached yet and none otherwise. An OMDb quota or key problem is reported in
// omdb.status, not as a failure. --offline answers from the cache only.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function out(obj, code = 0) {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? '');
}

async function main() {
  const raw = arg('--tmdb');
  if (!/^[1-9]\d{0,9}$/.test(raw ?? '')) return out({ error: 'Usage: --tmdb <positive id>' }, 1);
  const id = Number(raw);
  const offline = process.argv.includes('--offline');

  // The cached clients resolve their cache folders from the working directory.
  process.chdir(ROOT);
  dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });
  const lib = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
  const { movieDetails, fetchStats } = await lib('scripts/lib/tmdb.mjs');
  const { omdbByImdbId, omdbHasCached, omdbLimitHit } = await lib('scripts/lib/omdb.mjs');
  const { movieSlug } = await lib('shared/slug.mjs');

  const d = await movieDetails(id, { offline });
  if (!d) return out({ error: `TMDB details for ${id} are not cached (offline)` }, 1);
  if (d.__notFound) return out({ error: `TMDB has no film with id ${id}` }, 1);

  const year = d.release_date ? Number(d.release_date.slice(0, 4)) : null;
  const imdbId = d.external_ids?.imdb_id ?? d.imdb_id ?? null;
  let omdb;
  if (!process.env.OMDB_API_KEY) omdb = { status: 'nokey', ratings: null };
  else if (!imdbId) omdb = { status: 'noimdb', ratings: null };
  else {
    const cached = omdbHasCached(imdbId);
    const r = await omdbByImdbId(imdbId, { offline });
    const status = omdbLimitHit()
      ? 'limit'
      : cached
        ? 'cached'
        : r.fetched
          ? 'fetched'
          : offline
            ? 'notcached'
            : 'error';
    omdb = { status, ratings: r.ratings };
  }

  const stats = fetchStats();
  out({
    tmdbId: id,
    title: d.title,
    originalTitle: d.original_title && d.original_title !== d.title ? d.original_title : null,
    year,
    releaseDate: d.release_date || null,
    imdbId,
    poster: d.poster_path ?? null,
    backdrop: d.backdrop_path ?? null,
    runtime: d.runtime || null,
    genres: (d.genres ?? []).map((g) => g.name),
    directors: (d.credits?.crew ?? [])
      .filter((c) => c.job === 'Director')
      .map((c) => ({ id: c.id, name: c.name })),
    cast: (d.credits?.cast ?? []).slice(0, 5).map((c) => c.name),
    overview: d.overview || null,
    tmdbRating: d.vote_count
      ? { score: Math.round(d.vote_average * 10) / 10, votes: d.vote_count }
      : null,
    omdb,
    slug: movieSlug(d.title, year, id),
    network: { tmdb: stats.network, omdb: omdb.status === 'fetched' ? 1 : 0 },
  });
}

main().catch((e) => out({ error: e?.message ?? String(e) }, 1));
