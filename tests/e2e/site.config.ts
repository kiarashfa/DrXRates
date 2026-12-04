import { defineSite } from './standards/site.ts';

// A local build is served from the root; CI builds with the Pages path in BASE_PATH (astro.config.mjs).
export default defineSite({
  name: 'DrXRates',
  dir: 'dist',
  base: process.env['BASE_PATH'] || '/',
  // Film posters come from TMDB and the page credits its logo, which the site loads on purpose (stubbed here).
  allowExternal: [
    /^https:\/\/(image\.tmdb\.org|www\.themoviedb\.org)\//,
    // The frames are hosted by the sibling DrXMedia site.
    /^https:\/\/kiarashfa\.github\.io\/DrXMedia\//,
  ],
});
