import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { mediaApi } from '../api/mediaApi';
import { AuthMediaImage } from '../components/AuthMediaImage';

afterEach(() => vi.restoreAllMocks());

it('retries a failed image load from the placeholder', async () => {
  const user = userEvent.setup();
  vi.spyOn(mediaApi, 'fetchMediaBlob')
    .mockRejectedValueOnce(new Error('Load failed'))
    .mockResolvedValueOnce(new Blob(['image'], { type: 'image/jpeg' }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  render(<AuthMediaImage mediaId="photo" alt="Sunset" allowRetry />);
  await user.click(await screen.findByRole('button', { name: 'Retry image' }));
  expect(await screen.findByRole('img', { name: 'Sunset' })).toHaveAttribute('src', 'blob:photo');
});
