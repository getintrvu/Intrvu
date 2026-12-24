/** MV3 service worker. Keeps tabs wired up; all state lives in chrome.storage, never in memory. */
import { MESSAGES, STORAGE_KEYS, isLinkedInJobUrl, tabJobKey, type ExtractedJob } from './constants';

const MIN_PANEL_WIDTH = 300;
const MAX_PANEL_WIDTH = 800;
const MAX_JOB_DESCRIPTION_CHARS = 100_000;

// Keep chrome.storage.local (auth tokens, BYOK keys, resume PDF, cached results) inaccessible to
// content scripts. The panel iframe runs on chrome-extension://<id> (a trusted context).
// Content scripts read/write only their own tab's job data and panel width via messages below.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined);

function isValidExtractedJob(value: unknown): value is ExtractedJob {
  if (!value || typeof value !== 'object') return false;
  const job = value as Record<string, unknown>;
  return (
    typeof job.url === 'string' &&
    job.url.length <= 2000 &&
    typeof job.jobTitle === 'string' &&
    job.jobTitle.length <= 500 &&
    typeof job.company === 'string' &&
    job.company.length <= 500 &&
    typeof job.location === 'string' &&
    job.location.length <= 500 &&
    typeof job.jobDescription === 'string' &&
    job.jobDescription.length <= MAX_JOB_DESCRIPTION_CHARS &&
    typeof job.timestamp === 'number' &&
    Number.isFinite(job.timestamp)
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id && sender.id !== chrome.runtime.id) return false;

  if (message?.action === MESSAGES.getTabId && sender.tab?.id !== undefined) {
    sendResponse({ tabId: sender.tab.id });
    return false;
  }

  if (message?.action === MESSAGES.setJobData) {
    if (sender.tab?.id === undefined || !isValidExtractedJob(message.job)) {
      sendResponse({ ok: false });
      return false;
    }
    const { url, jobTitle, company, location, jobDescription, timestamp } = message.job;
    void chrome.storage.local
      .set({ [tabJobKey(sender.tab.id)]: { url, jobTitle, company, location, jobDescription, timestamp } })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.action === MESSAGES.clearJobData) {
    if (sender.tab?.id === undefined) {
      sendResponse({ ok: false });
      return false;
    }
    void chrome.storage.local
      .remove(tabJobKey(sender.tab.id))
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.action === MESSAGES.getPanelWidth) {
    void chrome.storage.local
      .get(STORAGE_KEYS.panelWidth)
      .then((stored) => sendResponse({ width: stored[STORAGE_KEYS.panelWidth] }))
      .catch(() => sendResponse({ width: undefined }));
    return true;
  }

  if (message?.action === MESSAGES.setPanelWidth) {
    const raw = Number(message.width);
    if (!Number.isFinite(raw)) {
      sendResponse({ ok: false });
      return false;
    }
    const width = Math.max(MIN_PANEL_WIDTH, Math.min(raw, MAX_PANEL_WIDTH));
    void chrome.storage.local
      .set({ [STORAGE_KEYS.panelWidth]: width })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.local.remove(tabJobKey(tabId));
});

const LINKEDIN_TABS = ['https://www.linkedin.com/*', 'https://*.linkedin.com/*'];

async function injectContentScript(tabId: number) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  } catch {
    /* tab closed, discarded, or not injectable */
  }
}

async function notifyTab(tabId: number, action: string) {
  try {
    await chrome.tabs.sendMessage(tabId, { action });
    return true;
  } catch {
    return false; // no content script in this tab yet
  }
}

/** After install/update/restart, open LinkedIn tabs have no content script until we add one. */
async function injectIntoOpenLinkedInTabs() {
  const tabs = await chrome.tabs.query({ url: LINKEDIN_TABS });
  for (const tab of tabs) {
    if (tab.id !== undefined && isLinkedInJobUrl(tab.url) && !(await notifyTab(tab.id, MESSAGES.ping))) {
      await injectContentScript(tab.id);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => void injectIntoOpenLinkedInTabs());
chrome.runtime.onStartup.addListener(() => void injectIntoOpenLinkedInTabs());

// LinkedIn is a single-page app: in-page navigation only shows up here as a URL change.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (typeof changeInfo.url === 'string' && isLinkedInJobUrl(tab.url)) {
    void notifyTab(tabId, MESSAGES.urlChanged).then((ready) => {
      if (!ready) void injectContentScript(tabId);
    });
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  if (!isLinkedInJobUrl(tab.url)) {
    await chrome.tabs.create({ url: 'https://www.linkedin.com/jobs/' });
    return;
  }
  if (!(await notifyTab(tab.id, MESSAGES.togglePanel))) {
    await injectContentScript(tab.id);
    await notifyTab(tab.id, MESSAGES.openPanel);
  }
});
