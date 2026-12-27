import { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert, Clock, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { formatTime } from '../lib/format';

export function ChatPanel({ matchId, user, messages, loading, error, onMessageSent, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [inlineError, setInlineError] = useState(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!user) {
      onOpenAuth('login');
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setInlineError(null);
    try {
      const result = await api.sendChat(matchId, trimmed);
      setText('');
      onMessageSent?.(result.message);
    } catch (err) {
      if (err.status === 422) {
        setInlineError({
          type: 'moderation',
          message: err.data?.reason
            ? `Blocked by moderation: ${err.data.reason}`
            : 'Your message was blocked by moderation. Keep chat respectful!',
        });
      } else if (err.status === 429) {
        setInlineError({
          type: 'rate_limit',
          message: 'Slow down! Rate limit reached (max 5 messages per 10 seconds).',
        });
      } else {
        setInlineError({
          type: 'generic',
          message: err.message || 'Could not send message',
        });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[420px] flex-col">
      {error && (
        <div role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <div
        className="flex-1 overflow-y-auto clean-scroll rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5"
        aria-live="polite"
        aria-label="Fan chat messages"
      >
        {loading && messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading chat…
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-slate-600">Quiet in the stands</p>
            <p className="mt-1 text-xs text-slate-400">
              Start the conversation! Messages are AI-moderated live.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user && m.user_id === user.id;
            return (
              <div
                key={m.id}
                className={`rounded-xl px-3 py-2 text-xs ${
                  isMine
                    ? 'ml-6 bg-emerald-700 text-white'
                    : 'mr-6 border border-slate-200 bg-white text-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-semibold ${isMine ? 'text-emerald-100' : 'text-slate-900'}`}>
                    {isMine ? 'You' : m.user_name}
                  </span>
                  <span className={`text-[10px] tabular-nums ${isMine ? 'text-emerald-200' : 'text-slate-400'}`}>
                    {formatTime(m.created_at)}
                  </span>
                </div>
                <p className="mt-0.5 break-words leading-relaxed">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {inlineError && (
        <div
          role="alert"
          className={`mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
            inlineError.type === 'rate_limit'
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {inlineError.type === 'rate_limit' ? (
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{inlineError.message}</span>
        </div>
      )}

      <form onSubmit={handleSend} className="mt-2.5 flex gap-2">
        <input
          type="text"
          value={text}
          maxLength={500}
          onChange={(e) => {
            setText(e.target.value);
            if (inlineError) setInlineError(null);
          }}
          placeholder={user ? 'Cheer for your team…' : 'Sign in to join fan chat'}
          aria-label="Chat message input"
          className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 outline-none transition focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          aria-label="Send chat message"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
      <p className="mt-1.5 text-[10px] text-slate-400">
        Rate limit: 5 msgs / 10s • Abusive messages blocked automatically
      </p>
    </div>
  );
}
