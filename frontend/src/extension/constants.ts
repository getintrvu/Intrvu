/** Shared between the content script, background worker, and the panel UI. */

export const STORAGE_KEYS = {
  jobData: 'currentJobData',
  jobExtractedAt: 'lastExtracted',
  panelWidth: 'intrvu_panel_width',
  resume: 'intrvufit_resume',
  analysisCache: 'intrvufit_analysis_cache',
  byok: 'intrvufit_byok',
} as const;

/** chrome.runtime / chrome.tabs messages. */
export const MESSAGES = {
  ping: 'PING_CONTENT_SCRIPT',
  getJobDetails: 'getJobDetails',
  extractNow: 'extractNow',
  togglePanel: 'TOGGLE_PANEL',
  openPanel: 'OPEN_PANEL',
  urlChanged: 'URL_CHANGED',
  getTabId: 'GET_PANEL_TAB_ID',
  setJobData: 'SET_TAB_JOB_DATA',
  clearJobData: 'CLEAR_TAB_JOB_DATA',
  getPanelWidth: 'GET_PANEL_WIDTH',
  setPanelWidth: 'SET_PANEL_WIDTH',
} as const;

export const tabJobKey = (tabId: number) => `${STORAGE_KEYS.jobData}:${tabId}`;

/** The iframe is bound to its owning tab, even while another tab is active. */
export function panelTabId(search = window.location.search): number | null {
  const value = new URLSearchParams(search).get('tabId');
  if (value === null || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** Posted by the panel iframe to its parent page. */
export const FRAME_MESSAGES = {
  closePanel: 'INTRVU_CLOSE_PANEL',
} as const;

export const MIN_DESCRIPTION_CHARS = 120;

const JOB_URL = /linkedin\.com\/(jobs\/|company\/[^/]+\/jobs(\/|$))/i;

export function isLinkedInJobUrl(url: string | undefined | null): boolean {
  return !!url && JOB_URL.test(url);
}

const JOB_POSTING_URL = /linkedin\.com\/jobs\/view\/\d+/i;

/** A single job posting page. Listing pages (search, collections, the jobs home) are not postings. */
export function isJobPostingUrl(url: string | undefined | null): boolean {
  return !!url && JOB_POSTING_URL.test(url);
}

export interface ExtractedJob {
  url: string;
  jobTitle: string;
  company: string;
  location: string;
  jobDescription: string;
  timestamp: number;
}
