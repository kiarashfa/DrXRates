// Where the build reads Dr. X's data: data/ratings.json and data/asl.json when they
// exist, otherwise the spreadsheets. `fromExcel` forces the spreadsheets, so both
// paths can be built and compared. Each loader returns the same row shape as the
// spreadsheet parser, so the rest of the build is unchanged.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseRatings as parseRatingsXlsx, parseAsl as parseAslXlsx } from './excel.mjs';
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
export const RATINGS_XLSX = 'Rating_DB.xlsx';
export const ASL_XLSX = 'ASL_DB.xlsx';

// Rated films. Rows from ratings.json carry `tmdbId` / `skip`; `excelRow` holds the
// file line so review entries can point at the row.
export async function loadRated({ fromExcel = false } = {}) {
  if (fromExcel || !existsSync(RATINGS_JSON)) {
    const { movies, warnings } = await parseRatingsXlsx(RATINGS_XLSX);
    return { source: RATINGS_XLSX, movies, warnings };
  }
  const rows = parseRatings(await readFile(RATINGS_JSON, 'utf8'));
  assertValidRatings(rows);
  const movies = rows.map((r, i) => {
    const scores = scoresToObject(r.scores);
    return {
      excelRow: lineOfRow(i),
      title: r.title,
      year: r.year,
      scores,
      ...computeTotals(scores),
      hashtagPrefix: r.hashtag ?? DEFAULT_HASHTAG,
      tmdbId: r.tmdbId,
      skip: r.skip === true,
    };
  });
  return { source: RATINGS_JSON, movies, warnings: [] };
}

function aslProblem(r) {
  if (r === null || typeof r !== 'object') return 'row must be an object';
  if (typeof r.director !== 'string' || !r.director) return 'director must be a non-empty string';
  if (typeof r.title !== 'string' || !r.title) return 'title must be a non-empty string';
  if (r.year !== null && !Number.isInteger(r.year)) return 'year must be an integer or null';
  if (typeof r.asl !== 'number' || !(r.asl > 0)) return 'asl must be a positive number';
  if (r.marker !== null && typeof r.marker !== 'string') return 'marker must be a string or null';
  return null;
}

// Average shot length rows, in sheet order: { director, title, year, asl, marker }.
// ASL_JSON holds only valid rows; the sheet's placeholder rows were dropped from it.
export async function loadAsl({ fromExcel = false } = {}) {
  if (fromExcel || !existsSync(ASL_JSON)) {
    const { rows, skipped } = await parseAslXlsx(ASL_XLSX);
    return { source: ASL_XLSX, rows, skipped };
  }
  const rows = JSON.parse(await readFile(ASL_JSON, 'utf8'));
  if (!Array.isArray(rows)) throw new Error(`${ASL_JSON} must hold a JSON array`);
  rows.forEach((r, i) => {
    const problem = aslProblem(r);
    if (problem) throw new Error(`${ASL_JSON} line ${lineOfRow(i)}: ${problem}`);
  });
  return { source: ASL_JSON, rows, skipped: [] };
}
