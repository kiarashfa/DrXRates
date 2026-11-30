// Dr. X's ratings file, data/ratings.json: the canonical list of rated films.
//
// Format: a JSON array with one film per line, no indentation, LF line endings and a
// final newline. Keys always appear in ROW_KEYS order, so the file is byte-for-byte
// reproducible and diffs show one line per changed film. Row order is meaningful
// (new films are appended) and is never sorted.
//
//   {"title":"Goal 1","year":2005,"tmdbId":9763,"scores":[4,4,4,4,2,5,5,5,5,5]}
//
// title    the display title (may differ from TMDB's)
// year     the display year (may differ from TMDB's)
// tmdbId   TMDB movie id, or an array of ids for a film TMDB splits into parts (the
//          same scores go to every part); optional, a row without it is matched by title
// skip     true keeps the row on record but leaves it off the site
// hashtag  hashtag prefix, only when it differs from DEFAULT_HASHTAG
// scores   ten integers 0 to 5: CONTENT_KEYS then FORM_KEYS (shared/rating-meta.mjs)
// ratedAt  YYYY-MM-DD, set on films added after the file was introduced
//
// Averages and totals are never stored: computeTotals derives them.

import { ALL_KEYS } from './rating-meta.mjs';

export const DEFAULT_HASHTAG = '#DrX_';
export const ROW_KEYS = ['title', 'year', 'tmdbId', 'skip', 'hashtag', 'scores', 'ratedAt'];
export const MIN_YEAR = 1880;
export const MAX_YEAR = 2100;
const MAX_TITLE = 300;

/** The first line of the file holds "[", so row i sits on line i + 2. */
export const lineOfRow = (index) => index + 2;

export class RatingsError extends Error {
  /**
   * @param {string} message
   * @param {{ index: number, line: number, message: string }[]} [problems]
   */
  constructor(message, problems = []) {
    super(message);
    this.name = 'RatingsError';
    this.problems = problems;
  }
}

/**
 * Parse the file text. Throws on invalid JSON or a non-array; call validateRatings
 * for the row rules.
 * @param {string} text
 * @returns {object[]}
 */
export function parseRatings(text) {
  let rows;
  try {
    rows = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new RatingsError(`ratings.json is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(rows)) throw new RatingsError('ratings.json must hold a JSON array');
  return rows;
}

/** All TMDB ids of a row (none, one, or the parts of a split film). */
export function rowIds(row) {
  if (row.tmdbId == null) return [];
  return Array.isArray(row.tmdbId) ? row.tmdbId : [row.tmdbId];
}

/**
 * The scores array as the { criterionKey: score } object used across the site.
 * @param {number[]} scores
 */
export function scoresToObject(scores) {
  return Object.fromEntries(ALL_KEYS.map((k, i) => [k.key, scores[i]]));
}

const isId = (v) => Number.isSafeInteger(v) && v > 0;

function isRealDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Check every row. Returns a list of problems (empty when the file is valid).
 * Duplicates (same TMDB id, or same title and year) count as problems among rows
 * that are not skipped.
 * @param {unknown[]} rows
 * @returns {{ index: number, line: number, message: string }[]}
 */
export function validateRatings(rows) {
  const problems = [];
  const add = (index, message) => problems.push({ index, line: lineOfRow(index), message });
  if (!Array.isArray(rows)) return [{ index: -1, line: 1, message: 'not an array' }];

  const byId = new Map();
  const byTitleYear = new Map();
  rows.forEach((row, i) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      add(i, 'row must be an object');
      return;
    }
    for (const k of Object.keys(row)) {
      if (!ROW_KEYS.includes(k)) add(i, `unknown key "${k}"`);
    }
    const { title, year, tmdbId, skip, hashtag, scores, ratedAt } = row;

    if (typeof title !== 'string' || title.trim() === '')
      add(i, 'title must be a non-empty string');
    else if (title !== title.trim()) add(i, 'title has leading or trailing spaces');
    else if (title.length > MAX_TITLE) add(i, `title is longer than ${MAX_TITLE} characters`);
    else if ([...title].some((c) => c.charCodeAt(0) < 0x20)) add(i, 'title has control characters');

    if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      add(i, `year must be an integer from ${MIN_YEAR} to ${MAX_YEAR}`);
    }

    if (tmdbId !== undefined) {
      if (Array.isArray(tmdbId)) {
        if (tmdbId.length < 2 || !tmdbId.every(isId) || new Set(tmdbId).size !== tmdbId.length) {
          add(i, 'tmdbId array must hold two or more distinct positive integers');
        }
      } else if (!isId(tmdbId)) {
        add(i, 'tmdbId must be a positive integer or an array of them');
      }
    }

    if (skip !== undefined && skip !== true) add(i, 'skip must be true or absent');

    if (hashtag !== undefined) {
      if (typeof hashtag !== 'string' || !/^#\S{1,40}$/.test(hashtag)) {
        add(i, 'hashtag must be "#" followed by 1 to 40 non-space characters');
      } else if (hashtag === DEFAULT_HASHTAG) {
        add(i, `hashtag equals the default ${DEFAULT_HASHTAG}; omit it`);
      }
    }

    if (
      !Array.isArray(scores) ||
      scores.length !== ALL_KEYS.length ||
      !scores.every((s) => Number.isInteger(s) && s >= 0 && s <= 5)
    ) {
      add(i, `scores must be ${ALL_KEYS.length} integers from 0 to 5`);
    }

    if (ratedAt !== undefined && !isRealDate(ratedAt)) add(i, 'ratedAt must be a YYYY-MM-DD date');

    if (skip === true) return;
    for (const id of Array.isArray(tmdbId) ? tmdbId : tmdbId === undefined ? [] : [tmdbId]) {
      if (!isId(id)) continue;
      if (byId.has(id)) add(i, `tmdbId ${id} is already used on line ${lineOfRow(byId.get(id))}`);
      else byId.set(id, i);
    }
    if (typeof title === 'string' && Number.isInteger(year)) {
      const key = `${title.toLowerCase()}|${year}`;
      if (byTitleYear.has(key)) {
        add(i, `same title and year as line ${lineOfRow(byTitleYear.get(key))}`);
      } else byTitleYear.set(key, i);
    }
  });
  return problems;
}

/**
 * Throw a RatingsError listing the first problems, if any.
 * @param {unknown[]} rows
 */
export function assertValidRatings(rows) {
  const problems = validateRatings(rows);
  if (problems.length) {
    const head = problems
      .slice(0, 10)
      .map((p) => `  line ${p.line}: ${p.message}`)
      .join('\n');
    const more = problems.length > 10 ? `\n  ...and ${problems.length - 10} more` : '';
    throw new RatingsError(
      `ratings.json has ${problems.length} problem(s):\n${head}${more}`,
      problems,
    );
  }
}

/** A row with its keys in ROW_KEYS order and optional keys left out when unset. */
function canonicalRow(row) {
  const out = {};
  for (const k of ROW_KEYS) {
    const v = row[k];
    if (v === undefined || v === null) continue;
    if (k === 'skip' && v !== true) continue;
    if (k === 'hashtag' && v === DEFAULT_HASHTAG) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Write the rows in the one-film-per-line format. Validates first and throws on any
 * problem, so an invalid file is never produced.
 * @param {object[]} rows
 * @returns {string}
 */
export function serializeRatings(rows) {
  const canonical = rows.map(canonicalRow);
  assertValidRatings(canonical);
  if (canonical.length === 0) return '[\n]\n';
  return `[\n${canonical.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;
}
