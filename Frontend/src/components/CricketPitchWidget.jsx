"use client";

import { useEffect, useState } from "react";
import { FastForward, ShieldCheck, Zap } from "lucide-react";

const FIELD_ZONES = [
  { id: "third-man", label: "Third Man", short: "3M", x: 214, y: 44 },
  { id: "point", label: "Point", short: "PT", x: 234, y: 106 },
  { id: "cover", label: "Cover", short: "CV", x: 214, y: 168 },
  { id: "long-off", label: "Long-Off", short: "LO", x: 162, y: 194 },
  { id: "long-on", label: "Long-On", short: "LN", x: 98, y: 194 },
  { id: "mid-wicket", label: "Mid-Wicket", short: "MW", x: 46, y: 162 },
  { id: "square-leg", label: "Square Leg", short: "SL", x: 28, y: 106 },
  { id: "fine-leg", label: "Fine Leg", short: "FL", x: 48, y: 44 },
];

const PITCH_LENGTHS = [
  {
    id: "yorker",
    label: "Yorker",
    zoneStart: 196,
    zoneWidth: 32,
    bounceX: 186,
    color: "#ef4444",
    soft: "#fee2e2",
    note: "Right in the blockhole — stumps under immediate threat.",
  },
  {
    id: "full",
    label: "Full",
    zoneStart: 158,
    zoneWidth: 38,
    bounceX: 152,
    color: "#10b981",
    soft: "#d1fae5",
    note: "Inviting half-volley — ideal length for a cover drive.",
  },
  {
    id: "good",
    label: "Good",
    zoneStart: 112,
    zoneWidth: 46,
    bounceX: 112,
    color: "#2563eb",
    soft: "#dbeafe",
    note: "Hard length seam-up — forces uncertainty on off stump.",
  },
  {
    id: "short",
    label: "Short",
    zoneStart: 68,
    zoneWidth: 44,
    bounceX: 72,
    color: "#f59e0b",
    soft: "#fef3c7",
    note: "Dug in short — batters rock back looking to pull.",
  },
];

export function getBallStyle(code) {
  if (!code) return "bg-[#ebf0f6] text-[#475569] border-[#cbd5e1]";
  if (code === "W") return "bg-[#ef4444] text-white border-[#ef4444]";
  if (code === "6") return "bg-[#2563eb] text-white border-[#2563eb]";
  if (code === "4") return "bg-[#10b981] text-white border-[#10b981]";
  if (code.startsWith("WD") || code.startsWith("NB")) {
    return "bg-[#fef3c7] text-[#b45309] border-[#f59e0b]";
  }
  if (code === "1" || code === "2" || code.startsWith("B") || code.startsWith("LB")) {
    return "bg-[#fef3c7] text-[#92400e] border-[#f59e0b]";
  }
  return "bg-[#ebf0f6] text-[#475569] border-[#cbd5e1]";
}

function getBarHeight(runs, isWicket) {
  if (isWicket) return 60;
  if (runs >= 6) return 100;
  if (runs >= 4) return 76;
  if (runs >= 2) return 44;
  if (runs >= 1) return 28;
  return 14;
}

function getBarColor(code, isWicket) {
  if (isWicket || code === "W") return "#ef4444";
  if (code === "6") return "#2563eb";
  if (code === "4") return "#10b981";
  if (code && code !== "0") return "#f59e0b";
  return "#cbd5e1";
}

export function CricketPitchWidget({
  currentOverBalls = [],
  focusedBall = null,
  currentOverNo = 0,
  isAdmin = false,
  simulating = false,
  onSimulate = null,
}) {
  const [viewMode, setViewMode] = useState("wheel");
  const [manualZoneId, setManualZoneId] = useState(null);
  const [selectedLength, setSelectedLength] = useState(PITCH_LENGTHS[1]);
  const [shotKey, setShotKey] = useState(0);
  const [deliveryKey, setDeliveryKey] = useState(0);

  const [coinSide, setCoinSide] = useState("HEADS");
  const [coinFlipping, setCoinFlipping] = useState(false);
  const [tossHistory, setTossHistory] = useState([]);
  const [tossDecision, setTossDecision] = useState(null);

  // Sync wagon wheel smoothly whenever a new live delivery arrives or a ball row is clicked.
  useEffect(() => {
    if (!focusedBall) return;
    setManualZoneId(null);
    setShotKey((k) => k + 1);
    setDeliveryKey((k) => k + 1);
  }, [focusedBall?.seq]);

  const activeZoneId = manualZoneId || focusedBall?.shotZone || "cover";
  const selectedZone =
    FIELD_ZONES.find((z) => z.id === activeZoneId) ?? FIELD_ZONES[2];

  const badgeCode = manualZoneId ? "·" : focusedBall?.code || "0";
  const isWicketActive = !manualZoneId && Boolean(focusedBall?.isWicket);
  const overRuns = currentOverBalls.reduce((sum, b) => sum + (b.runs || 0), 0);
  const overWickets = currentOverBalls.filter((b) => b.isWicket).length;

  function handleSelectZone(zone) {
    setManualZoneId(zone.id);
    setShotKey((k) => k + 1);
  }

  function handleSelectLength(len) {
    setSelectedLength(len);
    setDeliveryKey((k) => k + 1);
  }

  function handleFlipCoin() {
    if (coinFlipping) return;
    setCoinFlipping(true);
    setTossDecision(null);

    const nextSide = Math.random() < 0.5 ? "HEADS" : "TAILS";
    const team = nextSide === "HEADS" ? "Mumbai Strikers" : "Chennai Kings";
    const choice = Math.random() < 0.5 ? "bat first" : "bowl first";

    window.setTimeout(() => {
      setCoinSide(nextSide);
      setTossHistory((prev) => [nextSide[0], ...prev].slice(0, 6));
      setTossDecision(`${team} win the toss and choose to ${choice}.`);
      setCoinFlipping(false);
    }, 680);
  }

  const displaySlots =
    currentOverBalls.length > 6
      ? currentOverBalls.slice(-6)
      : [
          ...currentOverBalls,
          ...Array.from({ length: Math.max(0, 6 - currentOverBalls.length) }),
        ];

  return (
    <section
      aria-label="Live cricket visualization deck"
      className="grid gap-4 md:grid-cols-2"
    >
      {/* Left Card: Live Radar Wagon Wheel / 22-Yard Pitch */}
      <div className="flex flex-col rounded-3xl border border-[#dce3ec] bg-white p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="relative grid grid-cols-2 rounded-2xl bg-[#ebf0f6] p-1">
            <div
              aria-hidden="true"
              className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-xl bg-white transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                viewMode === "pitch" ? "translate-x-full" : "translate-x-0"
              }`}
            />
            <button
              type="button"
              onClick={() => setViewMode("wheel")}
              className={`relative z-10 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === "wheel"
                  ? "text-[#2563eb]"
                  : "text-[#64748b] hover:text-[#1e293b]"
              }`}
            >
              Wagon Wheel
            </button>
            <button
              type="button"
              onClick={() => setViewMode("pitch")}
              className={`relative z-10 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                viewMode === "pitch"
                  ? "text-[#2563eb]"
                  : "text-[#64748b] hover:text-[#1e293b]"
              }`}
            >
              22-Yard Pitch
            </button>
          </div>

          <span
            key={`badge-${shotKey}`}
            className={`kb-ball-pop inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full border px-2 font-mono text-xs font-bold ${getBallStyle(badgeCode)}`}
          >
            {badgeCode}
          </span>
        </div>

        {viewMode === "wheel" ? (
          <div className="kb-tab-enter flex-1">
            <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-3">
              <svg
                viewBox="0 0 262 222"
                className="mx-auto h-56 w-full max-w-[320px]"
                role="img"
                aria-label="Live cricket wagon wheel with clickable field zones"
              >
                <ellipse
                  cx="131"
                  cy="111"
                  rx="119"
                  ry="100"
                  fill="#ffffff"
                  stroke="#dce3ec"
                  strokeWidth="2"
                />
                <ellipse
                  cx="131"
                  cy="111"
                  rx="110"
                  ry="91"
                  fill="#d1fae5"
                  stroke="#10b981"
                  strokeWidth="2"
                />
                <g className="kb-orbit-slow">
                  <ellipse
                    cx="131"
                    cy="111"
                    rx="84"
                    ry="84"
                    fill="none"
                    stroke="#6ee7b7"
                    strokeWidth="1.5"
                    strokeDasharray="6 14"
                  />
                </g>
                <ellipse
                  cx="131"
                  cy="111"
                  rx="64"
                  ry="52"
                  fill="#ecfdf5"
                  stroke="#10b981"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />
                <rect
                  x="120"
                  y="81"
                  width="22"
                  height="60"
                  rx="4"
                  fill="#fef3c7"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                />
                <line x1="118" y1="91" x2="144" y2="91" stroke="#ffffff" strokeWidth="2" />
                <line x1="118" y1="131" x2="144" y2="131" stroke="#ffffff" strokeWidth="2" />

                <g
                  key={`stumps-${shotKey}`}
                  className={isWicketActive ? "kb-stumps-shake" : ""}
                >
                  <rect
                    x="126"
                    y="83"
                    width="2.5"
                    height="8"
                    rx="1"
                    fill={isWicketActive ? "#ef4444" : "#1e293b"}
                  />
                  <rect
                    x="130"
                    y="83"
                    width="2.5"
                    height="8"
                    rx="1"
                    fill={isWicketActive ? "#ef4444" : "#1e293b"}
                  />
                  <rect
                    x="134"
                    y="83"
                    width="2.5"
                    height="8"
                    rx="1"
                    fill={isWicketActive ? "#ef4444" : "#1e293b"}
                  />
                  <rect
                    x="126"
                    y="81"
                    width="5"
                    height="2"
                    rx="1"
                    fill={isWicketActive ? "#ef4444" : "#f59e0b"}
                    className={isWicketActive ? "kb-bail-left" : ""}
                  />
                  <rect
                    x="131.5"
                    y="81"
                    width="5"
                    height="2"
                    rx="1"
                    fill={isWicketActive ? "#ef4444" : "#f59e0b"}
                    className={isWicketActive ? "kb-bail-right" : ""}
                  />
                </g>

                <line
                  key={`shot-${shotKey}`}
                  x1="131"
                  y1="106"
                  x2={selectedZone.x}
                  y2={selectedZone.y}
                  stroke={
                    isWicketActive
                      ? "#ef4444"
                      : badgeCode === "6"
                        ? "#2563eb"
                        : "#10b981"
                  }
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  className="kb-draw-line"
                />

                <circle
                  key={`ripple-${shotKey}`}
                  cx={selectedZone.x}
                  cy={selectedZone.y}
                  r="12"
                  fill="none"
                  stroke={isWicketActive ? "#ef4444" : "#2563eb"}
                  strokeWidth="2.5"
                  className="kb-zone-ripple"
                />

                {FIELD_ZONES.map((zone) => {
                  const active = zone.id === selectedZone.id;
                  const activeFill = isWicketActive
                    ? "#ef4444"
                    : badgeCode === "6"
                      ? "#2563eb"
                      : "#10b981";
                  return (
                    <g
                      key={zone.id}
                      onClick={() => handleSelectZone(zone)}
                      role="button"
                      tabIndex={0}
                      aria-label={zone.label}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSelectZone(zone);
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      <circle
                        cx={zone.x}
                        cy={zone.y}
                        r={active ? 15 : 12.5}
                        fill={active ? activeFill : "#ffffff"}
                        stroke={active ? "#ffffff" : "#94a3b8"}
                        strokeWidth={active ? 2.5 : 1.5}
                        style={{
                          transition: "all 220ms cubic-bezier(0.22, 1, 0.36, 1)",
                        }}
                      />
                      <text
                        x={zone.x}
                        y={zone.y + 3.5}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="700"
                        fill={active ? "#ffffff" : "#1e293b"}
                        className="pointer-events-none select-none font-mono"
                      >
                        {zone.short}
                      </text>
                    </g>
                  );
                })}

                <circle
                  cx="131"
                  cy="106"
                  r="5"
                  fill="#ef4444"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              </svg>
            </div>

            <div className="mt-3 rounded-2xl bg-[#f4f6f9] px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#2563eb]">
                  {selectedZone.label}
                  {!manualZoneId && focusedBall ? ` · Seq #${focusedBall.seq}` : ""}
                </p>
                {manualZoneId && focusedBall && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualZoneId(null);
                      setShotKey((k) => k + 1);
                    }}
                    className="text-[11px] font-semibold text-[#2563eb] hover:underline"
                  >
                    Follow live
                  </button>
                )}
              </div>
              <p className="mt-1 text-sm text-[#475569]">
                {!manualZoneId && focusedBall
                  ? focusedBall.description
                  : `Inspecting ${selectedZone.label}. Tap any ball in the feed below to replay its shot vector.`}
              </p>
            </div>
          </div>
        ) : (
          <div className="kb-tab-enter flex-1">
            <div className="rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-3">
              <svg
                viewBox="0 0 262 222"
                className="mx-auto h-56 w-full max-w-[320px]"
                role="img"
                aria-label="Interactive 22-yard bowling corridor"
              >
                <rect
                  x="10"
                  y="14"
                  width="242"
                  height="194"
                  rx="16"
                  fill="#ffffff"
                  stroke="#dce3ec"
                  strokeWidth="1.5"
                />
                <circle cx="212" cy="48" r="22" fill="#dbeafe" />
                <rect x="26" y="42" width="44" height="8" rx="4" fill="#ebf0f6" />
                <rect x="26" y="56" width="28" height="8" rx="4" fill="#d1fae5" />
                <rect x="22" y="138" width="218" height="52" rx="12" fill="#d1fae5" />
                <rect
                  x="32"
                  y="148"
                  width="198"
                  height="26"
                  rx="6"
                  fill="#fef3c7"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                />

                {PITCH_LENGTHS.map((len) => {
                  const active = len.id === selectedLength.id;
                  return (
                    <g
                      key={len.id}
                      onClick={() => handleSelectLength(len)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSelectLength(len);
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      <rect
                        x={len.zoneStart}
                        y="148"
                        width={len.zoneWidth}
                        height="26"
                        fill={active ? len.color : len.soft}
                        opacity={active ? 0.92 : 0.65}
                        style={{ transition: "all 220ms ease" }}
                      />
                      <text
                        x={len.zoneStart + len.zoneWidth / 2}
                        y="165"
                        textAnchor="middle"
                        fontSize="8"
                        fontWeight="700"
                        fill={active ? "#ffffff" : "#1e293b"}
                        className="pointer-events-none font-mono"
                      >
                        {len.label.toUpperCase()}
                      </text>
                    </g>
                  );
                })}

                <rect x="28" y="114" width="3.5" height="34" rx="1.5" fill="#1e293b" />
                <rect x="228" y="114" width="3.5" height="34" rx="1.5" fill="#1e293b" />
                <rect x="227" y="111" width="6" height="3" rx="1.5" fill="#f59e0b" />

                <path
                  key={`arc-${deliveryKey}`}
                  d={`M 32 104 Q ${(32 + selectedLength.bounceX) / 2} 102 ${selectedLength.bounceX} 146 Q ${(selectedLength.bounceX + 230) / 2} 122 230 128`}
                  fill="none"
                  stroke={selectedLength.color}
                  strokeWidth="3"
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                  className="kb-draw-line"
                />

                <circle
                  key={`ball-${deliveryKey}`}
                  cx="32"
                  cy="146"
                  r="6"
                  fill="#ef4444"
                  stroke="#ffffff"
                  strokeWidth="2"
                  style={{ "--kb-bounce-x": `${selectedLength.bounceX - 32}px` }}
                  className="kb-pitch-delivery"
                />

                <circle cx={selectedLength.bounceX} cy="148" r="4" fill={selectedLength.color} />
              </svg>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {PITCH_LENGTHS.map((len) => {
                const active = len.id === selectedLength.id;
                return (
                  <button
                    key={len.id}
                    type="button"
                    onClick={() => handleSelectLength(len)}
                    className={`rounded-xl border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-[#2563eb] bg-[#2563eb] text-white"
                        : "border-[#dce3ec] bg-[#f4f6f9] text-[#475569] hover:bg-[#ebf0f6]"
                    }`}
                  >
                    {len.label}
                  </button>
                );
              })}
            </div>

            <p className="mt-2.5 text-sm text-[#475569]">{selectedLength.note}</p>
          </div>
        )}
      </div>

      {/* Right Column: Live Over Strip + Momentum + Toss Coin */}
      <div className="flex flex-col gap-4">
        <div className="rounded-3xl border border-[#dce3ec] bg-white p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#94a3b8]">
                Over {currentOverNo + 1} Live Tracker
              </p>
              <h3 className="text-base font-bold text-[#1e293b]">
                <span
                  key={`over-runs-${overRuns}-${currentOverBalls.length}`}
                  className="kb-score-tick inline-block font-mono"
                >
                  {overRuns} run{overRuns === 1 ? "" : "s"}
                </span>{" "}
                <span className="font-mono text-xs font-medium text-[#64748b]">
                  &bull; {overWickets} wkt &bull; {currentOverBalls.length} ball(s)
                </span>
              </h3>
            </div>
            <span className="rounded-full bg-[#d1fae5] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#047857]">
              MongoDB Live
            </span>
          </div>

          <div className="grid grid-cols-6 gap-2">
            {displaySlots.map((ball, idx) => (
              <div
                key={ball ? `live-${ball.seq}` : `empty-${idx}`}
                className={`flex h-11 items-center justify-center rounded-2xl border font-mono text-xs font-bold transition ${
                  ball
                    ? `kb-ball-pop ${getBallStyle(ball.code)}`
                    : "border-dashed border-[#cbd5e1] bg-[#f4f6f9] text-[#94a3b8]"
                }`}
              >
                {ball ? ball.code : "·"}
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-2xl bg-[#f4f6f9] px-3 pb-2.5 pt-3">
            <div className="flex h-14 items-end justify-between gap-2">
              {displaySlots.map((ball, idx) => {
                const height = ball ? getBarHeight(ball.runs, ball.isWicket) : 10;
                return (
                  <div
                    key={ball ? `bar-${ball.seq}` : `bar-e-${idx}`}
                    className="flex h-full flex-1 flex-col items-center justify-end"
                  >
                    <div
                      className={`w-full rounded-t-lg ${ball ? "kb-bar-rise" : ""}`}
                      style={{
                        height: `${height}%`,
                        backgroundColor: ball
                          ? getBarColor(ball.code, ball.isWicket)
                          : "#dce3ec",
                        transition: "height 350ms cubic-bezier(0.22, 1, 0.36, 1)",
                      }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
              <span>Start</span>
              <span>Over Momentum</span>
              <span>Latest</span>
            </div>
          </div>

          {isAdmin && onSimulate && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 rounded-2xl border border-[#bfdbfe] bg-[#eff6ff] px-3 py-2.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#1d4ed8]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Admin
              </span>
              <button
                type="button"
                disabled={simulating}
                onClick={() => onSimulate(1)}
                className="ml-auto inline-flex items-center gap-1 rounded-xl bg-[#2563eb] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                +1 Ball
              </button>
              <button
                type="button"
                disabled={simulating}
                onClick={() => onSimulate(6)}
                className="inline-flex items-center gap-1 rounded-xl bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#059669] disabled:opacity-50"
              >
                <FastForward className="h-3.5 w-3.5" />
                +6 Over
              </button>
            </div>
          )}
        </div>

        {/* Toss Coin Card */}
        <div className="flex flex-1 items-center justify-between gap-4 rounded-3xl border border-[#dce3ec] bg-white p-5">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#94a3b8]">
              Match Toss
            </p>
            <h3 className="mt-0.5 text-sm font-bold text-[#1e293b]">
              {tossDecision || "Flip the coin before the opening over"}
            </h3>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleFlipCoin}
                disabled={coinFlipping}
                className="rounded-xl bg-[#f59e0b] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#d97706] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] disabled:opacity-60"
              >
                {coinFlipping ? "Flipping..." : "Flip Toss Coin"}
              </button>
              {tossHistory.length > 0 && (
                <div className="flex items-center gap-1" aria-label="Recent toss results">
                  {tossHistory.map((h, i) => (
                    <span
                      key={`${i}-${h}`}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                        h === "H"
                          ? "bg-[#dbeafe] text-[#1d4ed8]"
                          : "bg-[#fef3c7] text-[#92400e]"
                      }`}
                    >
                      {h}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleFlipCoin}
            aria-label="Flip cricket toss coin"
            className={`flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-full border-4 border-[#f59e0b] bg-[#fef3c7] text-[#92400e] transition hover:-translate-y-0.5 hover:bg-[#fde68a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b] focus-visible:ring-offset-2 ${
              coinFlipping ? "kb-coin-spin" : ""
            }`}
          >
            <span className="font-mono text-xs font-extrabold tracking-wider">
              {coinSide}
            </span>
            <span className="mt-0.5 text-[9px] font-bold uppercase tracking-widest text-[#b45309]">
              KB XI
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
