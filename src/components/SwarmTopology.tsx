import React, { useMemo } from 'react';
import { Bot, CheckCircle2, Cpu, ShieldCheck, AlertTriangle } from 'lucide-react';
import type { AgentMessage, AgentRecord } from '../types.ts';

interface SwarmTopologyProps {
  agents: AgentRecord[];
  messages: AgentMessage[];
}

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  'SWARM-PRIME': { x: 320, y: 175 },
  'SENTINEL-TRIAGE': { x: 110, y: 65 },
  'QUARTERMASTER-AI': { x: 530, y: 65 },
  'PATHFINDER-NAV': { x: 110, y: 285 },
  'VANGUARD-FLEET': { x: 530, y: 285 },
  'AEGIS-COMPLIANCE': { x: 320, y: 315 },
};

const EDGES: Array<[string, string]> = [
  ['SWARM-PRIME', 'SENTINEL-TRIAGE'],
  ['SWARM-PRIME', 'QUARTERMASTER-AI'],
  ['SWARM-PRIME', 'PATHFINDER-NAV'],
  ['SWARM-PRIME', 'VANGUARD-FLEET'],
  ['SWARM-PRIME', 'AEGIS-COMPLIANCE'],
  ['PATHFINDER-NAV', 'VANGUARD-FLEET'],
  ['QUARTERMASTER-AI', 'AEGIS-COMPLIANCE'],
];

export const SwarmTopology: React.FC<SwarmTopologyProps> = ({ agents, messages }) => {
  const recentPairs = useMemo(() => {
    const set = new Set<string>();
    for (const m of messages.slice(0, 8)) {
      if (m.to_agent === 'ALL') {
        for (const key of Object.keys(NODE_POSITIONS)) {
          set.add(`${m.from_agent}->${key}`);
        }
      } else {
        set.add(`${m.from_agent}->${m.to_agent}`);
        set.add(`${m.to_agent}->${m.from_agent}`);
      }
    }
    return set;
  }, [messages]);

  return (
    <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
            Multi-Agent Neural Mesh Topology
          </h3>
        </div>
        <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 rounded">
          6 AUTONOMOUS SPECIALISTS
        </span>
      </div>

      <div className="rounded-lg bg-[#050912] border border-cyan-500/15 p-2">
        <svg viewBox="0 0 640 360" className="w-full h-64 block">
          {/* Mesh Edges */}
          {EDGES.map(([a, b]) => {
            const pa = NODE_POSITIONS[a];
            const pb = NODE_POSITIONS[b];
            const isHot = recentPairs.has(`${a}->${b}`) || recentPairs.has(`${b}->${a}`);
            return (
              <line
                key={`${a}-${b}`}
                x1={pa.x}
                y1={pa.y}
                x2={pb.x}
                y2={pb.y}
                stroke={isHot ? 'rgba(34, 211, 238, 0.72)' : 'rgba(56, 189, 248, 0.18)'}
                strokeWidth={isHot ? 2.2 : 1.2}
                strokeDasharray={isHot ? '6 3' : undefined}
              />
            );
          })}

          {/* Agent Nodes */}
          {agents.map((ag) => {
            const pos = NODE_POSITIONS[ag.codename] || { x: 320, y: 180 };
            const isCore = ag.codename === 'SWARM-PRIME';
            const ringColor =
              ag.status === 'EXECUTING' || ag.status === 'THINKING'
                ? '#22d3ee'
                : ag.status === 'WAITING_APPROVAL'
                ? '#f59e0b'
                : ag.status === 'ERROR'
                ? '#ef4444'
                : '#10b981';

            return (
              <g key={ag.id} transform={`translate(${pos.x},${pos.y})`}>
                {(ag.status === 'THINKING' || ag.status === 'EXECUTING') && (
                  <circle cx="0" cy="0" r={isCore ? 34 : 26} fill="none" stroke={ringColor} strokeWidth="1.5" className="pulse-ring" />
                )}
                <circle
                  cx="0"
                  cy="0"
                  r={isCore ? 30 : 22}
                  fill="#0b1528"
                  stroke={ringColor}
                  strokeWidth={isCore ? 2.6 : 2}
                />
                <text x="0" y="3" textAnchor="middle" className="fill-slate-100 text-[9px] font-mono font-bold">
                  {ag.codename.split('-')[0]}
                </text>
                <text x="0" y={isCore ? 45 : 37} textAnchor="middle" className="fill-cyan-300 text-[9px] font-mono">
                  {ag.codename}
                </text>
                <text x="0" y={isCore ? 56 : 48} textAnchor="middle" className="fill-slate-400 text-[8px] font-mono">
                  {ag.status} · {Math.round(ag.confidence_avg * 100)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Agent Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {agents.map((ag) => {
          const badgeStyle =
            ag.status === 'THINKING' || ag.status === 'EXECUTING'
              ? 'text-cyan-300 bg-cyan-500/15 border-cyan-500/40'
              : ag.status === 'WAITING_APPROVAL'
              ? 'text-amber-300 bg-amber-500/15 border-amber-500/40'
              : ag.status === 'ERROR'
              ? 'text-red-300 bg-red-500/15 border-red-500/40'
              : 'text-emerald-300 bg-emerald-500/15 border-emerald-500/35';

          return (
            <div key={ag.id} className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-semibold text-slate-100 flex items-center gap-1.5">
                  {ag.codename === 'AEGIS-COMPLIANCE' ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                  ) : ag.status === 'WAITING_APPROVAL' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Bot className="w-3.5 h-3.5 text-cyan-400" />
                  )}
                  {ag.codename}
                </span>
                <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeStyle}`}>
                  {ag.status}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">{ag.role_title}</p>
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800/80">
                <span className="flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 className="w-3 h-3" /> {ag.tasks_completed} tasks
                </span>
                <span>Conf: {Math.round(ag.confidence_avg * 100)}%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
