import { FileText, LoaderCircle, MessageSquareText, Quote, Send } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../api/client';
import { errorText, useApp } from '../../store/app';
import type { ChatMessage } from '../../types';

export interface ChatHandle {
  ask: (question: string) => Promise<ChatMessage | null>;
}

interface Props {
  compact?: boolean;
  suggestions?: string[];
  onAssistant?: (message: ChatMessage) => void;
  placeholder?: string;
  interceptor?: (question: string) => Promise<string | null>;
}

export const ChatPanel = forwardRef<ChatHandle, Props>(function ChatPanel({ compact, suggestions, onAssistant, placeholder, interceptor }, ref) {
  const { documents, chatDocIds, setChatDocIds } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const readyDocs = documents;
  const selection = chatDocIds.filter((id) => documents.some((d) => d.id === id));
  const selectionKey = [...selection].sort().join(',');

  useEffect(() => {
    setConversationId(undefined);
  }, [selectionKey]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  const ask = async (question: string): Promise<ChatMessage | null> => {
    const q = question.trim();
    if (!q || busy) return null;
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: q, documentIds: selection, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, userMsg]);
    setBusy(true);
    try {
      const local = interceptor ? await interceptor(q) : null;
      if (local !== null) {
        const msg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: local, status: 'command', documentIds: selection, createdAt: new Date().toISOString() };
        setMessages((m) => [...m, msg]);
        onAssistant?.(msg);
        return msg;
      }
      const res = await api.chat(q, selection, conversationId);
      setConversationId(res.conversationId);
      setMessages((m) => [...m, res.message]);
      onAssistant?.(res.message);
      return res.message;
    } catch (error) {
      const guidance = selection.length === 0 && error instanceof ApiError && error.code === 'BAD_REQUEST';
      const msg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: errorText(error), status: guidance ? 'not_found' : 'error', documentIds: selection, createdAt: new Date().toISOString() };
      setMessages((m) => [...m, msg]);
      return msg;
    } finally {
      setBusy(false);
    }
  };

  useImperativeHandle(ref, () => ({ ask }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = input;
    setInput('');
    void ask(q);
  };

  const toggleDoc = (id: string) => setChatDocIds(selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id]);

  return (
    <div className="flex flex-col gap-3 min-h-0 h-full">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Documents utilisés comme sources">
        <span className="text-[10px] font-tech uppercase tracking-widest text-slate-400 mr-1">Sources :</span>
        {readyDocs.length === 0 && <span className="text-xs text-slate-500">aucun document importé</span>}
        {readyDocs.map((d) => {
          const on = selection.includes(d.id);
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => toggleDoc(d.id)}
              aria-pressed={on}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition-all ${on ? 'bg-purple-500/20 border-purple-400/60 text-purple-100' : 'bg-slate-900 border-white/10 text-slate-400 hover:text-white'}`}
            >
              <FileText className="w-3 h-3" />
              <span className="max-w-[160px] truncate">{d.filename}</span>
              <span className="text-[9px] font-tech uppercase opacity-70">{d.workspace === 'analyze' ? 'Analyser' : 'Intelligence'}</span>
            </button>
          );
        })}
      </div>

      <div ref={listRef} id="chat-messages" className={`space-y-2.5 text-sm overflow-y-auto pr-1 ${compact ? 'max-h-[260px]' : 'flex-1 min-h-[240px]'}`}>
        {messages.length === 0 && (
          <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/25 text-purple-100">
            <strong className="font-tech uppercase text-xs text-purple-300 block mb-0.5">GROT :</strong>
            Bonjour ! Je réponds uniquement à partir des documents sélectionnés, avec la source de chaque information. Je peux aussi naviguer, lancer des tâches et proposer des modifications : dites « aide » (ou « help ») pour connaître les commandes.
          </div>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-400/40 text-cyan-50 text-right ml-8">
              <span className="text-xs font-tech text-cyan-300 block">Vous :</span>
              {m.content}
            </div>
          ) : (
            <div
              key={m.id}
              className={`p-3 rounded-xl border mr-4 ${
                m.status === 'error'
                  ? 'bg-rose-500/10 border-rose-400/40 text-rose-100'
                  : m.status === 'answered'
                    ? 'bg-purple-500/15 border-purple-500/30 text-purple-100'
                    : m.status === 'social' || m.status === 'command'
                      ? 'bg-violet-500/15 border-violet-400/35 text-violet-50'
                      : 'bg-violet-500/10 border-amber-400/40 text-amber-50'
              }`}
            >
              <strong className="font-tech uppercase text-xs block mb-0.5 text-purple-300">
                {m.status === 'error' ? 'Erreur' : m.status === 'answered' ? 'GROT · réponse sourcée' : m.status === 'social' ? 'GROT' : m.status === 'command' ? 'GROT · commande' : 'Détective documentaire'}
              </strong>
              <p className="a11y-doc whitespace-pre-wrap leading-relaxed">{m.content}</p>
              {m.citations && m.citations.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {m.citations.map((c, i) => (
                    <li key={`${c.chunkId}-${i}`} className="text-[11px] rounded-lg bg-slate-950/70 border border-white/10 px-2 py-1.5 text-slate-300">
                      <span className="inline-flex items-center gap-1 font-tech uppercase tracking-wider text-cyan-300">
                        <Quote className="w-3 h-3" /> {c.filename}
                        {c.page ? ` · p.${c.page}` : ''}
                        {c.section ? ` · ${c.section}` : ''}
                        {c.paragraphIds?.length ? ` · ${c.paragraphIds.join(', ')}` : ''}
                      </span>
                      <span className="block italic text-slate-400 mt-0.5">« {c.quote} »</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ),
        )}
        {busy && (
          <div className="flex items-center gap-2 text-xs font-tech uppercase tracking-widest text-purple-300">
            <LoaderCircle className="w-4 h-4 animate-spin" /> Recherche dans vos documents…
          </div>
        )}
      </div>

      {suggestions && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => void ask(s)} className="px-2.5 py-1 rounded-lg text-xs bg-slate-900 border border-white/10 text-slate-300 hover:border-purple-400/50 hover:text-white transition-all">
              {s}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Question sur vos documents
        </label>
        <input
          id="chat-input"
          type="text"
          value={input}
          maxLength={2000}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholder ?? 'Ex : Quel est le budget total mentionné ?'}
          className="flex-1 bg-slate-900 border border-white/15 rounded-xl px-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-purple-400"
        />
        <button type="submit" disabled={busy || !input.trim()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 font-tech font-bold text-sm uppercase tracking-wider text-white transition-colors">
          {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          Demander
        </button>
      </form>
      {!compact && (
        <p className="text-[10px] font-tech uppercase tracking-widest text-slate-500 flex items-center gap-1">
          <MessageSquareText className="w-3 h-3" /> Réponses fondées exclusivement sur les documents sélectionnés
        </p>
      )}
    </div>
  );
});
