import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { ItemSummary } from '../api/types';
import { AnswerView } from '../components/AnswerView';
import { CaptureForm } from '../components/CaptureForm';
import { Highlight } from '../components/Highlight';
import { ItemRow } from '../components/ItemRow';

const item: ItemSummary = {
  id: '1',
  sourceType: 'note',
  title: 'Offsite plan',
  url: null,
  tags: ['work'],
  status: 'ready',
  error: null,
  chunkCount: 2,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  preview: 'We fly to Goa',
  contentLength: 13,
};

describe('AnswerView', () => {
  it('renders known citations as buttons and calls back with the ref', async () => {
    const onCite = vi.fn();
    render(<AnswerView answer={'Goa [1] and [7].'} streaming={false} validRefs={new Set([1])} activeRef={null} onCite={onCite} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show source 1' }));
    expect(onCite).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('button', { name: 'Show source 7' })).toBeNull();
    expect(screen.getByTestId('answer')).toHaveTextContent('[7]');
  });
});

describe('Highlight', () => {
  it('marks whole words that start with a term, not fragments inside words', () => {
    const { container } = render(<Highlight text="Payments timed out; timeout was 5s." terms={['payment', 'out']} />);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Payments', 'out']);
  });
});

describe('CaptureForm', () => {
  it('submits a note with parsed tags and clears the box', async () => {
    const onSubmit = vi.fn().mockResolvedValue(item);
    render(<CaptureForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Note content'), 'Remember the milk');
    await userEvent.type(screen.getByLabelText('Tags'), 'Home, errands');
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(onSubmit).toHaveBeenCalledWith({ type: 'note', content: 'Remember the milk', title: undefined, tags: ['home', 'errands'] });
    expect(screen.getByLabelText('Note content')).toHaveValue('');
  });

  it('switches to link mode and reports duplicates', async () => {
    const onDuplicate = vi.fn();
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(409, 'duplicate', 'exists', { itemId: 'abc' }));
    render(<CaptureForm onSubmit={onSubmit} onDuplicate={onDuplicate} />);
    await userEvent.click(screen.getByRole('tab', { name: /Link/ }));
    await userEvent.type(screen.getByLabelText('URL'), 'https://example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save link' }));
    expect(await screen.findByText('Already in your inbox.')).toBeInTheDocument();
    expect(onDuplicate).toHaveBeenCalledWith('abc');
  });

  it('shows field-level validation messages from the API', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(400, 'validation_failed', 'bad', [{ path: 'url', message: 'Must be an absolute http(s) URL' }]));
    render(<CaptureForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Note content'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Must be an absolute http(s) URL')).toBeInTheDocument();
  });
});

describe('ItemRow', () => {
  const noop = () => undefined;
  it('needs two clicks to delete', async () => {
    const onDelete = vi.fn();
    render(<ItemRow item={item} inScope={false} highlighted={false} onOpen={noop} onToggleScope={noop} onRetry={noop} onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete Offsite plan' }));
    expect(onDelete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete Offsite plan' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('shows the error of a failed item and offers retry', () => {
    render(
      <ItemRow item={{ ...item, status: 'failed', error: 'HTTP 404' }} inScope={false} highlighted={false} onOpen={noop} onToggleScope={noop} onRetry={noop} onDelete={noop} />,
    );
    expect(screen.getByText('HTTP 404')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry Offsite plan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask about Offsite plan' })).toBeNull();
  });
});
