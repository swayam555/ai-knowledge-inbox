import type { ItemStatus } from '../api/types';

const STYLES: Record<ItemStatus, string> = {
  pending: 'bg-ochre-soft text-ochre',
  processing: 'bg-ochre-soft text-ochre',
  ready: 'bg-pine-soft text-pine-2',
  failed: 'bg-rust-soft text-rust',
};

const LABELS: Record<ItemStatus, string> = { pending: 'queued', processing: 'indexing', ready: 'ready', failed: 'failed' };

export function StatusPill({ status }: { status: ItemStatus }) {
  const working = status === 'pending' || status === 'processing';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium ${STYLES[status]}`}>
      {working && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {LABELS[status]}
    </span>
  );
}
