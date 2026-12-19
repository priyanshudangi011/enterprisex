'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Bot, Send, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { SafeMarkdown } from './SafeMarkdown';

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
  isMock?: boolean;
  citations?: Array<{ title?: string; source?: string; score?: number }>;
  feedback?: 'POSITIVE' | 'NEGATIVE';
}

export function AiAssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        '### EnterpriseX AI ERP Assistant\nAsk me in **English**, **Hindi**, or **Hinglish** about purchase orders, low-stock items, 3-way invoice mismatches, policies, or financial summaries.\n\n> Default provider: deterministic mock (zero API cost). All answers respect your organization & role permissions.',
      provider: 'mock-deterministic',
      isMock: true,
    },
  ]);
  const [input, setInput] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => () => activeRequest.current?.abort(), []);

  if (!open) return null;

  const sendMessage = async (text?: string) => {
    const msg = (text ?? input).trim();
    if (!msg || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setInput('');
    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: msg };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    try {
      const res = await apiFetch<{
        conversationId: string;
        messageId: string;
        reply: string;
        provider: string;
        is_mock: boolean;
        citations: Array<{ title?: string; source?: string; score?: number }>;
      }>('/ai/chat', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ conversationId, message: msg, language: 'auto' }),
      });
      if (controller.signal.aborted) return;
      setConversationId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          id: res.messageId,
          role: 'assistant',
          content: res.reply,
          provider: res.provider,
          isMock: res.is_mock,
          citations: res.citations,
        },
      ]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: `**Notice:** ${err instanceof Error ? err.message : 'Unable to reach AI assistant.'}`,
        },
      ]);
    } finally {
      activeRequest.current = null;
      setLoading(false);
    }
  };

  const rate = async (id: string, rating: 'POSITIVE' | 'NEGATIVE') => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, feedback: rating } : m)));
    try {
      await apiFetch(`/ai/messages/${id}/feedback`, { method: 'POST', body: JSON.stringify({ rating }) });
    } catch {
      // ignore if welcome message
    }
  };

  const quickPrompts = [
    'Explain 3-way invoice mismatch rules',
    'Mera low stock kitna hai batao?',
    'Summarize our financial snapshot',
    'What is our approval & SoD policy?',
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="w-full max-w-md h-full bg-white dark:bg-navy-900 border-l border-slate-200 dark:border-navy-700 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-navy-700">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-tealx-500/15 text-tealx-500">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">AI ERP Assistant</h3>
              <p className="text-[11px] text-slate-400">EN / HI / Hinglish • RBAC-scoped RAG</p>
            </div>
          </div>
          <button onClick={() => { activeRequest.current?.abort(); onClose(); }} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-navy-800" aria-label="Close AI Assistant">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[90%] rounded-xl px-3.5 py-2.5 ${
                  m.role === 'user'
                    ? 'bg-tealx-600 text-white text-sm'
                    : 'bg-slate-100 dark:bg-navy-800 border border-slate-200 dark:border-navy-700'
                }`}
              >
                {m.role === 'assistant' ? <SafeMarkdown content={m.content} /> : m.content}
                {m.citations && m.citations.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-slate-200 dark:border-navy-600 flex flex-wrap gap-1">
                    {m.citations.map((c, idx) => (
                      <span key={idx} className="text-[10px] px-1.5 py-0.5 rounded bg-tealx-500/10 text-tealx-600 dark:text-tealx-400">
                        {c.title}
                      </span>
                    ))}
                  </div>
                )}
                {m.role === 'assistant' && m.id !== 'welcome' && !m.id.startsWith('e-') && (
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                    <span>{m.isMock ? 'Mock provider (zero cost)' : m.provider}</span>
                    <div className="flex gap-1">
                      <button onClick={() => void rate(m.id, 'POSITIVE')} className={m.feedback === 'POSITIVE' ? 'text-tealx-500' : 'hover:text-tealx-500'} aria-label="Thumbs up">
                        <ThumbsUp className="w-3 h-3" />
                      </button>
                      <button onClick={() => void rate(m.id, 'NEGATIVE')} className={m.feedback === 'NEGATIVE' ? 'text-rose-500' : 'hover:text-rose-500'} aria-label="Thumbs down">
                        <ThumbsDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div role="status" className="flex items-center gap-2 text-xs text-slate-400">
              <Bot className="w-4 h-4 animate-pulse text-tealx-500" /> Thinking within authorized scope...
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-200 dark:border-navy-700 flex flex-wrap gap-1.5">
          {quickPrompts.map((p) => (
            <button
              key={p}
              onClick={() => void sendMessage(p)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 dark:bg-navy-800 hover:border-tealx-500 border border-slate-200 dark:border-navy-700 transition"
            >
              {p}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="p-3 border-t border-slate-200 dark:border-navy-700 flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about stock, POs, invoices, policies..."
            className="ex-input flex-1"
          />
          {loading ? (
            <button type="button" onClick={() => activeRequest.current?.abort()} className="ex-btn-secondary px-3">Cancel</button>
          ) : (
            <button type="submit" disabled={!input.trim()} className="ex-btn-primary px-3" aria-label="Send message">
              <Send className="w-4 h-4" />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
