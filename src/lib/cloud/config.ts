// Cloud save settings of this app. The cloud code itself is shared (types.ts, engine.ts, ...).
// Keep this file small: pages that only show the dot import it. Never rename the file or the
// keys: visitors who connected a cloud already have saves and settings under these names.

import { CHANGED_EVENT, CHANGED_KEY, changedAt } from '../store.js';
import { withBase } from '../util.js';
import type { CloudConfig } from './types.ts';

export const cloudConfig: CloudConfig = {
  fileName: 'cinema-ledger-save.json',
  keys: { cloud: 'cinema.cloud.v1', changed: CHANGED_KEY, pkce: 'cinema.cloud.pkce' },
  events: { cloud: 'cinema:cloud', changed: CHANGED_EVENT },
  googleClientId: import.meta.env.PUBLIC_GOOGLE_CLIENT_ID || '',
  dropboxAppKey: import.meta.env.PUBLIC_DROPBOX_APP_KEY || '',
  redirectUri: () => new URL(withBase('/user/'), location.origin).href,
  // store.js stamps this number when a saved key changes.
  changedAt,
};
