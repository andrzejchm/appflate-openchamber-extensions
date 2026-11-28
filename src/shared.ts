export const COLUMNS = ['ready', 'waiting', 'in_progress', 'blocked', 'deferred', 'other', 'done'] as const;
export type Column = (typeof COLUMNS)[number];

export type Store = {
  store: string;
  prefix: string;
  directories: string[];
};

export type BeadSummary = {
  id: string;
  title: string;
  status: string;
  column: Column;
  priority: number | null;
  type: string;
  labels: string[];
  human: boolean;
  assignee: string | null;
  sessionId: string | null;
  workers: string[];
  waitingOn: string[];
  blocks: string[];
  next: string | null;
  commentCount: number;
  children: { done: number; total: number } | null;
  updatedAt: string | null;
  activityAt: string | null;
  closedAt: string | null;
};

export type Dependency = { id: string; type: string; title: string | null; status: string | null };

export type Comment = { author: string; text: string; createdAt: string };

export type BeadDetail = BeadSummary & {
  description: string;
  notes: string;
  closeReason: string | null;
  dependsOn: Dependency[];
  dependents: Dependency[];
  comments: Comment[];
};

export type BoardResponse = {
  store: string;
  version: string;
  beads: BeadSummary[];
  olderDone: number;
};

export type ChangedEvent = { store: string; version: string };

export type CommentRequest = { store: string; id: string; text: string; notify: boolean };
export type CommentResponse = { added: true; notified: boolean; notifyError: string | null };

export type DelegateRequest = { store: string; id: string };
export type DelegateResponse = { sessionId: string; already: boolean };
