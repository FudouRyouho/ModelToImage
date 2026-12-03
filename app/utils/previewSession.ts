import { importObjZip, type ImportedObjPackage } from './objZipImport';

export interface PreviewSession {
  readonly imported: ImportedObjPackage;
  acquire(): () => void;
  close(): void;
  isActive(): boolean;
}

export interface WorkflowErrors {
  preview: string | null;
  render: string | null;
}

type WorkflowErrorAction =
  | { type: 'preview-error'; message: string }
  | { type: 'preview-ready' }
  | { type: 'render-error'; message: string | null }
  | { type: 'reset' };

export function updateWorkflowErrors(
  state: WorkflowErrors,
  action: WorkflowErrorAction,
): WorkflowErrors {
  switch (action.type) {
    case 'preview-error':
      return { ...state, preview: action.message };
    case 'preview-ready':
      return { ...state, preview: null };
    case 'render-error':
      return { ...state, render: action.message };
    case 'reset':
      return { preview: null, render: null };
  }
}

export type PreviewStatus = 'empty' | 'error' | 'loading' | 'ready';

export function previewStatusLabel(
  status: PreviewStatus,
  busy: boolean,
  hasResult: boolean,
): string {
  if (busy) return 'Processing';
  if (status === 'error') return 'Unable to process ZIP';
  if (hasResult) return 'Generation complete';
  if (status === 'ready') return 'Preview ready';
  return status === 'loading' ? 'Loading' : 'No ZIP selected';
}

export function startPreviewConsumer<
  T extends { load(): Promise<void>; dispose(): void; discard?(): void },
>(
  session: PreviewSession,
  create: () => T,
  callbacks: { ready(scene: T): void; error(error: unknown): void },
): () => void {
  let active = true;
  let loading = true;
  let scene: T | undefined;
  let release: (() => void) | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      scene?.dispose();
    } finally {
      release?.();
    }
  };
  const run = async () => {
    try {
      release = session.acquire();
      scene = create();
      await scene.load();
      if (active && session.isActive()) callbacks.ready(scene);
    } catch (error) {
      cleanup();
      if (active && session.isActive()) callbacks.error(error);
    } finally {
      loading = false;
      if (!active || !session.isActive()) cleanup();
    }
  };
  void run();
  return () => {
    const wasActive = active;
    active = false;
    if (!loading) cleanup();
    // The package lease must outlive the pending load, but GPU resources must
    // not: superseded consumers would otherwise pile up WebGL contexts.
    else if (wasActive) scene?.discard?.();
  };
}

export function createPreviewSessionOwner(
  importer: (file: Blob) => Promise<ImportedObjPackage> = importObjZip,
) {
  let generation = 0;
  let current: PreviewSession | null = null;
  return {
    async replace(file: Blob): Promise<PreviewSession | null> {
      const token = ++generation;
      current?.close();
      current = null;
      try {
        const session = await createPreviewSession(file, importer);
        if (token !== generation) {
          session.close();
          return null;
        }
        current = session;
        return session;
      } catch (error) {
        if (token !== generation) return null;
        throw error;
      }
    },
    close() {
      generation++;
      current?.close();
      current = null;
    },
  };
}

export async function createPreviewSession(
  file: Blob,
  importer: (file: Blob) => Promise<ImportedObjPackage> = importObjZip,
): Promise<PreviewSession> {
  const imported = await importer(file);
  let active = true;
  let consumers = 0;
  let disposed = false;
  const disposeWhenUnused = () => {
    if (!active && consumers === 0 && !disposed) {
      disposed = true;
      imported.dispose();
    }
  };
  return {
    imported,
    acquire() {
      if (!active) throw new Error('Preview session is closed');
      consumers++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        consumers--;
        disposeWhenUnused();
      };
    },
    close() {
      active = false;
      disposeWhenUnused();
    },
    isActive: () => active,
  };
}
