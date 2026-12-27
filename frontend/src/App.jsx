import { useCallback, useEffect, useState } from 'react';
import {
  LogOut,
  LogIn,
  MessageSquare,
  Sparkles,
  Trophy,
  Target,
  Activity,
  ShieldCheck,
  Bell,
} from 'lucide-react';
import { api, clearAuth, getStoredToken, getStoredUser, saveAuth } from './lib/api';
import { useMatchSocket } from './hooks/useMatchSocket';
import { AuthModal } from './components/AuthModal';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed } from './components/BallFeed';
import { PredictionsPanel } from './components/PredictionsPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { ChatPanel } from './components/ChatPanel';
import { AskMatchPanel } from './components/AskMatchPanel';

const MATCH_ID = 'demo';

const SIDE_TABS = [
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'leaderboard', label: 'Board', icon: Trophy },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

export default function App() {
  const [user, setUser] = useState(() => (getStoredToken() ? getStoredUser() : null));
  const [authModal, setAuthModal] = useState({ open: false, mode: 'login' });

  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [initialLastSeq, setInitialLastSeq] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [matchLoading, setMatchLoading] = useState(true);
  const [matchError, setMatchError] = useState('');

  const [predictions, setPredictions] = useState([]);
  const [predLoading, setPredLoading] = useState(false);
  const [predError, setPredError] = useState('');

  const [leaderboard, setLeaderboard] = useState([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState('');

  const [chatMessages, setChatMessages] = useState([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');

  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');

  const [sideTab, setSideTab] = useState('predict');
  const [mobileTab, setMobileTab] = useState('feed');
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const loadMatchAndBalls = useCallback(async () => {
    setMatchLoading(true);
    setMatchError('');
    try {
      const [matchesRes, ballsRes] = await Promise.all([
        api.getMatches(),
        api.getBallsSince(MATCH_ID, 0),
      ]);
      const demo = (matchesRes.matches || []).find((m) => m.id === MATCH_ID) || matchesRes.matches?.[0];
      if (demo) {
        setMatch(demo);
        setScoreboard(demo.scoreboard);
      }
      const list = Array.isArray(ballsRes.balls) ? ballsRes.balls : [];
      const maxSeq = list.reduce((acc, b) => Math.max(acc, Number(b.seq) || 0), 0);
      setInitialLastSeq(maxSeq);
      setBalls([...list].reverse().slice(0, 120));
    } catch (err) {
      setMatchError(err.message || 'Unable to load live match data.');
    } finally {
      setMatchLoading(false);
      setHydrated(true);
    }
  }, []);

  const loadLeaderboard = useCallback(async () => {
    setBoardLoading(true);
    setBoardError('');
    try {
      const res = await api.getLeaderboard(MATCH_ID);
      setLeaderboard(res.leaderboard || []);
    } catch (err) {
      setBoardError(err.message || 'Could not load leaderboard.');
    } finally {
      setBoardLoading(false);
    }
  }, []);

  const loadChat = useCallback(async () => {
    setChatLoading(true);
    setChatError('');
    try {
      const res = await api.getChat(MATCH_ID);
      setChatMessages(res.messages || []);
    } catch (err) {
      setChatError(err.message || 'Could not load chat messages.');
    } finally {
      setChatLoading(false);
    }
  }, []);

  const loadMyPredictions = useCallback(async () => {
    if (!getStoredToken()) {
      setPredictions([]);
      return;
    }
    setPredLoading(true);
    setPredError('');
    try {
      const res = await api.getMyPredictions(MATCH_ID);
      setPredictions(res.predictions || []);
    } catch (err) {
      if (err.status === 401) {
        clearAuth();
        setUser(null);
        setPredictions([]);
      } else {
        setPredError(err.message || 'Could not load your predictions.');
      }
    } finally {
      setPredLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatchAndBalls();
    void loadLeaderboard();
    void loadChat();
  }, [loadMatchAndBalls, loadLeaderboard, loadChat]);

  useEffect(() => {
    if (user) {
      void loadMyPredictions();
    } else {
      setPredictions([]);
    }
  }, [user, loadMyPredictions]);

  const handleBall = useCallback((ball) => {
    setBalls((prev) => {
      if (prev.some((b) => Number(b.seq) === Number(ball.seq))) {
        return prev;
      }
      return [ball, ...prev].slice(0, 120);
    });
  }, []);

  const handleCommentary = useCallback((payload) => {
    setBalls((prev) =>
      prev.map((b) =>
        Number(b.seq) === Number(payload.seq) ? { ...b, commentary: payload.commentary } : b
      )
    );
  }, []);

  const handleScoreboard = useCallback((sb) => {
    if (sb) setScoreboard(sb);
  }, []);

  const handleChat = useCallback((message) => {
    if (!message) return;
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      return [...prev, message].slice(-100);
    });
  }, []);

  const handlePredictionScored = useCallback(
    (payload) => {
      showToast(
        `Over ${payload.over} complete (${payload.over_runs} runs → ${payload.actual_bucket}). Leaderboard updated!`
      );
      void loadLeaderboard();
      if (getStoredToken()) {
        void loadMyPredictions();
      }
    },
    [loadLeaderboard, loadMyPredictions, showToast]
  );

  const { status: wsStatus, lastSeq } = useMatchSocket(MATCH_ID, {
    enabled: hydrated,
    initialLastSeq,
    onBall: handleBall,
    onCommentary: handleCommentary,
    onScoreboard: handleScoreboard,
    onChat: handleChat,
    onPredictionScored: handlePredictionScored,
  });

  function handleAuthSuccess(token, nextUser) {
    saveAuth(token, nextUser);
    setUser(nextUser);
    showToast(`Signed in as ${nextUser.name}`);
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setPredictions([]);
    showToast('Signed out');
  }

  async function handleAdminSimulate() {
    setSimulating(true);
    setSimError('');
    try {
      const res = await api.simulateBall(MATCH_ID);
      if (res.ball) handleBall(res.ball);
      if (res.scoreboard) setScoreboard(res.scoreboard);
    } catch (err) {
      setSimError(err.message || 'Simulation failed');
    } finally {
      setSimulating(false);
    }
  }

  function handlePredictionSubmitted(prediction) {
    setPredictions((prev) => [prediction, ...prev.filter((p) => p.id !== prediction.id)]);
    void loadLeaderboard();
  }

  const renderSidePanelContent = (activeTab) => {
    if (activeTab === 'predict') {
      return (
        <PredictionsPanel
          matchId={MATCH_ID}
          scoreboard={scoreboard}
          user={user}
          predictions={predictions}
          loading={predLoading}
          error={predError}
          onSubmitted={handlePredictionSubmitted}
          onOpenAuth={(mode) => setAuthModal({ open: true, mode })}
        />
      );
    }
    if (activeTab === 'leaderboard') {
      return (
        <LeaderboardPanel
          leaderboard={leaderboard}
          currentUserId={user?.id}
          loading={boardLoading}
          error={boardError}
          onRefresh={loadLeaderboard}
        />
      );
    }
    if (activeTab === 'chat') {
      return (
        <ChatPanel
          matchId={MATCH_ID}
          user={user}
          messages={chatMessages}
          loading={chatLoading}
          error={chatError}
          onMessageSent={handleChat}
          onOpenAuth={(mode) => setAuthModal({ open: true, mode })}
        />
      );
    }
    return <AskMatchPanel matchId={MATCH_ID} />;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-xs">
              <Activity className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <span className="block truncate text-sm font-extrabold tracking-tight text-slate-900">
                Krikbuzz <span className="text-emerald-700">Live</span>
              </span>
              <span className="hidden sm:block text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Real-Time Match Centre
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                <div className="hidden sm:flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs">
                  <span className="font-semibold text-slate-800 max-w-[140px] truncate">
                    {user.name}
                  </span>
                  {user.role === 'admin' && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                      <ShieldCheck className="h-2.5 w-2.5" />
                      Admin
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Log out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setAuthModal({ open: true, mode: 'login' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => setAuthModal({ open: true, mode: 'signup' })}
                  className="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800"
                >
                  Sign up
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Subtle Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          <Bell className="h-3.5 w-3.5 text-emerald-400" />
          {toast}
        </div>
      )}

      {/* Main Responsive Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Scoreboard + Mobile Tabs + Feed */}
          <div className="space-y-5 lg:col-span-7">
            <Scoreboard
              match={match}
              scoreboard={scoreboard}
              balls={balls}
              wsStatus={wsStatus}
              lastSeq={lastSeq}
              isAdmin={user?.role === 'admin'}
              simulating={simulating}
              onSimulate={handleAdminSimulate}
              simError={simError}
              loading={matchLoading}
            />

            {/* Mobile-only Tab Switcher */}
            <div className="lg:hidden">
              <div
                role="tablist"
                aria-label="Match sections"
                className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs"
              >
                {[
                  { id: 'feed', label: 'Feed', icon: Activity },
                  ...SIDE_TABS,
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = mobileTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setMobileTab(tab.id)}
                      className={`flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                        active
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4">
                {mobileTab === 'feed' ? (
                  <BallFeed
                    balls={balls}
                    loading={matchLoading}
                    error={matchError}
                    onRetry={loadMatchAndBalls}
                  />
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                    {renderSidePanelContent(mobileTab)}
                  </div>
                )}
              </div>
            </div>

            {/* Desktop Ball Feed */}
            <div className="hidden lg:block">
              <BallFeed
                balls={balls}
                loading={matchLoading}
                error={matchError}
                onRetry={loadMatchAndBalls}
              />
            </div>
          </div>

          {/* Right Column (Desktop): Tabbed Predictions / Leaderboard / Chat / Ask AI */}
          <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
              <div
                role="tablist"
                aria-label="Interactive match tools"
                className="grid grid-cols-4 border-b border-slate-100 bg-slate-50/70 p-1.5 gap-1"
              >
                {SIDE_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = sideTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSideTab(tab.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                        active
                          ? 'bg-white text-emerald-800 shadow-xs ring-1 ring-slate-200/80'
                          : 'text-slate-500 hover:bg-white/60 hover:text-slate-800'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="p-4">{renderSidePanelContent(sideTab)}</div>
            </div>
          </aside>
        </div>
      </main>

      <AuthModal
        isOpen={authModal.open}
        initialMode={authModal.mode}
        onClose={() => setAuthModal((prev) => ({ ...prev, open: false }))}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
