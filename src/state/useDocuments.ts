import { useCallback } from 'react';
import { useDataState } from './useData';
import { useBackend } from './useBackend';
import type { NewDocumentInput } from '../services/backend';
import type { DocumentRecord, ISODate, Task } from '../domain/types';
import { renewalSync } from '../domain/documents';
import { tickPatch } from '../domain/tasks';
import { DEFAULT_HOUSEHOLD } from '../domain/defaults';

export interface UseDocuments {
  /** Non-deleted document records. */
  documents: DocumentRecord[];
  loading: boolean;
  error: Error | null;
  /** Creates the record, then its renewal task (domain renewalSync) and links renewalTaskId. */
  create: (input: NewDocumentInput) => Promise<DocumentRecord>;
  /** Updates the record and keeps exactly one renewal task in line. */
  update: (id: string, patch: Partial<DocumentRecord>) => Promise<void>;
  /** "Remove from dashboard": soft-deletes the record and its open renewal task. Drive files are untouched. */
  remove: (doc: DocumentRecord) => Promise<void>;
  /** "Mark renewed": completes the current renewal task, sets the new expiry, creates the next task. */
  markRenewed: (doc: DocumentRecord, newExpiry: ISODate | null) => Promise<void>;
}

export function useDocuments(): UseDocuments {
  const backend = useBackend();
  const data = useDataState();
  const store = backend.store;

  const sync = useCallback(
    async (doc: DocumentRecord) => {
      const existing: Task | null = doc.renewalTaskId ? data.tasks.data.find((t) => t.id === doc.renewalTaskId) ?? null : null;
      const plan = renewalSync(doc, existing, data.household.data ?? DEFAULT_HOUSEHOLD, data.profiles.data, data.categories.data, backend.auth.current()?.role ?? undefined);
      switch (plan.kind) {
        case 'none':
          return;
        case 'create': {
          const task = await store.createTask(plan.input);
          await store.updateDocument(doc.id, { renewalTaskId: task.id });
          return;
        }
        case 'update':
          await store.updateTask(plan.taskId, plan.patch);
          return;
        case 'remove':
          await store.softDeleteTask(plan.taskId);
          await store.updateDocument(doc.id, { renewalTaskId: null });
          return;
      }
    },
    [data.tasks.data, data.household.data, data.profiles.data, data.categories.data, store, backend],
  );

  const create = useCallback(
    async (input: NewDocumentInput) => {
      const doc = await store.createDocument(input);
      await sync(doc);
      return doc;
    },
    [store, sync],
  );

  const update = useCallback(
    async (id: string, patch: Partial<DocumentRecord>) => {
      const current = data.documents.data.find((d) => d.id === id);
      await store.updateDocument(id, patch);
      if (current) await sync({ ...current, ...patch });
    },
    [store, sync, data.documents.data],
  );

  const remove = useCallback(
    async (doc: DocumentRecord) => {
      await store.softDeleteDocument(doc.id);
      const t = doc.renewalTaskId ? data.tasks.data.find((x) => x.id === doc.renewalTaskId) : undefined;
      if (t && t.status === 'open') await store.softDeleteTask(t.id);
    },
    [store, data.tasks.data],
  );

  const markRenewed = useCallback(
    async (doc: DocumentRecord, newExpiry: ISODate | null) => {
      const me = backend.auth.current()?.role;
      const t = doc.renewalTaskId ? data.tasks.data.find((x) => x.id === doc.renewalTaskId) : undefined;
      if (t && t.status === 'open' && me) await store.updateTask(t.id, tickPatch(true, me, new Date()));
      const next: DocumentRecord = { ...doc, expiryDate: newExpiry, renewalTaskId: null };
      await store.updateDocument(doc.id, { expiryDate: newExpiry, renewalTaskId: null });
      await sync(next);
    },
    [backend, store, sync, data.tasks.data],
  );

  return { documents: data.documents.data, loading: data.documents.loading, error: data.documents.error, create, update, remove, markRenewed };
}
