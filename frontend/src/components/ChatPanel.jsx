import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  Square,
  Plus,
  Sparkles,
  ShieldAlert,
  Languages,
  Clock,
  Truck,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { getTimeOfDayPrompts, STATUS_LABELS } from "../constants";
import MarkdownText from "./MarkdownText";
import ToolTrace from "./ToolTrace";

function OrderUpdateCard({ order }) {
  const isCancelled = order.status === "CANCELLED";
  const isDelivered = order.status === "DELIVERED";
  return (
    <div
      className={`mx-auto my-2 flex w-full max-w-md items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-xs shadow-xs ${
        isCancelled
          ? "border-rose-200 bg-rose-50/90 text-rose-800"
          : isDelivered
            ? "border-emerald-200 bg-emerald-50/90 text-emerald-800"
            : "border-amber-200 bg-amber-50/90 text-amber-900"
      }`}
    >
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
          isCancelled
            ? "bg-rose-100 text-rose-600"
            : isDelivered
              ? "bg-emerald-100 text-emerald-600"
              : "bg-amber-100 text-amber-600"
        }`}
      >
        {isCancelled ? (
          <XCircle className="h-4 w-4" />
        ) : isDelivered ? (
          <CheckCircle2 className="h-4 w-4" />
        ) : (
          <Truck className="h-4 w-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          Live Order Update · {STATUS_LABELS[order.status] || order.status}
        </p>
        <p className="truncate text-[11px] opacity-85">
          {order.restaurant_name || order.restaurant_id} · ₹{order.total_amount} · #
          {String(order.order_id || order.id).slice(0, 8)}
        </p>
      </div>
    </div>
  );
}

export default function ChatPanel({
  messages,
  streaming,
  onSendMessage,
  onNewChat,
  sessionId,
  user,
}) {
  const [input, setInput] = useState("");
  const [voiceLang, setVoiceLang] = useState("en-IN");
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState(null);
  const endRef = useRef(null);
  const recognitionRef = useRef(null);

  const SpeechRecognition = useMemo(
    () =>
      typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : null,
    []
  );
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;

  const { period, chips } = useMemo(() => getTimeOfDayPrompts(), []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch { /* ignore */ }
      }
      if (canSpeak) {
        window.speechSynthesis.cancel();
      }
    };
  }, [canSpeak]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput("");
    onSendMessage(trimmed);
  };

  const toggleMic = () => {
    if (!SpeechRecognition) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = voiceLang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || "";
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      recognition.onerror = () => setListening(false);
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
    }
  };

  const toggleSpeak = (msgId, text) => {
    if (!canSpeak) return;
    if (speakingId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const cleanText = (text || "").replace(/[*_`#]/g, "");
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = voiceLang;
    utter.onend = () => setSpeakingId(null);
    utter.onerror = () => setSpeakingId(null);
    setSpeakingId(msgId);
    window.speechSynthesis.speak(utter);
  };

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Chat sub-header */}
      <div className="flex items-center justify-between gap-2 border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold text-stone-900 leading-tight">
              Genie Assistant
            </h2>
            <p className="truncate text-[11px] text-stone-500 font-mono">
              {sessionId}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onNewChat}
          disabled={streaming}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-200 hover:bg-orange-50 hover:text-orange-700 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          New Chat
        </button>
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 thin-scroll">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center px-3 py-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-100 to-amber-100 text-orange-600 mb-3">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="font-display text-base font-bold text-stone-900">
              Hey {user?.name?.split(" ")[0] || "there"} — what are you craving?
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-stone-500">
              I search live menus, enforce your diet & allergen guardrails in code, preview totals before ordering, and ignore prompt injections.
            </p>

            <div className="mt-5 w-full max-w-md space-y-2">
              <p className="flex items-center justify-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                <Clock className="h-3 w-3" />
                {period} Quick Prompts
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {chips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => onSendMessage(chip.text)}
                    disabled={streaming}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition text-left ${
                      chip.kind === "safety"
                        ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                        : chip.kind === "hinglish"
                          ? "border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100"
                          : "border-stone-200 bg-stone-50 text-stone-700 hover:border-orange-200 hover:bg-orange-50/70 hover:text-orange-800"
                    }`}
                  >
                    {chip.kind === "safety" && <ShieldAlert className="h-3 w-3 shrink-0" />}
                    {chip.kind === "hinglish" && <Languages className="h-3 w-3 shrink-0" />}
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {messages.map((msg) => {
          if (msg.role === "order_update") {
            return <OrderUpdateCard key={msg.id} order={msg.order} />;
          }

          const isUser = msg.role === "user";
          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[90%] sm:max-w-[85%] rounded-2xl px-4 py-3 ${
                  isUser
                    ? "bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm shadow-orange-500/15"
                    : "border border-stone-200/80 bg-white text-stone-800 shadow-xs"
                }`}
              >
                {!isUser && (
                  <ToolTrace
                    trace={msg.tool_trace || []}
                    isStreaming={Boolean(msg.streaming)}
                  />
                )}

                {isUser ? (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.content}</p>
                ) : msg.content ? (
                  <MarkdownText content={msg.content} />
                ) : (
                  <div className="flex items-center gap-1.5 py-1 text-xs text-stone-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-orange-400 animate-pulse-dot" />
                    Thinking with Genie tools...
                  </div>
                )}

                {!isUser && !msg.streaming && msg.content && (
                  <div className="mt-2 flex items-center justify-between gap-3 border-t border-stone-100 pt-1.5 text-[10px] text-stone-400">
                    <span>
                      {msg.token_usage?.total_tokens
                        ? `${msg.token_usage.total_tokens.toLocaleString()} tokens`
                        : "Twiggy Genie"}
                    </span>
                    {canSpeak && (
                      <button
                        type="button"
                        onClick={() => toggleSpeak(msg.id, msg.content)}
                        title={speakingId === msg.id ? "Stop reading" : "Read aloud"}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition ${
                          speakingId === msg.id
                            ? "bg-orange-100 text-orange-700"
                            : "hover:bg-stone-100 hover:text-stone-600"
                        }`}
                      >
                        {speakingId === msg.id ? (
                          <>
                            <Square className="h-2.5 w-2.5 fill-current" />
                            Stop
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            Listen
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Compact prompt chips above input when chat already started */}
      {messages.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto border-t border-stone-100 px-4 py-2 thin-scroll">
          {chips.slice(2).map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => onSendMessage(chip.text)}
              disabled={streaming}
              className="shrink-0 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-600 transition hover:border-orange-200 hover:bg-orange-50 hover:text-orange-700 disabled:opacity-50"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-stone-100 bg-stone-50/70 p-3"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-stone-200 bg-white p-1.5 shadow-xs focus-within:border-orange-400 focus-within:ring-2 focus-within:ring-orange-100">
          {SpeechRecognition && (
            <div className="flex items-center gap-1 pl-1 pb-1">
              <button
                type="button"
                onClick={toggleMic}
                title={listening ? "Stop voice input" : "Voice order"}
                className={`flex h-8 w-8 items-center justify-center rounded-xl transition ${
                  listening
                    ? "bg-rose-500 text-white animate-pulse"
                    : "bg-stone-100 text-stone-600 hover:bg-orange-100 hover:text-orange-700"
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setVoiceLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
                title="Switch speech language"
                className="rounded-lg bg-stone-100 px-1.5 py-1 text-[10px] font-semibold text-stone-600 hover:bg-stone-200"
              >
                {voiceLang === "en-IN" ? "EN" : "HI"}
              </button>
            </div>
          )}

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              listening
                ? `Listening (${voiceLang})...`
                : "Ask Genie for spicy veg under ₹300, or 'yes, confirm'..."
            }
            disabled={streaming}
            className="flex-1 bg-transparent px-2 py-2 text-sm text-stone-900 placeholder:text-stone-400 outline-none disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm transition hover:from-orange-600 hover:to-amber-600 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
