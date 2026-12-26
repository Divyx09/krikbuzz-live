"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useAuth } from "./AuthContext";

export function AuthModal({ open, onClose }) {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === "login") {
        await login(email.trim(), password);
      } else {
        await signup(name.trim(), email.trim(), password);
      }
      setName("");
      setEmail("");
      setPassword("");
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Could not reach the server. Is the backend running?");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1e293b]/35 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="kb-tab-enter w-full max-w-md overflow-hidden rounded-3xl border border-[#dce3ec] bg-white">
        <div className="flex h-2 w-full">
          <div className="w-1/2 bg-[#2563eb]" />
          <div className="w-1/4 bg-[#10b981]" />
          <div className="w-1/4 bg-[#f59e0b]" />
        </div>

        <div className="p-6">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <h2
                id="auth-modal-title"
                className="text-lg font-bold tracking-tight text-[#1e293b]"
              >
                {mode === "login" ? "Welcome back" : "Join Krikbuzz Live"}
              </h2>
              <p className="mt-0.5 text-sm text-[#64748b]">
                {mode === "login"
                  ? "Sign in to submit over predictions and chat live."
                  : "Create a fan account in seconds."}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close authentication modal"
              className="rounded-xl border border-[#dce3ec] bg-[#f4f6f9] p-1.5 text-[#64748b] transition hover:bg-[#ebf0f6] hover:text-[#1e293b] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="relative mb-5 grid grid-cols-2 rounded-2xl bg-[#ebf0f6] p-1">
            <div
              aria-hidden="true"
              className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-xl bg-white transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                mode === "signup" ? "translate-x-full" : "translate-x-0"
              }`}
            />
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`relative z-10 rounded-xl py-2 text-sm font-semibold transition-colors ${
                mode === "login"
                  ? "text-[#2563eb]"
                  : "text-[#64748b] hover:text-[#1e293b]"
              }`}
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`relative z-10 rounded-xl py-2 text-sm font-semibold transition-colors ${
                mode === "signup"
                  ? "text-[#2563eb]"
                  : "text-[#64748b] hover:text-[#1e293b]"
              }`}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748b]">
                  Name
                </span>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Virat Fan"
                  className="w-full rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3.5 py-2.5 text-sm text-[#1e293b] placeholder:text-[#94a3b8] transition focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </label>
            )}

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748b]">
                Email
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fan@krikbuzz.live"
                className="w-full rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3.5 py-2.5 text-sm text-[#1e293b] placeholder:text-[#94a3b8] transition focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748b]">
                Password
              </span>
              <input
                type="password"
                required
                minLength={mode === "signup" ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "signup" ? "At least 8 characters" : "Enter password"
                }
                className="w-full rounded-xl border border-[#dce3ec] bg-[#f4f6f9] px-3.5 py-2.5 text-sm text-[#1e293b] placeholder:text-[#94a3b8] transition focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              />
            </label>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#ef4444]/30 bg-[#fee2e2] px-3.5 py-2.5 text-sm font-medium text-[#b91c1c]"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-[#2563eb] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1d4ed8] active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting
                ? "Please wait..."
                : mode === "login"
                  ? "Log In"
                  : "Create Fan Account"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
