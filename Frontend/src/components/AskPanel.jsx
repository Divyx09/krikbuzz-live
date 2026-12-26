"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Mic, MicOff, Send, Sparkles } from "lucide-react";
import { ApiError, askMatch, fetchMatchSummary } from "@/lib/api";

const SUGGESTED_QUESTIONS = [
  "What is the current score?",
  "Who is the top scorer?",
  "Who has the most wickets?",
  "How many boundaries?",
  "How are the recent overs?",
  "What is the weather?",
];

export function AskPanel({ matchId, token, incomingSummary }) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  const [entries, setEntries] = useState([]);
  const [summary, setSummary] = useState(null);

  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);

  useEffect(() => {
    const SpeechRec =
      typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : null;
    setVoiceSupported(Boolean(SpeechRec));

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchMatchSummary(matchId)
      .then((res) => {
        if (active && res.summary) setSummary(res.summary);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [matchId]);

  useEffect(() => {
    if (incomingSummary) {
      setSummary(incomingSummary);
    }
  }, [incomingSummary]);

  async function submitQuestion(text) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;

    setAsking(true);
    setError(null);
    try {
      const res = await askMatch(matchId, trimmed, token);
      setEntries((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          question: trimmed,
          answer: res.answer,
          source: res.source,
          snapshot: res.factsSnapshot,
        },
        ...prev,
      ]);
      setQuestion("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to reach the grounded Q&A service."
      );
    } finally {
      setAsking(false);
    }
  }

  function handleToggleVoice() {
    const SpeechRec =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setListening(true);
      setError(null);
    };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    recognition.onerror = () => {
      setError("Voice input couldn't capture audio. Please type your question.");
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#dbeafe] text-[#2563eb]">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#1e293b]">Ask the Match</h3>
            <p className="text-xs text-[#64748b]">
              Answers strictly from verified MATCH_FACTS — refuses unsupported questions.
            </p>
          </div>
        </div>
        <span className="rounded-full bg-[#d1fae5] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#047857]">
          Grounded AI
        </span>
      </div>

      {/* G2: Latest 3-Highlight Innings Summary */}
      {summary && Array.isArray(summary.highlights) && (
        <div className="rounded-2xl border border-[#bfdbfe] bg-[#eff6ff] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#1d4ed8]">
              Innings {summary.innings} Summary &bull; {summary.battingTeam} ({summary.score} in {summary.overs} ov)
            </p>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#2563eb]">
              {summary.source === "gemini" ? "Gemini" : "Verified Facts"}
            </span>
          </div>
          <ul className="space-y-1.5">
            {summary.highlights.map((line, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-xs leading-relaxed text-[#1e293b]"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Suggestion chips */}
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={asking}
            onClick={() => submitQuestion(q)}
            className="rounded-full border border-[#dce3ec] bg-[#f4f6f9] px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#2563eb] hover:bg-[#eff6ff] hover:text-[#1d4ed8] disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          maxLength={400}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, wickets, boundaries, target..."
          className="flex-1 rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3.5 py-2.5 text-sm text-[#1e293b] placeholder:text-[#94a3b8] transition focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
        />
        {voiceSupported && (
          <button
            type="button"
            onClick={handleToggleVoice}
            aria-label={listening ? "Stop voice input" : "Ask by voice"}
            title={listening ? "Listening... click to stop" : "Ask by voice"}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] ${
              listening
                ? "border-[#ef4444] bg-[#ef4444] text-white"
                : "border-[#dce3ec] bg-[#f4f6f9] text-[#475569] hover:border-[#2563eb] hover:text-[#2563eb]"
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}
        <button
          type="submit"
          disabled={asking || question.trim().length < 2}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {asking ? "Checking" : "Ask"}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#ef4444]/30 bg-[#fee2e2] px-3.5 py-2.5 text-xs font-semibold text-[#b91c1c]"
        >
          {error}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f4f6f9] p-6 text-center text-sm text-[#64748b]">
          Tap any prompt above{voiceSupported ? ", use the mic button," : ""} or type your own question. Try &ldquo;What is the weather?&rdquo; to verify grounded refusal.
        </div>
      ) : (
        <ul className="space-y-3">
          {entries.map((item) => (
            <li
              key={item.id}
              className="kb-tab-enter rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-4"
            >
              <p className="text-xs font-bold text-[#2563eb]">Q: {item.question}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-[#1e293b]">
                {item.answer}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">
                <span className="rounded-full border border-[#dce3ec] bg-white px-2 py-0.5">
                  {item.source === "gemini" ? "Gemini" : "Grounded Local"}
                </span>
                {item.snapshot && (
                  <span className="font-mono">
                    Snapshot: {item.snapshot.score} ({item.snapshot.overs} ov, CRR{" "}
                    {Number(item.snapshot.runRate).toFixed(2)}, Seq #{item.snapshot.lastSeq})
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
