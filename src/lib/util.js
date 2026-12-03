import meta from '../../data/generated/meta.json';
import { STILLS_SITE, stillPath } from '../../shared/stills.mjs';

export const SITE_TITLE = 'Dr. X Rates';
export const SITE_TAGLINE = 'A personal archive of film, rated in ten parts';
export const SITE_AUTHOR = 'Kiarash Farajzadehahary';
export const REPO_URL = 'https://github.com/kiarashfa/DrXRates';

// Theme chrome colors: each is that theme's --bg token in global.css. Used for
// <meta name="theme-color"> and the web manifest; keep in sync with the CSS.
export const THEME_BG = { light: '#f4efe4', dark: '#0f0e0c', matrix: '#020906' };

// TMDB image base comes from their /configuration endpoint at data-build time
// (meta.imageBase); this is the ONLY place URLs get assembled from it. The JSON
// data stores relative TMDB file paths, with one exception: OMDb-fallback
// posters (films TMDB has no artwork for) are stored as full URLs and passed
// through untouched below.
const IMG_BASE = meta.imageBase || 'https://image.tmdb.org/t/p/';

// "just now", "4 min ago", "3 h ago", "yesterday", "12 Oct".
export function ago(iso, now = Date.now()) {
  if (!iso) return '';
  const min = Math.round((now - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  if (min < 48 * 60) return 'yesterday';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function withBase(path) {
  const b = import.meta.env.BASE_URL || '/';
  return (b.endsWith('/') ? b.slice(0, -1) : b) + path;
}

export function tmdbImg(path, size = 'w342') {
  if (!path) return null;
  if (path.startsWith('http')) return path; // OMDb-fallback poster: already a full URL
  return `${IMG_BASE}${size}${path}`;
}

// Still frame URLs (see shared/stills.mjs); the only place they are assembled.
// PUBLIC_STILLS_BASE points a local build at a local copy of DrXMedia.
const STILLS_BASE = import.meta.env.PUBLIC_STILLS_BASE || STILLS_SITE;
export function stillUrl(id, frame, size = 'full') {
  return STILLS_BASE + stillPath(id, frame, size);
}

// Delegates to the one shared score formatter (see shared/rating-meta.mjs).
export { fmtScore as fmt1 } from '../../shared/rating-meta.mjs';

export function fmtRuntime(min) {
  if (!min) return null;
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}
