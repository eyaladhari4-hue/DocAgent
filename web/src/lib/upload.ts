import { useState } from 'react';
import { api } from '../api/client';
import type { ScanEntry } from '../components/security/SecurityStatus';
import { errorText, useApp } from '../store/app';
import type { DocumentSummary, Health, UploadResult, Workspace } from '../types';

const DEFAULT_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.markdown', '.html', '.htm', '.png', '.jpg', '.jpeg'];

export const acceptAttribute = (health: Health | null | undefined): string =>
  (health?.limits.acceptedExtensions.length ? health.limits.acceptedExtensions : DEFAULT_EXTENSIONS).map((e) => `.${e.trim().replace(/^\.+/, '').toLowerCase()}`).join(',');

export interface UploadError {
  filename: string;
  message: string;
}

export function useUpload(workspace: Workspace) {
  const { addDocuments, notify } = useApp();
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<UploadError[]>([]);
  const [scans, setScans] = useState<ScanEntry[]>([]);

  const toEntry = (r: UploadResult, i: number): ScanEntry | null => {
    if (r.ok) return { key: `${r.document.id}-${i}`, filename: r.document.filename, status: r.security?.scanStatus ?? 'clean', documentId: r.document.id };
    if (!r.security) return null;
    return { key: `${r.security.id}-${i}`, filename: r.security.filename, status: r.security.scanStatus, documentId: r.security.id, threat: r.security.threatName, message: r.error.message };
  };

  const retry = async (entry: ScanEntry) => {
    if (!entry.documentId) return;
    setScans((list) => list.map((e) => (e.key === entry.key ? { ...e, retrying: true, status: 'scanning' } : e)));
    try {
      const res = await api.rescan(entry.documentId);
      setScans((list) => list.map((e) => (e.key === entry.key ? { ...e, retrying: false, status: res.security.scanStatus, threat: res.security.threatName, message: res.security.processingError ?? undefined } : e)));
      if (res.document) {
        addDocuments([res.document], workspace);
        notify('success', `« ${res.document.filename} » : aucune menace détectée, document disponible.`);
      }
    } catch (e) {
      setScans((list) => list.map((x) => (x.key === entry.key ? { ...x, retrying: false, status: 'scan_failed', message: errorText(e) } : x)));
    }
  };

  const upload = async (files: File[]): Promise<DocumentSummary[]> => {
    if (files.length === 0) return [];
    setUploading(true);
    setErrors([]);
    setScans(files.map((f, i) => ({ key: `pending-${i}-${f.name}`, filename: f.name, status: 'uploading' })));
    try {
      const results = await api.uploadDocuments(files, workspace);
      const ok = results.flatMap((r) => (r.ok ? [r.document] : []));
      setScans(results.map(toEntry).filter((e): e is ScanEntry => e !== null));
      setErrors(results.flatMap((r) => (r.ok || r.security ? [] : [{ filename: r.filename, message: r.error.message }])));
      if (ok.length) {
        addDocuments(ok, workspace);
        notify('success', `${ok.length} document(s) importé(s) et extrait(s).`);
      }
      return ok;
    } catch (e) {
      setScans([]);
      setErrors([{ filename: files.map((f) => f.name).join(', '), message: errorText(e) }]);
      return [];
    } finally {
      setUploading(false);
    }
  };

  const createFromText = async (title: string, text: string, format: 'txt' | 'md'): Promise<DocumentSummary | null> => {
    setUploading(true);
    setErrors([]);
    try {
      const doc = await api.createFromText(workspace, title, text, format);
      addDocuments([doc], workspace);
      notify('success', `Texte enregistré comme document « ${doc.filename} ».`);
      return doc;
    } catch (e) {
      setErrors([{ filename: title || 'Texte collé', message: errorText(e) }]);
      return null;
    } finally {
      setUploading(false);
    }
  };

  return { upload, createFromText, uploading, errors, scans, retry, clearErrors: () => setErrors([]) };
}
