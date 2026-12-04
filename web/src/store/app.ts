import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { Mode } from '../lib/modes';
import type { AnalysisPayload, DocumentFull, DocumentSummary, Health, Overview, Workspace } from '../types';

export type View = 'home' | 'analyze' | 'intelligence' | 'review' | 'reports' | 'grot';
export type IntelligenceMode = 'resume' | 'correction' | 'consistency' | 'structuring';

export const VIEWS: View[] = ['home', 'analyze', 'intelligence', 'review', 'reports', 'grot'];

export const VIEW_TITLE: Record<View, string> = {
  home: 'Accueil',
  analyze: 'Analyser',
  intelligence: 'Intelligence documentaire',
  review: 'Révision et comparaison',
  reports: 'Génération de rapports',
  grot: 'GROT — Assistant conversationnel',
};

export const VIEW_ROUTE: Record<View, string> = {
  home: '/accueil',
  analyze: '/analyser',
  intelligence: '/intelligence-documentaire',
  review: '/revision-comparaison',
  reports: '/rapports',
  grot: '/grot',
};

export const VIEW_ACCENT: Record<View, Mode> = { home: 'analyser', analyze: 'analyser', intelligence: 'analyser', review: 'chat', reports: 'resumer', grot: 'chat' };
export const INTELLIGENCE_ACCENT: Record<IntelligenceMode, Mode> = { resume: 'resumer', correction: 'analyser', consistency: 'resumer', structuring: 'chat' };

export function viewFromHash(hash: string): View | null {
  const path = hash.replace(/^#/, '').split('?')[0];
  return VIEWS.find((v) => VIEW_ROUTE[v] === path) ?? null;
}

export type Selection =
  | { kind: 'document' }
  | { kind: 'blocks'; blockIds: string[] }
  | { kind: 'passage'; start: { blockId: string; offset: number }; end: { blockId: string; offset: number }; text: string };

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'warning';
  message: string;
}

interface AppState {
  view: View;
  visited: View[];
  intelligenceMode: IntelligenceMode;
  mode: Mode;
  theme: 'dark' | 'light';
  health: Health | null;
  overview: Overview | null;
  documents: DocumentSummary[];
  documentsLoaded: boolean;
  active: Record<Workspace, string | null>;
  reviewDocId: string | null;
  selection: Selection;
  fullDocs: Record<string, DocumentFull>;
  analyses: Record<string, AnalysisPayload>;
  chatDocIds: string[];
  reportDocIds: string[];
  activeChangeId: string | null;
  activeIssueId: string | null;
  scanPulse: number;
  toasts: Toast[];

  setView: (view: View, options?: { fromHash?: boolean }) => void;
  openIntelligence: (mode: IntelligenceMode) => void;
  setIntelligenceMode: (mode: IntelligenceMode) => void;
  setMode: (mode: Mode) => void;
  toggleTheme: () => void;
  loadHealth: () => Promise<void>;
  refreshOverview: () => Promise<void>;
  refreshDocuments: () => Promise<void>;
  addDocuments: (docs: DocumentSummary[], workspace: Workspace) => void;
  removeDocument: (id: string) => Promise<void>;
  activate: (workspace: Workspace, id: string | null) => void;
  setReviewDoc: (id: string | null) => void;
  setSelection: (selection: Selection) => void;
  reuseIn: (id: string, workspace: Workspace) => Promise<DocumentSummary | null>;
  loadFullDocument: (id: string) => Promise<DocumentFull>;
  setAnalysis: (id: string, payload: AnalysisPayload) => void;
  refreshAnalysis: (id: string) => Promise<AnalysisPayload | null>;
  setChatDocIds: (ids: string[]) => void;
  setReportDocIds: (ids: string[]) => void;
  setActiveChange: (id: string | null) => void;
  setActiveIssue: (id: string | null) => void;
  triggerScan: () => void;
  notify: (kind: Toast['kind'], message: string) => void;
  dismissToast: (id: number) => void;
  resetUi: () => void;
}

let toastSeq = 0;

export const errorText = (error: unknown): string => (error instanceof ApiError || error instanceof Error ? error.message : String(error));

const initialView = (): View => (typeof window !== 'undefined' ? (viewFromHash(window.location.hash) ?? 'home') : 'home');

export const useApp = create<AppState>((set, get) => ({
  view: initialView(),
  visited: [initialView()],
  intelligenceMode: 'resume',
  mode: VIEW_ACCENT[initialView()],
  theme: typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
  health: null,
  overview: null,
  documents: [],
  documentsLoaded: false,
  active: { analyze: null, intelligence: null },
  reviewDocId: null,
  selection: { kind: 'document' },
  fullDocs: {},
  analyses: {},
  chatDocIds: [],
  reportDocIds: [],
  activeChangeId: null,
  activeIssueId: null,
  scanPulse: 0,
  toasts: [],

  setView: (view, options) => {
    const s = get();
    const accent = view === 'intelligence' ? INTELLIGENCE_ACCENT[s.intelligenceMode] : VIEW_ACCENT[view];
    set({ view, mode: accent, visited: s.visited.includes(view) ? s.visited : [...s.visited, view] });
    if (!options?.fromHash && typeof window !== 'undefined' && viewFromHash(window.location.hash) !== view) window.location.hash = VIEW_ROUTE[view];
    if (s.view !== view && typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  openIntelligence: (mode) => {
    set({ intelligenceMode: mode });
    get().setView('intelligence');
  },
  setIntelligenceMode: (mode) => set((s) => ({ intelligenceMode: mode, ...(s.view === 'intelligence' ? { mode: INTELLIGENCE_ACCENT[mode] } : {}) })),
  setMode: (mode) => set({ mode }),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),

  loadHealth: async () => {
    try {
      set({ health: await api.health() });
    } catch (error) {
      get().notify('error', errorText(error));
    }
  },

  refreshOverview: async () => {
    try {
      set({ overview: await api.overview() });
    } catch {
      set({ overview: null });
    }
  },

  refreshDocuments: async () => {
    try {
      const documents = await api.listDocuments();
      set((s) => {
        const ids = new Set(documents.map((d) => d.id));
        const keep = (id: string | null) => (id && ids.has(id) ? id : null);
        return {
          documents,
          documentsLoaded: true,
          active: { analyze: keep(s.active.analyze), intelligence: keep(s.active.intelligence) },
          reviewDocId: keep(s.reviewDocId),
          chatDocIds: s.chatDocIds.filter((id) => ids.has(id)),
          reportDocIds: s.reportDocIds.filter((id) => ids.has(id)),
        };
      });
    } catch (error) {
      set({ documentsLoaded: true });
      get().notify('error', errorText(error));
    }
  },

  addDocuments: (docs, workspace) =>
    set((s) => {
      const documents = [...s.documents.filter((d) => !docs.some((n) => n.id === d.id)), ...docs];
      const last = docs.at(-1)?.id ?? null;
      return {
        documents,
        active: { ...s.active, [workspace]: last ?? s.active[workspace] },
        ...(workspace === 'intelligence' && last ? { selection: { kind: 'document' as const } } : {}),
      };
    }),

  removeDocument: async (id) => {
    await api.deleteDocument(id);
    set((s) => {
      const { [id]: _full, ...fullDocs } = s.fullDocs;
      const { [id]: _analysis, ...analyses } = s.analyses;
      const clear = (v: string | null) => (v === id ? null : v);
      return {
        documents: s.documents.filter((d) => d.id !== id),
        fullDocs,
        analyses,
        active: { analyze: clear(s.active.analyze), intelligence: clear(s.active.intelligence) },
        reviewDocId: clear(s.reviewDocId),
        chatDocIds: s.chatDocIds.filter((x) => x !== id),
        reportDocIds: s.reportDocIds.filter((x) => x !== id),
        ...(s.active.intelligence === id ? { selection: { kind: 'document' as const } } : {}),
      };
    });
  },

  activate: (workspace, id) =>
    set((s) => ({ active: { ...s.active, [workspace]: id }, ...(workspace === 'intelligence' && s.active.intelligence !== id ? { selection: { kind: 'document' as const } } : {}) })),
  setReviewDoc: (id) => set({ reviewDocId: id, activeChangeId: null, activeIssueId: null }),
  setSelection: (selection) => set({ selection }),

  reuseIn: async (id, workspace) => {
    try {
      const copy = await api.copyDocument(id, workspace);
      get().addDocuments([copy], workspace);
      get().notify('success', `Copie indépendante de « ${copy.filename} » créée dans ${workspace === 'intelligence' ? 'Intelligence documentaire' : 'Analyser'}. L’original et ses résultats restent intacts.`);
      return copy;
    } catch (error) {
      get().notify('error', errorText(error));
      return null;
    }
  },

  loadFullDocument: async (id) => {
    const cached = get().fullDocs[id];
    if (cached) return cached;
    const doc = await api.getDocument(id);
    set((s) => ({ fullDocs: { ...s.fullDocs, [id]: doc } }));
    return doc;
  },

  setAnalysis: (id, payload) =>
    set((s) => {
      const current = s.analyses[id];
      if (current && current.analysis.revision > payload.analysis.revision) return s;
      return { analyses: { ...s.analyses, [id]: payload } };
    }),

  refreshAnalysis: async (id) => {
    try {
      const payload = await api.getAnalysis(id);
      get().setAnalysis(id, payload);
      return payload;
    } catch (error) {
      get().notify('error', errorText(error));
      return null;
    }
  },

  setChatDocIds: (ids) => set({ chatDocIds: ids }),
  setReportDocIds: (ids) => set({ reportDocIds: ids }),
  setActiveChange: (id) => set({ activeChangeId: id }),
  setActiveIssue: (id) => set({ activeIssueId: id }),
  triggerScan: () => set((s) => ({ scanPulse: s.scanPulse + 1 })),

  notify: (kind, message) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 8000 : 4500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  resetUi: () => set((s) => ({ mode: VIEW_ACCENT[s.view], activeChangeId: null, activeIssueId: null, selection: { kind: 'document' } })),
}));
