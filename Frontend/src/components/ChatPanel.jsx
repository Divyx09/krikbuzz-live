"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, ShieldAlert } from "lucide-react";
import { ApiError, fetchChatHistory, sendChatMessage } from "@/lib/api";

export function ChatPanel({
  matchId,
  user,
  token,
  incomingChat,
  onOpenAuth,
}) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    let active = true;
    fetchChatHistory(matchId, 50)
      .then((data) => {
        if (!active) return;
        setMessages(data.messages || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [matchId]);

  useEffect(() => {
    if (!incomingChat || !incomingChat.id) return;
    setMessages((prev) => {
      if (prev.some((m) => m.id === incomingChat.id)) return prev;
      return [...prev, incomingChat].slice(-100);
    });
  }, [incomingChat]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await sendChatMessage(matchId, trimmed, token);
      if (res.message?.id) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === res.message.id)) return prev;
          return [...prev, res.message].slice(-100);
        });
      }
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError({ kind: "rate", text: err.message });
        } else if (err.status === 422) {
          setError({
            kind: "blocked",
            text: `Blocked by moderation: ${err.data?.reason || err.message}`,
          });
        } else {
          setError({ kind: "error", text: err.message });
        }
      } else {
        setError({ kind: "error", text: "Unable to send message right now." });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#dbeafe] text-[#2563eb]">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#1e293b]">Fan Chat</h3>
            <p className="text-xs text-[#64748b]">
              Live WebSocket room &bull; 5 msgs / 10s limit &bull; moderated
            </p>
          </div>
        </div>
        <span className="rounded-full bg-[#ebf0f6] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#64748b]">
          {messages.length} msgs
        </span>
      </div>

      <div className="h-72 overflow-y-auto rounded-2xl border border-[#dce3ec] bg-[#f4f6f9] p-3.5">
        {!loaded ? (
          <div className="space-y-2">
            <div className="h-12 animate-pulse rounded-xl bg-[#ebf0f6]" />
            <div className="h-12 animate-pulse rounded-xl bg-[#ebf0f6]" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-[#64748b]">
            No messages yet — kick off the match banter!
          </div>
        ) : (
          <ul className="space-y-2">
            {messages.map((msg) => {
              const isMine = user && msg.userId === user.id;
              return (
                <li
                  key={msg.id}
                  className={`kb-tab-enter rounded-2xl border px-3.5 py-2.5 ${
                    isMine
                      ? "border-[#bfdbfe] bg-[#eff6ff]"
                      : "border-[#dce3ec] bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#2563eb]">
                      {msg.userName}
                      {isMine ? " (you)" : ""}
                    </span>
                    <span className="font-mono text-[10px] text-[#94a3b8]">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-sm text-[#1e293b]">
                    {msg.text}
                  </p>
                </li>
              );
            })}
            <div ref={bottomRef} />
          </ul>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            error.kind === "rate"
              ? "border-[#f59e0b]/40 bg-[#fef3c7] text-[#92400e]"
              : "border-[#ef4444]/30 bg-[#fee2e2] text-[#b91c1c]"
          }`}
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error.text}</span>
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-center gap-2">
        <input
          type="text"
          maxLength={280}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            user
              ? "Drop your match reaction..."
              : "Sign in to join the live fan chat..."
          }
          className="flex-1 rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3.5 py-2.5 text-sm text-[#1e293b] placeholder:text-[#94a3b8] transition focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
        />
        <span className="hidden font-mono text-[11px] text-[#94a3b8] sm:inline">
          {text.length}/280
        </span>
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {user ? (sending ? "Sending" : "Send") : "Sign In"}
        </button>
      </form>
    </div>
  );
}
