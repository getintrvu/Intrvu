/**
 * Content script for LinkedIn job pages: extracts the job posting, shows the launcher button,
 * and hosts the side panel. Bundled to a single classic script (see scripts/build-scripts.mjs).
 */
import { ExtractedJob, MESSAGES, isJobPostingUrl, isLinkedInJobUrl } from './constants';
import { expandJobDescription, extractJob } from './jobExtractor';
import { Launcher } from './launcher';
import { SidePanel } from './panel';

declare global {
  interface Window {
    __INTRVU_LOADED__?: boolean;
  }
}

const DEBOUNCE_MS = 500;
const STALE_WINDOW_MS = 6000;

async function main() {
  let tabId: number;
  try {
    const response = await chrome.runtime.sendMessage({ action: MESSAGES.getTabId });
    if (!Number.isSafeInteger(response?.tabId) || response.tabId < 0) throw new Error('Missing owning tab');
    tabId = response.tabId;
  } catch {
    window.__INTRVU_LOADED__ = false;
    return;
  }
  await chrome.runtime.sendMessage({ action: MESSAGES.clearJobData }).catch(() => undefined);

  let lastKey = '';
  // After in-page navigation LinkedIn keeps showing the previous job for a moment. Ignore a result
  // identical to the previous job until this deadline, so the old description is not re-captured.
  let staleKey = '';
  let staleUntil = 0;
  let current: ExtractedJob | null = null;
  let debounce: number | undefined;

  const launcher = new Launcher(() => panel.toggle());
  const panel = new SidePanel(
    (visible) => launcher.setPanelVisible(visible),
    (offset) => launcher.setOffset(offset),
    tabId,
  );

  const onJobPage = () => isLinkedInJobUrl(location.href);

  function publish(job: ExtractedJob) {
    current = job;
    chrome.runtime
      .sendMessage({ action: MESSAGES.setJobData, job })
      .catch(() => undefined);
  }

  function clearJob() {
    lastKey = '';
    current = null;
    chrome.runtime.sendMessage({ action: MESSAGES.clearJobData }).catch(() => undefined);
  }

  /** One extraction pass. Returns true when a job is available. */
  function extractOnce(): boolean {
    if (!onJobPage()) return false;
    const job = extractJob(document);
    if (!job) return false;
    const key = `${job.jobTitle}|${job.company}|${job.jobDescription}`;
    if (key === staleKey && Date.now() < staleUntil) return false;
    if (key !== lastKey) {
      lastKey = key;
      publish(job);
    }
    return true;
  }

  async function extractWithRetry(attempts: number, delayMs: number): Promise<boolean> {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      expandJobDescription(document);
      if (extractOnce()) return true;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return false;
  }

  /** Open the panel by itself only on a specific posting, never on listing pages (search,
   * collections, jobs home). There the launcher button is still available to open it manually. */
  function autoOpenIfPosting() {
    if (isJobPostingUrl(location.href)) void panel.open({ auto: true });
  }

  function scheduleExtract() {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(extractOnce, DEBOUNCE_MS);
  }

  function handleNavigation() {
    staleKey = lastKey;
    staleUntil = Date.now() + STALE_WINDOW_MS;
    clearJob();
    launcher.setActive(onJobPage());
    if (onJobPage()) {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => void extractWithRetry(8, 350), DEBOUNCE_MS);
      autoOpenIfPosting();
    } else {
      panel.close();
    }
  }

  // LinkedIn lazy-renders the description, so watch the DOM and re-extract (debounced).
  new MutationObserver(scheduleExtract).observe(document.body, { childList: true, subtree: true });

  const handleMessage = async (message: { action?: string; type?: string }) => {
    switch (message?.action ?? message?.type) {
      case MESSAGES.ping:
        return { success: true, ready: true };
      case MESSAGES.getJobDetails:
        if (!current) await extractWithRetry(6, 350);
        return { success: true, data: current };
      case MESSAGES.extractNow:
        await extractWithRetry(6, 350);
        return { success: true, data: current };
      case MESSAGES.togglePanel:
        if (panel.isVisible) panel.close(true);
        else await panel.open();
        return { success: true, visible: panel.isVisible };
      case MESSAGES.openPanel:
        await panel.open();
        return { success: true };
      case MESSAGES.urlChanged:
        handleNavigation();
        return { success: true };
      default:
        return { success: false };
    }
  };

  // Initial state for the page we were injected into.
  launcher.setActive(onJobPage());
  if (onJobPage()) {
    extractOnce();
    for (const delay of [900, 2200, 4000]) setTimeout(() => void extractWithRetry(3, 400), delay);
    autoOpenIfPosting();
  }
  return handleMessage;
}

// Install the listener before asynchronous initialization, so the first toolbar click cannot
// arrive between script injection and the owning-tab lookup completing.
if (!window.__INTRVU_LOADED__) {
  window.__INTRVU_LOADED__ = true;
  const ready = main();
  const listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (message, _sender, sendResponse) => {
    if (message?.action === MESSAGES.getTabId) return false;
    void ready.then(async (handle) => {
      sendResponse(handle ? await handle(message) : { success: false });
    }).catch(() => sendResponse({ success: false }));
    return true;
  };
  chrome.runtime.onMessage.addListener(listener);
  void ready.then((handle) => {
    if (!handle) {
      chrome.runtime.onMessage.removeListener(listener);
      window.__INTRVU_LOADED__ = false;
    }
  }).catch(() => {
    chrome.runtime.onMessage.removeListener(listener);
    window.__INTRVU_LOADED__ = false;
  });
}
