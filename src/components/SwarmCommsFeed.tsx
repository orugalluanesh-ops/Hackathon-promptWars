import React from 'react';
import { MessageSquareCode, ArrowRight } from 'lucide-react';
import type { AgentMessage } from '../types.ts';

interface SwarmCommsFeedProps {
  messages: AgentMessage[];
  maxItems?: number;
}

const TYPE_BADGE: Record<string, string> = {
  TASK_ASSIGN: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
  INTEL_REPORT: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  RESOURCE_QUOTE: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40',
  ROUTE_PROPOSAL: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  RISK_VETO: 'bg-red-500/15 text-red-300 border-red-500/40',
  CONSENSUS_APPROVAL: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  EXECUTION_ORDER: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50',
  TELEMETRY_UPDATE: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
};

export const SwarmCommsFeed: React.FC<SwarmCommsFeedProps> = ({ messages, maxItems = 25 }) => {
  const list = messages.slice(0, maxItems);

  return (
    <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquareCode className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
            Structured Inter-Agent Message Bus
          </h3>
        </div>
        <span className="text-[11px] font-mono text-slate-400">{messages.length} events</span>
      </div>

      <div className="flex flex-col gap-2 max-h-[380px] overflow-y-auto pr-1">
        {list.length === 0 && (
          <div className="text-xs text-slate-500 font-mono py-8 text-center">No swarm messages recorded yet.</div>
        )}
        {list.map((msg) => {
          const badge = TYPE_BADGE[msg.message_type] || 'bg-slate-800 text-slate-300 border-slate-700';
          return (
            <div
              key={msg.id}
              className="rounded-lg bg-slate-950/75 border border-slate-800/90 p-2.5 flex flex-col gap-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-[11px]">
                  <span className="text-cyan-300 font-semibold">{msg.from_agent}</span>
                  <ArrowRight className="w-3 h-3 text-slate-500" />
                  <span className="text-slate-200">{msg.to_agent}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badge}`}>
                    {msg.message_type}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {new Date(msg.created_at).toLocaleTimeString()}
                  </span>
                </div>
              </div>
              <p className="text-slate-300 leading-relaxed">{msg.summary}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
