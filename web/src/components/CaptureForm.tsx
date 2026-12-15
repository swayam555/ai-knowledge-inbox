import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import type { IngestInput, ItemSummary } from '../api/types';
import { parseTags } from '../lib/format';
import { FileIcon, LinkIcon, NoteIcon } from './Icons';

type Mode = 'note' | 'url' | 'file';

const MAX_FILE_BYTES = 100_000;

interface Props {
  onSubmit(input: IngestInput): Promise<ItemSummary>;
  /** Called when the server says the item already exists, so the list can reveal it. */
  onDuplicate?(itemId: string): void;
}

export function CaptureForm({ onSubmit, onDuplicate }: Props) {
  const [mode, setMode] = useState<Mode>('note');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const canSubmit = !busy && (mode === 'url' ? url.trim().length > 0 : content.trim().length > 0);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    const common = { title: title.trim() || undefined, tags: parseTags(tags) };
    const input: IngestInput = mode === 'url' ? { type: 'url', url: url.trim(), ...common } : { type: 'note', content, ...common };
    try {
      await onSubmit(input);
      setContent('');
      setUrl('');
      setTitle('');
      setFlash(mode === 'url' ? 'Link saved. Fetching and indexing it now…' : 'Saved. Indexing…');
      setTimeout(() => setFlash(null), 2500);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'duplicate') {
        setError('Already in your inbox.');
        const id = (err.details as { itemId?: string } | undefined)?.itemId;
        if (id) onDuplicate?.(id);
      } else {
        setError(err instanceof ApiError ? err.friendly : 'Could not save');
      }
    } finally {
      setBusy(false);
    }
  }

  async function loadFile(file: File) {
    setError(null);
    if (file.size > MAX_FILE_BYTES) return setError('Files up to 100 KB are supported.');
    if (!/\.(txt|md|markdown|csv|json|log)$/i.test(file.name) && !file.type.startsWith('text/')) {
      return setError('Only plain-text files (.txt, .md, .csv, .json, .log) are supported.');
    }
    setContent(await file.text());
    setTitle((t) => t || file.name.replace(/\.[^.]+$/, ''));
    setMode('file');
  }

  const tabs: { id: Mode; label: string; Icon: typeof NoteIcon }[] = [
    { id: 'note', label: 'Note', Icon: NoteIcon },
    { id: 'url', label: 'Link', Icon: LinkIcon },
    { id: 'file', label: 'File', Icon: FileIcon },
  ];

  return (
    <form
      onSubmit={submit}
      className="card p-4"
      aria-label="Add to inbox"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void loadFile(f);
      }}
    >
      <div className="mb-3 flex items-center justify-between">
        <div role="tablist" className="inline-flex rounded-lg bg-paper p-0.5">
          {tabs.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => (id === 'file' && mode !== 'file' ? fileInput.current?.click() : setMode(id))}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${
                mode === id ? 'bg-card font-medium text-ink shadow-sm' : 'text-ink-3 hover:text-ink'
              }`}
            >
              <Icon /> {label}
            </button>
          ))}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,.md,.markdown,.csv,.json,.log,text/*"
          className="hidden"
          data-testid="file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {mode === 'url' ? (
        <input
          className="input"
          type="url"
          inputMode="url"
          placeholder="https://…"
          aria-label="URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoFocus
        />
      ) : (
        <textarea
          className="input min-h-28 resize-y leading-relaxed"
          placeholder={mode === 'file' ? 'Drop a .txt or .md file here, or pick one above' : 'Write or paste anything worth remembering…'}
          aria-label="Note content"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
          }}
        />
      )}

      <div className="mt-2 grid grid-cols-2 gap-2">
        <input className="input" placeholder="Title (optional)" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className="input" placeholder="Tags, comma separated" aria-label="Tags" value={tags} onChange={(e) => setTags(e.target.value)} />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="min-h-5 text-sm" aria-live="polite">
          {error ? <span className="text-rust">{error}</span> : flash ? <span className="text-pine-2">{flash}</span> : null}
        </p>
        <button type="submit" className="btn-primary shrink-0" disabled={!canSubmit}>
          {busy ? 'Saving…' : mode === 'url' ? 'Save link' : 'Save note'}
        </button>
      </div>
    </form>
  );
}
