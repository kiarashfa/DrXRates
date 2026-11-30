// One-time conversion of the spreadsheets into data/ratings.json and data/asl.json.
//
// Each rated row is resolved with the same matcher and overrides the data build uses,
// so every film keeps the TMDB id it has on the site today, and the id is then pinned
// in the file. Rows the build drops today (duplicates) are left out; a report lists
// every category in data/review/migration-report.md.
//
// Usage: node scripts/migrate-ratings.mjs [--online] [--force]
//   --online  allow TMDB searches that are not cached yet (default: cache only)
//   --force   overwrite existing data/ratings.json and data/asl.json
import 'dotenv/config';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseRatings as parseRatingsXlsx, parseAsl as parseAslXlsx } from './lib/excel.mjs';
import { matchMovie } from './lib/match.mjs';
import { RATINGS_JSON, ASL_JSON, RATINGS_XLSX, ASL_XLSX } from './lib/sources.mjs';
import { ALL_KEYS } from '../shared/rating-meta.mjs';
import {
  parseRatings,
  serializeRatings,
  validateRatings,
  rowIds,
  lineOfRow,
  DEFAULT_HASHTAG,
} from '../shared/ratings.mjs';

const offline = !process.argv.includes('--online');
const force = process.argv.includes('--force');
const REPORT = path.resolve('data/review/migration-report.md');

const fail = (msg) => {
  console.error(`migrate-ratings: ${msg}`);
  process.exit(1);
};

// ASL rows in the same one-row-per-line layout as ratings.json.
function serializeAsl(rows) {
  const lines = rows.map((r) =>
    JSON.stringify({
      director: r.director,
      title: r.title,
      year: r.year,
      asl: r.asl,
      marker: r.marker ?? null,
    }),
  );
  return lines.length ? `[\n${lines.join(',\n')}\n]\n` : '[\n]\n';
}

async function main() {
  if (!force && (existsSync(RATINGS_JSON) || existsSync(ASL_JSON))) {
    fail(`${RATINGS_JSON} or ${ASL_JSON} already exists; pass --force to overwrite`);
  }

  const overridesRaw = JSON.parse(await readFile('data/overrides.json', 'utf8'));
  const overrides = Object.fromEntries(
    Object.entries(overridesRaw).filter(([k]) => k !== '_readme'),
  );
  const [{ movies, warnings }, { rows: aslRows, skipped: aslSkipped }] = await Promise.all([
    parseRatingsXlsx(RATINGS_XLSX),
    parseAslXlsx(ASL_XLSX),
  ]);

  // Same order of operations as the build: match in parallel, record in sheet order.
  const matches = await Promise.all(movies.map((m) => matchMovie(m, { overrides, offline })));

  const cat = {
    exact: [],
    override: [],
    overrideArray: [],
    skip: [],
    loose: [],
    ambiguous: [],
    unmatched: [],
    duplicateRows: warnings.filter((w) => w.kind === 'duplicate'),
    duplicateIds: [],
  };
  const owner = new Map(); // tmdbId -> sheet row that claimed it first
  const out = [];

  movies.forEach((m, i) => {
    const res = matches[i];
    const scores = ALL_KEYS.map((k) => m.scores[k.key]);
    const row = { title: m.title, year: m.year, scores };
    if (m.hashtagPrefix && m.hashtagPrefix !== DEFAULT_HASHTAG) row.hashtag = m.hashtagPrefix;
    const key = `${m.title}|${m.year}`;

    if (res.status === 'override' && res.id == null) {
      row.skip = true;
      cat.skip.push(m);
      out.push(row);
      return;
    }
    if (res.id == null) {
      // Kept without a pin: the build matches it by title, as it does today.
      cat.unmatched.push({ m, res });
      out.push(row);
      return;
    }
    const ids = res.ids ?? [res.id];
    const taken = ids.filter((id) => owner.has(id));
    if (taken.length === ids.length) {
      // The build keeps the first row for a TMDB id; this row never reaches the site.
      cat.duplicateIds.push({ m, id: ids[0], first: owner.get(ids[0]) });
      return;
    }
    if (taken.length) {
      fail(`row ${m.excelRow} "${key}": some of its ids (${taken}) belong to earlier rows`);
    }
    ids.forEach((id) => owner.set(id, m));
    row.tmdbId = ids.length > 1 ? ids : ids[0];

    if (res.status === 'override') (ids.length > 1 ? cat.overrideArray : cat.override).push(m);
    else if (res.status === 'exact') cat.exact.push(m);
    else if (res.status === 'loose') cat.loose.push({ m, res });
    else if (res.status === 'ambiguous') cat.ambiguous.push({ m, res });
    else fail(`row ${m.excelRow}: unexpected match status ${res.status}`);
    out.push(row);
  });

  const problems = validateRatings(out);
  if (problems.length) {
    fail(`generated rows are invalid:\n${problems.map((p) => `  ${p.message}`).join('\n')}`);
  }
  const ratingsText = serializeRatings(out);
  const aslText = serializeAsl(aslRows);

  // Read back what will be written and check it reproduces itself exactly.
  const reparsed = parseRatings(ratingsText);
  if (serializeRatings(reparsed) !== ratingsText) fail('ratings.json does not round-trip');
  if (serializeAsl(JSON.parse(aslText)) !== aslText) fail('asl.json does not round-trip');

  await writeFile(RATINGS_JSON, ratingsText, 'utf8');
  await writeFile(ASL_JSON, aslText, 'utf8');

  // Titles that are easy to damage on the way through a spreadsheet or JSON.
  const special = out
    .map((r, i) => ({ r, line: lineOfRow(i) }))
    .filter(({ r }) => /^\d{1,2}:\d{2}$/.test(r.title) || /[|"\\]/.test(r.title));

  const fmtChosen = (res) =>
    res.review?.chosen
      ? `TMDB "${res.review.chosen.title}" (${res.review.chosen.year}, id ${res.review.chosen.id})`
      : '';
  const md = [
    '# Ratings migration report',
    '',
    `Source: ${RATINGS_XLSX} (${movies.length + cat.duplicateRows.length} rated rows) and ${ASL_XLSX}.`,
    `Matching: ${offline ? 'cache only' : 'cache plus network'}, same matcher and overrides as the data build.`,
    '',
    '## Counts',
    '',
    `| Category | Rows |`,
    `| --- | --- |`,
    `| Pinned, exact match | ${cat.exact.length} |`,
    `| Pinned from an override | ${cat.override.length} |`,
    `| Pinned to several ids (override array) | ${cat.overrideArray.length} |`,
    `| Pinned from a loose match | ${cat.loose.length} |`,
    `| Pinned from an ambiguous match | ${cat.ambiguous.length} |`,
    `| Skipped (override "skip") | ${cat.skip.length} |`,
    `| Unmatched (kept without an id) | ${cat.unmatched.length} |`,
    `| Dropped: same title and year as an earlier row | ${cat.duplicateRows.length} |`,
    `| Dropped: same TMDB film as an earlier row | ${cat.duplicateIds.length} |`,
    `| **Rows written to ${RATINGS_JSON}** | **${out.length}** |`,
    `| ASL rows written to ${ASL_JSON} (placeholder rows dropped: ${aslSkipped.length}) | ${aslRows.length} |`,
    '',
    '## Dropped duplicates',
    '',
    ...(cat.duplicateRows.length + cat.duplicateIds.length
      ? [
          ...cat.duplicateRows.map((w) => `- sheet row ${w.row} **${w.title}**: ${w.detail}`),
          ...cat.duplicateIds.map(
            ({ m, id, first }) =>
              `- sheet row ${m.excelRow} **${m.title}** (${m.year}) resolves to TMDB ${id}, already used by row ${first.excelRow} "${first.title}" (${first.year}); kept the first`,
          ),
        ]
      : ['_none_']),
    '',
    '## Override arrays',
    '',
    ...(cat.overrideArray.length
      ? cat.overrideArray.map(
          (m) => `- **${m.title}** (${m.year}): ${overrides[`${m.title}|${m.year}`].join(', ')}`,
        )
      : ['_none_']),
    '',
    '## Ambiguous matches (pinned to the pick the build uses today; verify)',
    '',
    ...(cat.ambiguous.length
      ? cat.ambiguous.map(
          ({ m, res }) => `- **${m.title}** (${m.year}) → ${fmtChosen(res)}: ${res.review.reason}`,
        )
      : ['_none_']),
    '',
    '## Unmatched rows',
    '',
    ...(cat.unmatched.length
      ? cat.unmatched.map(
          ({ m, res }) => `- **${m.title}** (${m.year}): ${res.review?.reason ?? ''}`,
        )
      : ['_none_']),
    '',
    '## Loose matches (pinned to the pick the build uses today; skim)',
    '',
    ...(cat.loose.length
      ? cat.loose.map(
          ({ m, res }) => `- **${m.title}** (${m.year}) → ${fmtChosen(res)}: ${res.review.reason}`,
        )
      : ['_none_']),
    '',
    '## Special titles checked',
    '',
    ...(special.length
      ? special.map(
          ({ r, line }) => `- line ${line}: ${JSON.stringify(r.title)} (${r.year}) kept as text`,
        )
      : ['_none_']),
    `- titles containing "|": ${out.filter((r) => r.title.includes('|')).length}`,
    '',
  ];
  await mkdir(path.dirname(REPORT), { recursive: true });
  await writeFile(REPORT, md.join('\n'), 'utf8');

  console.log(
    [
      `Wrote ${RATINGS_JSON} (${out.length} rows) and ${ASL_JSON} (${aslRows.length} rows).`,
      `  exact ${cat.exact.length}, override ${cat.override.length}, array ${cat.overrideArray.length}, loose ${cat.loose.length}, ambiguous ${cat.ambiguous.length}, skip ${cat.skip.length}, unmatched ${cat.unmatched.length}`,
      `  dropped duplicates: ${cat.duplicateRows.length} same title+year, ${cat.duplicateIds.length} same TMDB film`,
      `  ids pinned: ${out.reduce((n, r) => n + rowIds(r).length, 0)}`,
      `  report: ${path.relative(process.cwd(), REPORT)}`,
    ].join('\n'),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
