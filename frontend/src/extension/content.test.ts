import { afterEach, expect, it, vi } from 'vitest';
import { MESSAGES } from './constants';

const { open, extractJob } = vi.hoisted(() => ({ open: vi.fn(), extractJob: vi.fn() }));
vi.mock('./panel', () => ({ SidePanel: class {
  isVisible = false;
  open = open;
  close = vi.fn();
  toggle = vi.fn();
} }));
vi.mock('./launcher', () => ({ Launcher: class {
  setActive = vi.fn();
  setPanelVisible = vi.fn();
  setOffset = vi.fn();
} }));
vi.mock('./jobExtractor', () => ({ extractJob, expandJobDescription: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.__INTRVU_LOADED__;
});

it('accepts the first toolbar message while the owning-tab lookup is still pending', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  open.mockResolvedValue(undefined);
  extractJob.mockReturnValue(null);
  let resolveTab!: (value: { tabId: number }) => void;
  const lookup = new Promise((resolve) => { resolveTab = resolve; });
  const addListener = vi.fn();
  const sendMessage = vi.fn((message: { action?: string }) => {
    if (message.action === MESSAGES.getTabId) return lookup;
    return Promise.resolve({ ok: true });
  });
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, onMessage: { addListener, removeListener: vi.fn() } },
  });
  // Avoid leaving an observer attached to the shared jsdom document after the test.
  vi.stubGlobal('MutationObserver', class { observe() {} });
  await import('./content');
  expect(addListener).toHaveBeenCalledTimes(1);
  const respond = vi.fn();
  const listener = addListener.mock.calls[0][0];
  expect(listener({ action: MESSAGES.openPanel }, {}, respond)).toBe(true);
  expect(respond).not.toHaveBeenCalled();
  resolveTab({ tabId: 42 });
  await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ success: true }));
  expect(sendMessage).toHaveBeenCalledWith({ action: MESSAGES.clearJobData });
  expect(open).toHaveBeenCalled();
});
