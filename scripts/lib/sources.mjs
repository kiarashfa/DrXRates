// Dr. X's own data for the build: rated films from data/ratings.json and average
// shot lengths from data/asl.json.
import { readFile } from 'node:fs/promises';
import {
  parseRatings,
  assertValidRatings,
  scoresToObject,
  lineOfRow,
  DEFAULT_HASHTAG,
} from '../../shared/ratings.mjs';
import { computeTotals } from '../../shared/rating-meta.mjs';

export const RATINGS_JSON = 'data/ratings.json';
export const ASL_JSON = 'data/asl.json';

// Rated films in file order, with scores as a { criterionKey: score } object and
// the derived totals. `line` is the row's line in the file, for review messages.
export async function loadRated() {
  const rows = parseRatings(await readFile(RATINGS_JSON, 'utf8'));
  assertValidRatings(rows);
  return rows.map((r, i) => {
    const scores = scoresToObject(r.scores);
    return {
      line: lineOfRow(i),
      title: r.title,
      year: r.year,
      scores,
      ...computeTotals(scores),
      hashtagPrefix: r.hashtag ?? DEFAULT_HASHTAG,
      tmdbId: r.tmdbId,
      skip: r.skip === true,
    };
  });
}

function aslProblem(r) {
  if (r === null || typeof r !== 'object') return 'row must be an object';
  if (typeof r.director !== 'string' || !r.director) return 'director must be a non-empty string';
  if (typeof r.title !== 'string' || !r.title) return 'title must be a non-empty string';
  if (r.year !== null && !Number.isInteger(r.year)) return 'year must be an integer or null';
  if (r.tmdbId !== undefined && !(Number.isSafeInteger(r.tmdbId) && r.tmdbId > 0)) {
    return 'tmdbId must be a positive integer';
  }
  if (typeof r.asl !== 'number' || !(r.asl > 0)) return 'asl must be a positive number';
  if (r.marker !== null && typeof r.marker !== 'string') return 'marker must be a string or null';
  return null;
}

// Average shot length rows, in file order: { director, title, year, tmdbId?, asl, marker }.
// A director's films are listed together; the file holds measured values only. A row
// with `tmdbId` belongs to that film; a row without one is joined by title and year.
export async function loadAsl() {
  const rows = JSON.parse(await readFile(ASL_JSON, 'utf8'));
  if (!Array.isArray(rows)) throw new Error(`${ASL_JSON} must hold a JSON array`);
  rows.forEach((r, i) => {
    const problem = aslProblem(r);
    if (problem) throw new Error(`${ASL_JSON} line ${lineOfRow(i)}: ${problem}`);
  });
  return rows;
}
