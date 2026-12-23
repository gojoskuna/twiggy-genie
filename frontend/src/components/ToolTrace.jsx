import React, { useState } from "react";
import { ChevronDown, ChevronRight, Wrench, Clock } from "lucide-react";

export default function ToolTrace({ trace = [], isStreaming = false }) {
  const [open, setOpen] = useState(false);
  const [expandedIdx, setExpandedIdx] = useState(null);

  if (!trace.length && !isStreaming) return null;

  const failedCount = trace.filter((t) => t.status !== "running" && t.ok === false).length;
  const runningCount = trace.filter((t) => t.status === "running").length;

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-stone-200/90 bg-stone-50/90">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-stone-600 transition hover:bg-stone-100/80"
      >
        <span className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
          )}
          <Wrench className="h-3.5 w-3.5 text-orange-500" />
          <span>
            Tool Trace · {trace.length} call{trace.length === 1 ? "" : "s"}
          </span>
          {runningCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-700">
              <span className="h-1.5 w-1.5 rounded-full bg-orange-500 animate-pulse-dot" />
              Running
            </span>
          )}
          {runningCount === 0 && failedCount > 0 && (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              {failedCount} blocked
            </span>
          )}
          {runningCount === 0 && failedCount === 0 && trace.length > 0 && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              All OK
            </span>
          )}
        </span>
        <span className="text-[11px] text-stone-400">{open ? "Hide" : "Inspect"}</span>
      </button>

      {open && (
        <div className="divide-y divide-stone-200/70 border-t border-stone-200/70 bg-white">
          {trace.map((step, idx) => {
            const isRunning = step.status === "running";
            const ok = step.ok !== false;
            const expanded = expandedIdx === idx;
            return (
              <div key={`${step.tool}-${idx}`} className="px-3 py-2 text-xs">
                <button
                  type="button"
                  onClick={() => setExpandedIdx(expanded ? null : idx)}
                  className="flex w-full items-start justify-between gap-2 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isRunning
                            ? "bg-orange-400 animate-pulse-dot"
                            : ok
                              ? "bg-emerald-500"
                              : "bg-rose-500"
                        }`}
                      />
                      <span className="font-mono font-semibold text-stone-800">
                        {step.tool}
                      </span>
                      {typeof step.duration_ms === "number" && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-500">
                          <Clock className="h-2.5 w-2.5" />
                          {step.duration_ms}ms
                        </span>
                      )}
                    </div>
                    {(step.summary || step.error) && (
                      <p
                        className={`mt-1 pl-4 text-[11px] leading-snug ${
                          ok ? "text-stone-600" : "text-rose-600"
                        }`}
                      >
                        {step.summary || step.error}
                      </p>
                    )}
                  </div>
                  {step.args && Object.keys(step.args).length > 0 && (
                    <span className="shrink-0 text-[10px] font-medium text-stone-400">
                      {expanded ? "− args" : "+ args"}
                    </span>
                  )}
                </button>
                {expanded && step.args && (
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-900 p-2.5 font-mono text-[11px] leading-relaxed text-stone-100">
                    {JSON.stringify(step.args, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
