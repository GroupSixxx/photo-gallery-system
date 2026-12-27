import { useForm } from 'react-hook-form';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Input } from '../Input';

it('writes a calendar selection into the registered form field', async () => {
  const user = userEvent.setup();
  const submit = vi.fn();
  function Form() {
    const { register, handleSubmit } = useForm<{ date: string }>({
      defaultValues: { date: '2026-12-15' },
    });
    return (
      <form onSubmit={handleSubmit(submit)}>
        <Input type="date" aria-label="Date" {...register('date')} />
        <button type="submit">Submit</button>
      </form>
    );
  }
  render(<Form />);
  await user.click(screen.getByRole('button', { name: 'Open calendar' }));
  await user.click(screen.getByRole('button', { name: new Date(2026, 11, 20).toLocaleDateString(undefined, { dateStyle: 'full' }) }));
  expect(screen.getByLabelText('Date')).toHaveValue('2026-12-20');
  await user.click(screen.getByRole('button', { name: 'Submit' }));
  expect(submit).toHaveBeenCalledWith({ date: '2026-12-20' }, expect.anything());
});

it('keeps the time when selecting a datetime', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Input type="datetime-local" aria-label="Expiration" defaultValue="2026-12-15T14:30" onChange={onChange} />);
  await user.click(screen.getByRole('button', { name: 'Open calendar' }));
  await user.click(screen.getByRole('button', { name: new Date(2026, 11, 20).toLocaleDateString(undefined, { dateStyle: 'full' }) }));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByLabelText('Expiration')).toHaveValue('2026-12-20T14:30');
  expect(onChange).toHaveBeenCalled();
});
