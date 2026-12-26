"use client";

import { useCallback, useEffect, useState } from "react";
import { Award, CheckCircle2, Lock, Trophy } from "lucide-react";
import {
  ApiError,
  fetchLeaderboard,
  fetchMyPredictions,
  submitPrediction,
} from "@/lib/api";

const BUCKET_OPTIONS = [
  { id: "0-5", label: "0–5 Runs", hint: "Tight bowling over" },
  { id: "6-10", label: "6–10 Runs", hint: "Steady rotation" },
  { id: "11+", label: "11+ Runs", hint: "Big hitting over" },
];

export function PredictPanel({
  matchId,
  scorecard,
  user,
  token,
  leaderboardTick,
  onOpenAuth,
}) {
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [nextOpenOver, setNextOpenOver] = useState(null);
  const [selectedOver, setSelectedOver] = useState(null);
  const [selectedBucket, setSelectedBucket] = useState("6-10");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadData = useCallback(async () => {
    try {
      const lbRes = await fetchLeaderboard(matchId);
      setLeaderboard(lbRes.leaderboard || []);
    } catch {
      // Leave previous leaderboard visible on transient failure.
    }

    if (token) {
      try {
        const meRes = await fetchMyPredictions(matchId, token);
        setMyPredictions(meRes.predictions || []);
        setNextOpenOver(meRes.nextOpenOver);
        setSelectedOver((prev) => {
          if (meRes.nextOpenOver === null) return null;
          if (prev === null || prev < meRes.nextOpenOver) return meRes.nextOpenOver;
          return prev;
        });
      } catch {
        // Ignore transient failure.
      }
    } else {
      setMyPredictions([]);
      const fallbackNext = scorecard ? Math.min(scorecard.maxOvers - 1, scorecard.currentOverNo + 1) : 0;
      setNextOpenOver(fallbackNext);
      setSelectedOver(fallbackNext);
    }
  }, [matchId, token, scorecard?.maxOvers, scorecard?.currentOverNo]);

  useEffect(() => {
    void loadData();
  }, [loadData, leaderboardTick]);

  const currentInnings = scorecard?.currentInnings ?? 1;
  const maxOvers = scorecard?.maxOvers ?? 20;
  const upcomingOvers =
    nextOpenOver !== null
      ? [nextOpenOver, nextOpenOver + 1, nextOpenOver + 2].filter(
          (ov) => ov < maxOvers
        )
      : [];

  async function handleSubmit() {
    if (!token) {
      onOpenAuth();
      return;
    }
    if (selectedOver === null) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await submitPrediction(
        matchId,
        {
          innings: currentInnings,
          over: selectedOver,
          bucket: selectedBucket,
        },
        token
      );
      setFeedback({
        kind: "ok",
        text: `Locked in ${selectedBucket} runs for Over ${selectedOver + 1}!`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? err.message : "Failed to submit prediction",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Prediction Card */}
      <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#2563eb]">
              Innings {currentInnings} &bull; Over Prediction
            </p>
            <h3 className="text-base font-bold text-[#1e293b]">
              Call the runs before the over starts
            </h3>
          </div>
          <span className="rounded-full bg-[#fef3c7] px-3 py-1 text-[11px] font-bold text-[#92400e]">
            10 exact &bull; 3 adjacent &bull; 0 miss
          </span>
        </div>

        {upcomingOvers.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#dce3ec] bg-white px-4 py-3 text-sm text-[#64748b]">
            <Lock className="h-4 w-4 text-[#94a3b8]" />
            All overs in this innings are locked. Next innings opens shortly.
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#64748b]">
                Select over:
              </span>
              {upcomingOvers.map((ov) => {
                const active = selectedOver === ov;
                return (
                  <button
                    key={ov}
                    type="button"
                    onClick={() => {
                      setSelectedOver(ov);
                      setFeedback(null);
                    }}
                    className={`rounded-xl border px-3 py-1.5 font-mono text-xs font-bold transition ${
                      active
                        ? "border-[#2563eb] bg-[#2563eb] text-white"
                        : "border-[#dce3ec] bg-white text-[#475569] hover:border-[#94a3b8]"
                    }`}
                  >
                    Over {ov + 1}
                  </button>
                );
              })}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              {BUCKET_OPTIONS.map((b) => {
                const active = selectedBucket === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBucket(b.id)}
                    className={`rounded-2xl border p-3.5 text-left transition ${
                      active
                        ? "border-[#10b981] bg-[#ecfdf5]"
                        : "border-[#dce3ec] bg-white hover:border-[#94a3b8]"
                    }`}
                  >
                    <p
                      className={`font-mono text-sm font-bold ${
                        active ? "text-[#047857]" : "text-[#1e293b]"
                      }`}
                    >
                      {b.label}
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748b]">{b.hint}</p>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              {feedback ? (
                <p
                  role="alert"
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                    feedback.kind === "ok"
                      ? "bg-[#d1fae5] text-[#047857]"
                      : "bg-[#fee2e2] text-[#b91c1c]"
                  }`}
                >
                  {feedback.text}
                </p>
              ) : (
                <p className="text-xs text-[#64748b]">
                  {user
                    ? `One pick per over. Locks when ball 1 of Over ${(selectedOver ?? 0) + 1} is bowled.`
                    : "Sign in as a fan to lock in predictions and earn points."}
                </p>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="rounded-xl bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-60"
              >
                {user
                  ? submitting
                    ? "Saving..."
                    : `Lock ${selectedBucket} (Over ${(selectedOver ?? 0) + 1})`
                  : "Sign In to Predict"}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Bottom 2-column grid: Your Picks + Live Leaderboard */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-[#dce3ec] bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#10b981]" />
            <h4 className="text-sm font-bold text-[#1e293b]">Your Picks</h4>
          </div>

          {!user ? (
            <p className="rounded-xl bg-[#f4f6f9] p-4 text-xs text-[#64748b]">
              Sign in to track your predictions and points.
            </p>
          ) : myPredictions.length === 0 ? (
            <p className="rounded-xl bg-[#f4f6f9] p-4 text-xs text-[#64748b]">
              No predictions submitted yet — pick an upcoming over above!
            </p>
          ) : (
            <ul className="space-y-2">
              {myPredictions.slice(0, 8).map((p) => {
                const scored = p.pointsAwarded !== null;
                return (
                  <li
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3 py-2"
                  >
                    <div>
                      <p className="font-mono text-xs font-bold text-[#1e293b]">
                        Inn {p.innings} &bull; Over {p.over + 1}{" "}
                        <span className="text-[#2563eb]">({p.bucket})</span>
                      </p>
                      <p className="text-[11px] text-[#64748b]">
                        {scored
                          ? `Actual: ${p.actualRuns} runs (${p.actualBucket})`
                          : "Awaiting over completion"}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                        !scored
                          ? "bg-[#ebf0f6] text-[#64748b]"
                          : p.pointsAwarded === 10
                            ? "bg-[#10b981] text-white"
                            : p.pointsAwarded === 3
                              ? "bg-[#fef3c7] text-[#92400e]"
                              : "bg-[#fee2e2] text-[#b91c1c]"
                      }`}
                    >
                      {scored ? `+${p.pointsAwarded} pts` : "Pending"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-[#dce3ec] bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[#f59e0b]" />
            <h4 className="text-sm font-bold text-[#1e293b]">Live Leaderboard</h4>
          </div>

          {leaderboard.length === 0 ? (
            <p className="rounded-xl bg-[#f4f6f9] p-4 text-xs text-[#64748b]">
              No predictions scored yet. Be the first on the board!
            </p>
          ) : (
            <ul className="space-y-2">
              {leaderboard.slice(0, 10).map((row) => (
                <li
                  key={row.userId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                        row.rank === 1
                          ? "bg-[#f59e0b] text-white"
                          : "bg-white text-[#475569] border border-[#dce3ec]"
                      }`}
                    >
                      {row.rank === 1 ? <Award className="h-3.5 w-3.5" /> : row.rank}
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#1e293b]">{row.name}</p>
                      <p className="font-mono text-[10px] text-[#64748b]">
                        {row.scoredCount} scored &bull; {row.exactHits} exact
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold text-[#2563eb]">
                    {row.totalPoints} pts
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
