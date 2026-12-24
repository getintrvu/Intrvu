import { useEffect, useState } from 'react';
import { STORAGE_KEYS, panelTabId, tabJobKey } from '../extension/constants';
import { getItem, onItemChanged } from '../lib/storage';
import type { JobData } from '../types/JobData';

/** The job posting currently extracted from the LinkedIn page (kept up to date by the content script). */
export function useJobData(): JobData | undefined {
  const [job, setJob] = useState<JobData | undefined>();

  useEffect(() => {
    let active = true;
    const tabId = panelTabId();
    // Only the standalone development UI uses the legacy unscoped key.
    if (tabId === null && window.location.protocol === 'chrome-extension:') return;
    const key = tabId === null ? STORAGE_KEYS.jobData : tabJobKey(tabId);
    let changed = false;
    const unsubscribe = onItemChanged<JobData>(key, (value) => {
      changed = true;
      if (active) setJob(value);
    });
    getItem<JobData>(key).then((stored) => {
      if (active && !changed) setJob(stored);
    }).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return job;
}
