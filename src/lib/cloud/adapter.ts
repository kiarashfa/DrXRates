// What this app saves to the cloud and how a cloud copy is merged in: the backup (lib/backup.js).
// Loaded on demand with the cloud code.

import { backupData, importBackupData } from '../backup.js';
import { CloudError } from './errors.ts';
import type { CloudAdapter } from './types.ts';

/** The summary is the backup import result: { [section]: { imported, skipped } }. */
export const adapter: CloudAdapter<Record<string, { imported?: number }>> = {
  exportText() {
    return JSON.stringify(backupData());
  },
  importText(text) {
    try {
      return { imported: importBackupData(JSON.parse(text)).sections };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown';
      throw new CloudError('unreadable', { params: { reason } });
    }
  },
};
