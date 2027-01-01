import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import LinkedInJobExtractor from './LinkedInJobExtractor';
import { useJobData } from '../hooks/useJobData';

vi.mock('../hooks/useJobData', () => ({ useJobData: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 1, url: 'https://example.com/' }]),
      get: vi.fn().mockResolvedValue({ id: 1, url: 'https://example.com/' }),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  });
});

it('shows only the refresh button once a job is captured', async () => {
  vi.mocked(useJobData).mockReturnValue({
    jobTitle: 'Analyst',
    company: 'Acme',
    jobDescription: 'Analyze things',
  } as ReturnType<typeof useJobData>);
  const { container } = render(<LinkedInJobExtractor />);
  expect(await screen.findByRole('button', { name: 'Read the job description again' })).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(container).toHaveTextContent(/^Refresh$/);
});

it('still explains what to do when there is no job', async () => {
  vi.mocked(useJobData).mockReturnValue(undefined);
  render(<LinkedInJobExtractor />);
  expect(await screen.findByText('Open a LinkedIn job posting')).toBeInTheDocument();
});
