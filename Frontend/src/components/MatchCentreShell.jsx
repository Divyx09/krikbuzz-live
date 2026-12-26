"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  BellOff,
  ChevronDown,
  ChevronUp,
  LogOut,
  MessageSquare,
  Radio,
  RefreshCw,
  Sparkles,
  Trophy,
  UserCircle2,
  WifiOff,
} from "lucide-react";
import {
  checkHealth,
  fetchExternalMatches,
  fetchMatchDetail,
  simulateBalls,
} from "@/lib/api";
import { DEFAULT_MATCH_ID, WS_URL } from "@/lib/config";
import { useAuth } from "./AuthContext";
import { AuthModal } from "./AuthModal";
import { AskPanel } from "./AskPanel";
import { ChatPanel } from "./ChatPanel";
import { CricketPitchWidget, getBallStyle } from "./CricketPitchWidget";
import { PredictPanel } from "./PredictPanel";

const LAST_SEQ_KEY = `krikbuzz_last_seq_${DEFAULT_MATCH_ID}`;
const CACHED_MATCH_KEY = `krikbuzz_cached_match_${DEFAULT_MATCH_ID}`;

const TABS = [
  { id: "live", label: "Live Feed", icon: Activity },
  { id: "predict", label: "Predict", icon: Trophy },
  { id: "chat", label: "Fan Chat", icon: MessageSquare },
  { id: "ask", label: "Ask AI", icon: Sparkles },
];

function FuturisticHeroGeometry() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 380 240"
      className="pointer-events-none absolute right-0 top-0 h-full w-auto max-w-[62%] select-none"
      preserveAspectRatio="xMaxYMid slice"
    >
      <circle cx="290" cy="115" r="118" fill="#f1f5f9" />
      <g className="kb-orbit-slow">
        <circle
          cx="290"
          cy="115"
          r="96"
          fill="none"
          stroke="#bfdbfe"
          strokeWidth="2"
          strokeDasharray="10 12"
        />
        <circle cx="290" cy="19" r="7" fill="#2563eb" />
      </g>
      <g className="kb-orbit-reverse">
        <circle
          cx="290"
          cy="115"
          r="68"
          fill="none"
          stroke="#a7f3d0"
          strokeWidth="2"
          strokeDasharray="6 10"
        />
        <circle cx="290" cy="47" r="9" fill="#ef4444" />
        <path
          d="M284 42 Q290 47 296 52"
          stroke="#ffffff"
          strokeWidth="1.5"
          strokeDasharray="2 2"
          fill="none"
        />
      </g>
      <rect
        x="266"
        y="94"
        width="48"
        height="48"
        rx="14"
        fill="#d1fae5"
        transform="rotate(14 290 118)"
      />
      <rect x="279" y="102" width="4" height="32" rx="2" fill="#10b981" />
      <rect x="288" y="102" width="4" height="32" rx="2" fill="#10b981" />
      <rect x="297" y="102" width="4" height="32" rx="2" fill="#10b981" />
      <rect x="278" y="98" width="24" height="3.5" rx="1.75" fill="#f59e0b" />
    </svg>
  );
}

export function MatchCentreShell() {
  const { user, token, isLoading, logout } = useAuth();
  const [activeTab, setActiveTab] = useState("live");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [apiStatus, setApiStatus] = useState("checking");

  const [match, setMatch] = useState(null);
  const [recentBalls, setRecentBalls] = useState([]);
  const [selectedSeq, setSelectedSeq] = useState(null);
  const [feedError, setFeedError] = useState(null);
  const [showingCache, setShowingCache] = useState(false);
  const [showScorecardTable, setShowScorecardTable] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const [wsState, setWsState] = useState("connecting");
  const [pubsubMode, setPubsubMode] = useState(null);
  const [lastReplayInfo, setLastReplayInfo] = useState(null);
  const [manualOffline, setManualOffline] = useState(false);
  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [incomingChat, setIncomingChat] = useState(null);
  const [leaderboardTick, setLeaderboardTick] = useState(0);
  const [incomingSummary, setIncomingSummary] = useState(null);
  const [externalFeed, setExternalFeed] = useState(null);

  const lastSeqRef = useRef(0);
  const epochRef = useRef(1);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptRef = useRef(0);
  const manualOfflineRef = useRef(false);
  const wicketAlertsRef = useRef(false);

  useEffect(() => {
    manualOfflineRef.current = manualOffline;
  }, [manualOffline]);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlerts;
  }, [wicketAlerts]);

  const persistLastSeq = useCallback((seq) => {
    lastSeqRef.current = seq;
    try {
      window.localStorage.setItem(LAST_SEQ_KEY, String(seq));
    } catch {
      // Ignore storage quota errors.
    }
  }, []);

  const persistMatchCache = useCallback((nextMatch, nextBalls) => {
    try {
      window.localStorage.setItem(
        CACHED_MATCH_KEY,
        JSON.stringify({ match: nextMatch, recentBalls: nextBalls.slice(0, 15) })
      );
    } catch {
      // Ignore storage quota errors.
    }
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchMatchDetail(DEFAULT_MATCH_ID);
      setMatch(data.match);
      setRecentBalls(data.recentBalls || []);
      setShowingCache(false);
      epochRef.current = data.match.epoch ?? 1;
      if (data.match.lastSeq > lastSeqRef.current) {
        persistLastSeq(data.match.lastSeq);
      }
      persistMatchCache(data.match, data.recentBalls || []);
      setFeedError(null);
      setApiStatus("online");
      return data.match;
    } catch (err) {
      setFeedError(err.message || "Unable to fetch live match data");
      return null;
    }
  }, [persistLastSeq, persistMatchCache]);

  const connectWebSocket = useCallback(
    (sinceOverride = null) => {
      if (manualOfflineRef.current) return;

      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }

      const since =
        sinceOverride !== null
          ? sinceOverride
          : lastSeqRef.current > 0
            ? lastSeqRef.current
            : null;
      const params = new URLSearchParams({ matchId: DEFAULT_MATCH_ID });
      if (since !== null) params.set("since", String(since));

      setWsState(since !== null ? "syncing" : "connecting");
      const ws = new WebSocket(`${WS_URL}?${params.toString()}`);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "connected") {
          reconnectAttemptRef.current = 0;
          setPubsubMode(msg.pubsubMode || null);
          setFeedError(null);
          if (since === null) {
            setWsState("live");
          }
          return;
        }

        if (msg.type === "replay_start") {
          setWsState("syncing");
          if (msg.count > 0) {
            setLastReplayInfo(`Caught up ${msg.count} missed ball(s)`);
          }
          return;
        }

        if (msg.type === "replay_end") {
          setWsState("live");
          void loadSnapshot();
          return;
        }

        if (msg.type === "ball" && msg.data) {
          const incoming = msg.data;
          if (incoming.seq <= lastSeqRef.current && !msg.replayed) {
            return;
          }
          if (incoming.seq > lastSeqRef.current) {
            persistLastSeq(incoming.seq);
          }

          setShowingCache(false);

          if (
            !msg.replayed &&
            incoming.isWicket &&
            wicketAlertsRef.current &&
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            const scoreText = msg.scorecard
              ? `${msg.scorecard.totalRuns}/${msg.scorecard.wickets} (${msg.scorecard.overs})`
              : "";
            new Notification("WICKET! — Krikbuzz Live", {
              body: `${incoming.batter} out (${incoming.wicketType}) ${scoreText}`.trim(),
            });
          }

          let updatedBalls = [];
          if (incoming.epoch && incoming.epoch !== epochRef.current) {
            epochRef.current = incoming.epoch;
            updatedBalls = [incoming];
            setRecentBalls(updatedBalls);
          } else {
            setRecentBalls((prev) => {
              if (prev.some((b) => b.seq === incoming.seq)) return prev;
              updatedBalls = [incoming, ...prev].slice(0, 30);
              return updatedBalls;
            });
          }

          if (msg.scorecard) {
            setMatch((prev) => {
              if (!prev) return prev;
              const nextMatch = {
                ...prev,
                lastSeq: Math.max(prev.lastSeq || 0, incoming.seq),
                epoch: incoming.epoch ?? prev.epoch,
                currentInnings: msg.scorecard.currentInnings,
                targetRuns: msg.scorecard.targetRuns,
                scorecard: msg.scorecard,
              };
              if (updatedBalls.length > 0) {
                persistMatchCache(nextMatch, updatedBalls);
              }
              return nextMatch;
            });
          }
          return;
        }

        if (msg.type === "commentary" && typeof msg.seq === "number") {
          setRecentBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq ? { ...b, commentary: msg.text } : b
            )
          );
          return;
        }

        if (msg.type === "chat" && msg.data) {
          setIncomingChat(msg.data);
          return;
        }

        if (msg.type === "leaderboard_updated") {
          setLeaderboardTick((t) => t + 1);
          return;
        }

        if (msg.type === "innings_summary" && msg.data) {
          setIncomingSummary(msg.data);
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (manualOfflineRef.current) {
          setWsState("paused");
          return;
        }
        setWsState("reconnecting");
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current += 1;
        const baseDelay = Math.min(10_000, 500 * 2 ** attempt);
        const jitter = Math.floor(Math.random() * 250);
        reconnectTimerRef.current = window.setTimeout(() => {
          connectWebSocket(lastSeqRef.current > 0 ? lastSeqRef.current : null);
        }, baseDelay + jitter);
      };

      ws.onerror = () => {
        // Error is followed by close, which schedules backoff reconnect.
      };
    },
    [loadSnapshot, persistLastSeq, persistMatchCache]
  );

  useEffect(() => {
    let mounted = true;
    const savedSeq = window.localStorage.getItem(LAST_SEQ_KEY);
    if (savedSeq && /^\d+$/.test(savedSeq)) {
      lastSeqRef.current = Number.parseInt(savedSeq, 10);
    }

    // Hydrate immediately from cached scorecard snapshot for instant / offline view.
    try {
      const cachedRaw = window.localStorage.getItem(CACHED_MATCH_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed?.match) {
          setMatch(parsed.match);
          setRecentBalls(parsed.recentBalls || []);
          setShowingCache(true);
        }
      }
    } catch {
      // Ignore corrupt cache entries.
    }

    checkHealth()
      .then(() => {
        if (mounted) setApiStatus("online");
      })
      .catch(() => {
        if (mounted) setApiStatus("offline");
      });

    fetchExternalMatches()
      .then((data) => {
        if (mounted) setExternalFeed(data);
      })
      .catch(() => {});

    loadSnapshot().then(() => {
      if (mounted) connectWebSocket(null);
    });

    return () => {
      mounted = false;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connectWebSocket, loadSnapshot]);

  function handleToggleDrop() {
    if (!manualOffline) {
      manualOfflineRef.current = true;
      setManualOffline(true);
      setLastReplayInfo(null);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsState("paused");
    } else {
      manualOfflineRef.current = false;
      setManualOffline(false);
      connectWebSocket(lastSeqRef.current);
    }
  }

  async function handleToggleWicketAlerts() {
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    if (typeof window === "undefined" || !("Notification" in window)) {
      setFeedError("Browser notifications are not supported on this device.");
      return;
    }
    if (Notification.permission === "granted") {
      setWicketAlerts(true);
      return;
    }
    if (Notification.permission !== "denied") {
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        setWicketAlerts(true);
        return;
      }
    }
    setFeedError("Allow notification permissions in your browser to enable wicket alerts.");
  }

  async function handleAdminSimulate(count) {
    if (!token) return;
    setSimulating(true);
    try {
      await simulateBalls(DEFAULT_MATCH_ID, count, token);
      if (manualOffline) {
        setLastReplayInfo(
          `Generated ${count} ball(s) while disconnected — reconnect to catch up.`
        );
      }
      setSelectedSeq(null);
    } catch (err) {
      setFeedError(err.message || "Simulation failed");
    } finally {
      setSimulating(false);
    }
  }

  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === activeTab)
  );
  const currentTab = TABS[activeIndex];

  const sc = match?.scorecard ?? null;
  const focusedBall =
    (selectedSeq !== null
      ? recentBalls.find((b) => b.seq === selectedSeq)
      : null) ?? recentBalls[0] ?? null;

  const wsBadge =
    wsState === "live"
      ? {
          label: `Live • WS${pubsubMode ? ` (${pubsubMode})` : ""}`,
          bg: "bg-[#d1fae5] text-[#047857]",
          dot: "bg-[#10b981]",
          pulse: true,
        }
      : wsState === "syncing"
        ? {
            label: "Syncing missed balls...",
            bg: "bg-[#fef3c7] text-[#92400e]",
            dot: "bg-[#f59e0b]",
            pulse: true,
          }
        : wsState === "paused"
          ? {
              label: `Offline (paused @ #${lastSeqRef.current})`,
              bg: "bg-[#fee2e2] text-[#b91c1c]",
              dot: "bg-[#ef4444]",
              pulse: false,
            }
          : {
              label: "Reconnecting...",
              bg: "bg-[#fee2e2] text-[#b91c1c]",
              dot: "bg-[#ef4444]",
              pulse: true,
            };

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#f4f6f9] text-[#1e293b]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <div className="kb-float-soft absolute -left-24 top-16 h-64 w-64 rounded-full bg-[#e8eef7]" />
        <div className="kb-float-delayed absolute -right-16 top-24 h-44 w-44 rotate-12 rounded-3xl bg-[#e3f7ef]" />
        <div className="kb-float-soft absolute bottom-12 right-1/4 h-16 w-16 -rotate-12 rounded-2xl bg-[#fef3c7]" />
      </div>

      <header className="sticky top-0 z-30 border-b border-[#dce3ec] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#2563eb] text-white">
              <Radio className="h-4.5 w-4.5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-[#1e293b]">
                Krikbuzz <span className="text-[#2563eb]">Live</span>
              </h1>
              <div className="flex items-center gap-2 text-xs text-[#64748b]">
                <span className="relative flex h-2 w-2 items-center justify-center">
                  {apiStatus === "online" && (
                    <span className="kb-radar-ring absolute inline-flex h-full w-full rounded-full bg-[#10b981]" />
                  )}
                  <span
                    className={`relative inline-block h-2 w-2 rounded-full ${
                      apiStatus === "online"
                        ? "bg-[#10b981]"
                        : apiStatus === "offline"
                          ? "bg-[#ef4444]"
                          : "bg-[#f59e0b]"
                    }`}
                  />
                </span>
                <span>
                  API{" "}
                  {apiStatus === "online"
                    ? "connected"
                    : apiStatus === "offline"
                      ? "offline"
                      : "checking..."}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isLoading ? (
              <div className="h-9 w-24 animate-pulse rounded-xl bg-[#ebf0f6]" />
            ) : user ? (
              <div className="flex items-center gap-2">
                <div className="hidden text-right sm:block">
                  <p className="text-xs font-semibold text-[#1e293b]">
                    {user.name}
                  </p>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                    {user.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Log out"
                  className="flex items-center gap-1.5 rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3 py-2 text-xs font-semibold text-[#1e293b] transition hover:bg-[#ebf0f6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="flex items-center gap-1.5 rounded-xl bg-[#2563eb] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#1d4ed8] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] focus-visible:ring-offset-2"
              >
                <UserCircle2 className="h-4 w-4" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-4xl space-y-5 px-4 py-6 pb-20 sm:pb-12">
        <section
          aria-live="polite"
          className="relative overflow-hidden rounded-3xl border border-[#dce3ec] bg-white p-6 sm:p-7"
        >
          <div className="absolute inset-x-0 top-0 flex h-1.5">
            <div className="w-1/2 bg-[#2563eb]" />
            <div className="w-1/4 bg-[#10b981]" />
            <div className="w-1/4 bg-[#f59e0b]" />
          </div>

          <FuturisticHeroGeometry />

          <div className="relative z-10 mb-5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${wsBadge.bg}`}
              >
                <span className="relative flex h-2 w-2 items-center justify-center">
                  {wsBadge.pulse && (
                    <span
                      className={`kb-radar-ring absolute inline-flex h-full w-full rounded-full ${wsBadge.dot}`}
                    />
                  )}
                  <span className={`relative h-2 w-2 rounded-full ${wsBadge.dot}`} />
                </span>
                {wsBadge.label}
              </span>
              {sc && (
                <span className="rounded-full bg-[#dbeafe] px-2.5 py-1 font-mono text-[11px] font-bold text-[#1d4ed8]">
                  Innings {sc.currentInnings} &bull; Seq #{sc.lastSeq}
                </span>
              )}
              {showingCache && (
                <span className="rounded-full bg-[#fef3c7] px-2.5 py-1 text-[11px] font-semibold text-[#92400e]">
                  Cached snapshot
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleWicketAlerts}
                aria-label={wicketAlerts ? "Disable wicket alerts" : "Enable wicket alerts"}
                title={wicketAlerts ? "Wicket alerts on" : "Enable wicket alerts"}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  wicketAlerts
                    ? "border-[#2563eb] bg-[#dbeafe] text-[#1d4ed8]"
                    : "border-[#dce3ec] bg-[#f4f6f9] text-[#475569] hover:bg-[#ebf0f6]"
                }`}
              >
                {wicketAlerts ? <Bell className="h-3 w-3" /> : <BellOff className="h-3 w-3" />}
                <span className="hidden sm:inline">
                  {wicketAlerts ? "Alerts On" : "Alerts"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleDrop}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  manualOffline
                    ? "border-[#10b981] bg-[#10b981] text-white hover:bg-[#059669]"
                    : "border-[#dce3ec] bg-[#f4f6f9] text-[#475569] hover:bg-[#ebf0f6]"
                }`}
              >
                {manualOffline ? (
                  <>
                    <RefreshCw className="h-3 w-3" />
                    Reconnect &amp; Replay
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3 w-3" />
                    Test Drop
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="relative z-10 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div className="max-w-lg">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#2563eb]">
                {sc ? `${sc.battingTeam} batting` : "T20 Match Centre"}
              </p>
              <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-[#1e293b] sm:text-3xl">
                {match?.title || "Mumbai Strikers vs Chennai Kings"}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64748b]">
                {sc?.result
                  ? sc.result
                  : recentBalls[0]?.commentary ||
                    recentBalls[0]?.description ||
                    "Waiting for the opening delivery from the ball simulator..."}
              </p>
              {lastReplayInfo && (
                <p className="mt-2 inline-block rounded-xl bg-[#fef3c7] px-3 py-1 text-xs font-semibold text-[#92400e]">
                  {lastReplayInfo}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] px-5 py-3.5 text-left sm:text-right">
              <p
                key={`hero-score-${sc?.totalRuns ?? 0}-${sc?.wickets ?? 0}-${sc?.lastSeq ?? 0}`}
                className="kb-score-tick font-mono text-3xl font-bold tabular-nums tracking-tight text-[#1e293b]"
              >
                {sc ? `${sc.totalRuns}/${sc.wickets}` : "0/0"}
              </p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#64748b]">
                {sc ? `${sc.overs} ov • CRR ${sc.runRate.toFixed(2)}` : "0.0 ov • CRR 0.00"}
              </p>
              {sc?.targetRuns && (
                <p className="mt-0.5 font-mono text-[11px] font-semibold text-[#b45309]">
                  Target {sc.targetRuns} &bull; Need {sc.requiredRuns} ({sc.remainingBalls}b)
                </p>
              )}
            </div>
          </div>

          {feedError && (
            <div className="relative z-10 mt-4 rounded-xl border border-[#ef4444]/30 bg-[#fee2e2] px-3.5 py-2 text-xs font-medium text-[#b91c1c]">
              {feedError}
            </div>
          )}
        </section>

        <nav
          aria-label="Match centre sections"
          className="relative grid grid-cols-4 rounded-2xl border border-[#dce3ec] bg-[#ebf0f6] p-1.5"
        >
          <div
            aria-hidden="true"
            className="absolute inset-y-1.5 left-1.5 w-[calc(25%-3px)] rounded-xl bg-[#2563eb] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translateX(${activeIndex * 100}%)` }}
          />
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative z-10 flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] sm:flex-row sm:gap-2 ${
                  active
                    ? "text-white"
                    : "text-[#64748b] hover:text-[#1e293b]"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <CricketPitchWidget
          currentOverBalls={sc?.currentOverBalls || []}
          focusedBall={focusedBall}
          currentOverNo={sc?.currentOverNo ?? 0}
          isAdmin={user?.role === "admin"}
          simulating={simulating}
          onSimulate={handleAdminSimulate}
        />

        {externalFeed?.configured && externalFeed.matches?.length > 0 && (
          <section
            aria-label="Live world cricket scores"
            className="rounded-3xl border border-[#dce3ec] bg-white p-5"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#2563eb]">
                  External Live Feed &bull; CricketData
                </p>
                <h3 className="text-sm font-bold text-[#1e293b]">
                  Real-World Matches Around the Globe
                </h3>
              </div>
              <span className="rounded-full bg-[#ebf0f6] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#64748b]">
                {externalFeed.matches.length} live
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {externalFeed.matches.slice(0, 6).map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-[#dbeafe] px-1.5 py-0.5 text-[10px] font-bold text-[#1d4ed8]">
                      {m.matchType}
                    </span>
                    <span className="text-[10px] font-semibold text-[#64748b]">
                      {m.matchEnded ? "Final" : m.matchStarted ? "Live" : "Upcoming"}
                    </span>
                  </div>
                  <p className="mt-1.5 truncate text-xs font-bold text-[#1e293b]">
                    {m.name}
                  </p>
                  {m.scores.length > 0 && (
                    <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[#475569]">
                      {m.scores.slice(0, 2).map((s, idx) => (
                        <p key={idx} className="truncate">
                          {s.inning}: <strong className="text-[#1e293b]">{s.runs}/{s.wickets}</strong> ({s.overs})
                        </p>
                      ))}
                    </div>
                  )}
                  <p className="mt-1 truncate text-[10px] text-[#64748b]">{m.status}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        <section
          key={currentTab.id}
          className="kb-tab-enter rounded-3xl border border-[#dce3ec] bg-white p-6 sm:p-7"
        >
          {activeTab === "live" ? (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                    Top Batter
                  </p>
                  {sc?.topBatter ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-[#1e293b]">
                        {sc.topBatter.name}
                      </p>
                      <p className="font-mono text-xs text-[#64748b]">
                        {sc.topBatter.runs} ({sc.topBatter.balls}) &bull;{" "}
                        {sc.topBatter.fours}×4 {sc.topBatter.sixes}×6 &bull; SR{" "}
                        {sc.topBatter.strikeRate}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-semibold text-[#64748b]">
                      Waiting...
                    </p>
                  )}
                </div>

                <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                    Top Bowler
                  </p>
                  {sc?.topBowler ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-[#1e293b]">
                        {sc.topBowler.name}
                      </p>
                      <p className="font-mono text-xs text-[#64748b]">
                        {sc.topBowler.wickets}-{sc.topBowler.runs} (
                        {sc.topBowler.overs}) &bull; Econ{" "}
                        {sc.topBowler.economy.toFixed(2)}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-semibold text-[#64748b]">
                      Waiting...
                    </p>
                  )}
                </div>

                <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                    Extras Breakdown
                  </p>
                  <p className="mt-1 text-sm font-bold text-[#1e293b]">
                    {sc?.extras?.total ?? 0} total
                  </p>
                  <p className="font-mono text-xs text-[#64748b]">
                    WD {sc?.extras?.wd ?? 0} &bull; NB {sc?.extras?.nb ?? 0}{" "}
                    &bull; B {sc?.extras?.b ?? 0} &bull; LB{" "}
                    {sc?.extras?.lb ?? 0}
                  </p>
                </div>
              </div>

              {/* Expandable Full Scorecard Table */}
              {sc && (sc.batters?.length > 0 || sc.bowlers?.length > 0) && (
                <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9]">
                  <button
                    type="button"
                    onClick={() => setShowScorecardTable((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-[#1e293b] transition hover:bg-[#ebf0f6] rounded-2xl"
                  >
                    <span>
                      Full Innings {sc.currentInnings} Scorecard ({sc.batters.length} batters &bull; {sc.bowlers.length} bowlers)
                    </span>
                    {showScorecardTable ? (
                      <ChevronUp className="h-4 w-4 text-[#64748b]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[#64748b]" />
                    )}
                  </button>

                  {showScorecardTable && (
                    <div className="grid gap-4 border-t border-[#dce3ec] p-4 md:grid-cols-2">
                      <div className="overflow-x-auto rounded-xl bg-white p-3 border border-[#dce3ec]">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#ebf0f6] text-[10px] uppercase tracking-wider text-[#94a3b8]">
                              <th className="pb-2 font-semibold">Batter</th>
                              <th className="pb-2 text-right font-semibold">R</th>
                              <th className="pb-2 text-right font-semibold">B</th>
                              <th className="pb-2 text-right font-semibold">4s/6s</th>
                              <th className="pb-2 text-right font-semibold">SR</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f4f6f9] font-mono">
                            {sc.batters.map((b) => (
                              <tr key={b.name}>
                                <td className="py-1.5 font-sans font-semibold text-[#1e293b]">
                                  {b.name}
                                  {!b.out && <span className="text-[#10b981]"> *</span>}
                                </td>
                                <td className="py-1.5 text-right font-bold text-[#1e293b]">{b.runs}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{b.balls}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{b.fours}/{b.sixes}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{b.strikeRate}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="overflow-x-auto rounded-xl bg-white p-3 border border-[#dce3ec]">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#ebf0f6] text-[10px] uppercase tracking-wider text-[#94a3b8]">
                              <th className="pb-2 font-semibold">Bowler</th>
                              <th className="pb-2 text-right font-semibold">O</th>
                              <th className="pb-2 text-right font-semibold">R</th>
                              <th className="pb-2 text-right font-semibold">W</th>
                              <th className="pb-2 text-right font-semibold">ECON</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f4f6f9] font-mono">
                            {sc.bowlers.map((bw) => (
                              <tr key={bw.name}>
                                <td className="py-1.5 font-sans font-semibold text-[#1e293b]">{bw.name}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{bw.overs}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{bw.runs}</td>
                                <td className="py-1.5 text-right font-bold text-[#2563eb]">{bw.wickets}</td>
                                <td className="py-1.5 text-right text-[#64748b]">{bw.economy.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-[#1e293b]">
                      Ball-by-Ball Feed
                    </h3>
                    <p className="text-xs text-[#64748b]">
                      Click any ball to replay its shot vector on the wagon wheel.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#ebf0f6] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#64748b]">
                    {recentBalls.length} shown
                  </span>
                </div>

                {recentBalls.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f4f6f9] p-6 text-center text-sm text-[#64748b]">
                    No deliveries recorded yet in this innings.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {recentBalls.slice(0, 12).map((ball) => {
                      const isSelected = focusedBall?.seq === ball.seq;
                      return (
                        <li key={ball.seq}>
                          <button
                            type="button"
                            onClick={() => setSelectedSeq(ball.seq)}
                            className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                              isSelected
                                ? "border-[#2563eb] bg-[#eff6ff]"
                                : "border-[#dce3ec] bg-[#f4f6f9] hover:bg-white"
                            }`}
                          >
                            <span
                              className={`inline-flex h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border px-2 font-mono text-xs font-bold ${getBallStyle(ball.code)}`}
                            >
                              {ball.code}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono text-xs font-bold text-[#1e293b]">
                                  {ball.overNo}.{ball.ballInOver ?? "•"}
                                </span>
                                <span className="text-xs font-semibold text-[#2563eb]">
                                  {ball.bowler} to {ball.batter}
                                </span>
                                {ball.commentary && (
                                  <span className="rounded-full bg-[#dbeafe] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#1d4ed8]">
                                    AI
                                  </span>
                                )}
                                <span className="ml-auto font-mono text-[10px] font-semibold text-[#94a3b8]">
                                  #{ball.seq}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-[#475569]">
                                {ball.commentary || ball.description}
                              </p>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          ) : activeTab === "predict" ? (
            <PredictPanel
              matchId={DEFAULT_MATCH_ID}
              scorecard={sc}
              user={user}
              token={token}
              leaderboardTick={leaderboardTick}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          ) : activeTab === "chat" ? (
            <ChatPanel
              matchId={DEFAULT_MATCH_ID}
              user={user}
              token={token}
              incomingChat={incomingChat}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          ) : (
            <AskPanel
              matchId={DEFAULT_MATCH_ID}
              token={token}
              incomingSummary={incomingSummary}
            />
          )}
        </section>
      </main>

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </div>
  );
}
