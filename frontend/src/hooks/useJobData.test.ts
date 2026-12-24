import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useJobData } from './useJobData';
import { panelTabId, tabJobKey } from '../extension/constants';

const { getItem, listeners } = vi.hoisted(() => ({
  getItem: vi.fn(),
  listeners: new Map<string, (value: unknown) => void>(),
}));
vi.mock('../lib/storage', () => ({
  getItem,
  onItemChanged: (key: string, callback: (value: unknown) => void) => {
    listeners.set(key, callback);
    return () => listeners.delete(key);
  },
}));

beforeEach(() => {
  getItem.mockReset();
  listeners.clear();
  window.history.replaceState({}, '', '?tabId=12');
});
afterEach(() => window.history.replaceState({}, '', '/'));

it('reads and watches only the job belonging to the panel tab', async () => {
  const own = { jobDescription: 'Own tab job' };
  getItem.mockResolvedValue(own);
  const { result } = renderHook(() => useJobData());
  await waitFor(() => expect(result.current).toEqual(own));
  expect(getItem).toHaveBeenCalledWith(tabJobKey(12));
  expect(listeners.has(tabJobKey(99))).toBe(false);
  act(() => listeners.get(tabJobKey(99))?.({ jobDescription: 'Other tab' }));
  expect(result.current).toEqual(own);
  act(() => listeners.get(tabJobKey(12))?.(undefined));
  expect(result.current).toBeUndefined();
});

it('does not overwrite a navigation update with an older storage read', async () => {
  let finish!: (value: unknown) => void;
  getItem.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useJobData());
  const current = { jobDescription: 'New job' };
  act(() => listeners.get(tabJobKey(12))?.(current));
  await act(async () => finish({ jobDescription: 'Old job' }));
  expect(result.current).toEqual(current);
});

it('rejects missing and malformed owning tab identifiers', () => {
  for (const search of ['', '?tabId=', '?tabId=-1', '?tabId=1.5', '?tabId=abc']) {
    expect(panelTabId(search)).toBeNull();
  }
  expect(panelTabId('?tabId=0')).toBe(0);
});
