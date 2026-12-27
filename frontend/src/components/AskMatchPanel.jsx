import { useState } from 'react';
import { Sparkles, Send, Loader2, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

const QUICK_PROMPTS = [
  'What is the current score and run rate?',
  'Who is the top scorer?',
  'Who is the top wicket-taker?',
  'Extras breakdown?',
  'What is the weather?',
];

export function AskMatchPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);

  async function submitQuestion(qText) {
    const trimmed = qText.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError('');
    try {
      const result = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [{ question: trimmed, answer: result.answer, id: Date.now() }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err.message || 'Could not reach the match analyst.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
          Grounded AI Match Analyst
        </div>
        <p className="mt-0.5 text-[11px] text-emerald-800/80">
          Answers strictly from stored SQL match stats — refuses anything outside the scorecard.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={question}
          maxLength={400}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, overs, batters, extras…"
          aria-label="Ask the match a question"
          className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 outline-none transition focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Submit match question"
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Ask
        </button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => submitQuestion(prompt)}
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {history.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center">
          <Sparkles className="mx-auto mb-2 h-5 w-5 text-slate-300" />
          <p className="text-xs text-slate-400">
            Try asking a question above or clicking a quick prompt.
          </p>
        </div>
      ) : (
        <div className="max-h-[260px] overflow-y-auto clean-scroll space-y-2.5">
          {history.map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Q: {item.question}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-800">{item.answer}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
