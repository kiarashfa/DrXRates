import site from './site.config.ts';
import { defineE2E } from './standards/config.ts';

export default defineE2E(site, {
  // The QA specs read data/generated and need a root build (CLAUDE.md); CI builds with the Pages
  // path, so it runs the shared standards only.
  ciStandardsOnly: true,
  timeout: 60_000,
});
