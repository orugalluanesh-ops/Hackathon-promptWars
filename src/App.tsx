import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Boxes,
  CheckCircle2,
  Cpu,
  Flame,
  LayoutDashboard,
  Lock,
  LogOut,
  Map as MapIcon,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Zap,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api/client.ts';
import { LoginScreen } from './components/LoginScreen.tsx';
import { SwarmCommsFeed } from './components/SwarmCommsFeed.tsx';
import { SwarmTopology } from './components/SwarmTopology.tsx';
import { TacticalMap } from './components/TacticalMap.tsx';
import type { AuthUser, OverviewSnapshot } from './types.ts';

type NavTab =
  | 'DASHBOARD'
  | 'SWARM'
  | 'MAP'
  | 'INCIDENTS'
  | 'WAREHOUSES'
  | 'FLEET'
  | 'SECURITY';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'DASHBOARD', label: 'Command Overview', icon: LayoutDashboard },
  { id: 'SWARM', label: 'AI Swarm Studio', icon: Cpu },
  { id: 'MAP', label: 'Tactical Map & Routing', icon: MapIcon },
  { id: 'INCIDENTS', label: 'Incidents & Triage', icon: AlertOctagon },
  { id: 'WAREHOUSES', label: 'Warehouses & Stock', icon: Boxes },
  { id: 'FLEET', label: 'Fleet & Dispatch', icon: Truck },
  { id: 'SECURITY', label: 'Automation & Security', icon: ShieldCheck },
];

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [data, setData] = useState<OverviewSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('DASHBOARD');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  // Forms state
  const [newIncTitle, setNewIncTitle] = useState('');
  const [newIncCategory, setNewIncCategory] = useState('FLOOD');
  const [newIncSeverity, setNewIncSeverity] = useState<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('HIGH');
  const [newIncSector, setNewIncSector] = useState('Sector 6 — Harbor Causeway');
  const [newIncPop, setNewIncPop] = useState(1800);
  const [autoTriggerSwarm, setAutoTriggerSwarm] = useState(true);

  const [hazName, setHazName] = useState('');
  const [hazType, setHazType] = useState('BRIDGE_COLLAPSE');
  const [hazSeverity, setHazSeverity] = useState<'CRITICAL' | 'HIGH' | 'MEDIUM'>('HIGH');

  const [transferFrom, setTransferFrom] = useState('wh-north');
  const [transferTo, setTransferTo] = useState('wh-east');
  const [transferSku, setTransferSku] = useState('MED-TRAUMA');
  const [transferQty, setTransferQty] = useState(25);

  const [auditCheck, setAuditCheck] = useState<{ valid: boolean; total: number; brokenAtId?: string } | null>(null);
  const [selectedMissionId, setSelectedMissionId] = useState<string | 'ALL'>('ALL');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const snap = await api.overview();
      setData(snap);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load telemetry');
    }
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .me()
      .then((res) => {
        setUser(res.user);
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadOverview();

    const token = getStoredToken();
    const es = new EventSource(`/api/stream?token=${encodeURIComponent(token || '')}`);
    es.addEventListener('CONNECTED', () => setSseConnected(true));
    const refreshEvents = [
      'AGENT_STATUS',
      'AGENT_MESSAGE',
      'MISSION_UPDATE',
      'DISPATCH_UPDATE',
      'INCIDENT_UPDATE',
      'INVENTORY_UPDATE',
      'HAZARD_UPDATE',
      'AUDIT_EVENT',
      'AUTOMATION_TRIGGERED',
    ];
    for (const ev of refreshEvents) {
      es.addEventListener(ev, () => {
        void loadOverview();
      });
    }
    es.onerror = () => setSseConnected(false);

    const fallbackPoll = setInterval(() => {
      void loadOverview();
    }, 6000);

    return () => {
      clearInterval(fallbackPoll);
      es.close();
      setSseConnected(false);
    };
  }, [user, loadOverview]);

  const kpis = useMemo(() => {
    if (!data) return { openInc: 0, criticalInc: 0, activeDispatches: 0, awaitingApproval: 0, readyFleet: 0, totalStock: 0 };
    return {
      openInc: data.incidents.filter((i) => i.status !== 'RESOLVED').length,
      criticalInc: data.incidents.filter((i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED').length,
      activeDispatches: data.dispatches.filter((d) => d.status === 'ACTIVE').length,
      awaitingApproval: data.missions.filter((m) => m.status === 'AWAITING_APPROVAL').length,
      readyFleet: data.fleet.filter((f) => f.status === 'IDLE').length,
      totalStock: data.inventory.reduce((acc, item) => acc + Math.max(0, item.quantity - item.reserved), 0),
    };
  }, [data]);

  const runAction = async (label: string, fn: () => Promise<unknown>, successMsg: string) => {
    setBusyAction(label);
    try {
      await fn();
      await loadOverview();
      notify('ok', successMsg);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setData(null);
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center font-mono text-cyan-400 text-sm">
        Initializing ReliefGrid AI Control Center...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onSuccess={(u) => setUser(u)} />;
  }

  const canOperate = user.role === 'COMMANDER' || user.role === 'OPERATOR';
  const isCommander = user.role === 'COMMANDER';

  const filteredMessages =
    !data || selectedMissionId === 'ALL'
      ? data?.messages || []
      : data.messages.filter((m) => m.mission_id === selectedMissionId);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-[#070c18]/95 border-b lg:border-b-0 lg:border-r border-cyan-500/15 p-4 flex flex-col justify-between gap-4 shrink-0">
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-2.5 px-1">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center">
              <Radio className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-wider text-slate-100">RELIEFGRID AI</div>
              <div className="text-[10px] font-mono text-cyan-400">STAGE 3 · SWARM CONTROL</div>
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/35'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                  {item.id === 'FLEET' && kpis.awaitingApproval > 0 && (
                    <span className="ml-auto px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 font-mono text-[10px]">
                      {kpis.awaitingApproval}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Role Badge & Session */}
        <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-100 truncate">{user.name}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              {user.role}
            </span>
          </div>
          <div className="text-[10px] font-mono text-slate-400 flex items-center justify-between">
            <span>BADGE: {user.badgeId}</span>
            <span className={sseConnected ? 'text-emerald-400' : 'text-amber-400'}>
              ● {sseConnected ? 'LIVE SSE' : 'SYNCING'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="mt-1 w-full py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out / Switch Role
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-4 lg:p-6 flex flex-col gap-4 overflow-x-hidden">
        {/* Top Command Header */}
        <header className="glass-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base lg:text-lg font-bold tracking-wide text-slate-100">
              RELIEFGRID AI — AI AGENT CONTROL CENTER
            </h1>
            <p className="text-xs text-slate-400 font-mono">
              ENGINE: {data?.llmMode || 'LOADING'} · ACTIVE INCIDENTS: {kpis.openInc} · READY UNITS: {kpis.readyFleet}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canOperate && (
              <>
                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() =>
                    void runAction(
                      'sim-monsoon',
                      () => api.triggerScenario('MONSOON_SURGE'),
                      'Injected Monsoon Tidal Breach & triggered 6-agent Swarm response'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-200 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <Flame className="w-3.5 h-3.5" /> Sim: Monsoon Surge
                </button>
                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() =>
                    void runAction(
                      'sim-blackout',
                      () => api.triggerScenario('HOSPITAL_BLACKOUT'),
                      'Injected Hospital Grid Blackout & triggered AI Swarm'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5" /> Sim: Hospital Blackout
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </header>

        {banner && (
          <div
            className={`rounded-lg px-4 py-2.5 text-xs font-mono border flex items-center justify-between ${
              banner.kind === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-red-500/15 border-red-500/40 text-red-200'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="text-xs opacity-70 hover:opacity-100 cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {!data ? (
          <div className="glass-panel rounded-xl p-8 text-center font-mono text-sm text-cyan-300">
            Synchronizing command telemetry...
          </div>
        ) : (
          <>
            {/* 1. COMMAND OVERVIEW */}
            {activeTab === 'DASHBOARD' && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                  <KpiCard label="Active Incidents" value={kpis.openInc} tone={kpis.criticalInc > 0 ? 'red' : 'cyan'} sub={`${kpis.criticalInc} critical`} />
                  <KpiCard label="Active Convoys" value={kpis.activeDispatches} tone="green" sub="Live telemetry" />
                  <KpiCard label="Approval Gates" value={kpis.awaitingApproval} tone={kpis.awaitingApproval > 0 ? 'amber' : 'cyan'} sub="HITL queue" />
                  <KpiCard label="Ready Fleet" value={kpis.readyFleet} tone="cyan" sub={`${data.fleet.length} total assets`} />
                  <KpiCard label="Free Relief Stock" value={kpis.totalStock} tone="green" sub="Unreserved units" />
                  <KpiCard label="Swarm Missions" value={data.missions.length} tone="cyan" sub="Autonomous + Manual" />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                  <div className="xl:col-span-7 flex flex-col gap-4">
                    <TacticalMap
                      incidents={data.incidents}
                      warehouses={data.warehouses}
                      fleet={data.fleet}
                      hazards={data.hazards}
                      dispatches={data.dispatches}
                      compact
                    />
                    <SwarmTopology agents={data.agents} messages={data.messages} />
                  </div>
                  <div className="xl:col-span-5 flex flex-col gap-4">
                    {/* Priority Open Incidents Quick Action */}
                    <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                          <Activity className="w-4 h-4 text-cyan-400" /> Priority Crisis Queue
                        </h3>
                        <button
                          type="button"
                          onClick={() => setActiveTab('INCIDENTS')}
                          className="text-xs font-mono text-cyan-400 hover:underline cursor-pointer"
                        >
                          Manage All →
                        </button>
                      </div>
                      <div className="flex flex-col gap-2">
                        {data.incidents
                          .filter((i) => i.status !== 'RESOLVED')
                          .slice(0, 4)
                          .map((inc) => (
                            <div
                              key={inc.id}
                              className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs text-cyan-300 font-semibold">{inc.code}</span>
                                  <SeverityBadge severity={inc.severity} />
                                  <span className="text-[10px] font-mono text-slate-400">{inc.status}</span>
                                </div>
                                <div className="text-xs text-slate-200 truncate mt-0.5">{inc.title}</div>
                              </div>
                              {canOperate && inc.status !== 'DISPATCHED' && (
                                <button
                                  type="button"
                                  disabled={!!busyAction}
                                  onClick={() =>
                                    void runAction(
                                      `swarm-${inc.id}`,
                                      () => api.launchSwarm(inc.id),
                                      `Swarm deployed for ${inc.code}`
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-mono flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <Play className="w-3 h-3" /> Swarm
                                </button>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>

                    <SwarmCommsFeed messages={data.messages} maxItems={10} />
                  </div>
                </div>
              </div>
            )}

            {/* 2. AI SWARM STUDIO */}
            {activeTab === 'SWARM' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-7 flex flex-col gap-4">
                  <SwarmTopology agents={data.agents} messages={data.messages} />

                  {/* Mission Execution Ledger */}
                  <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
                        Swarm Orchestration Missions
                      </h3>
                      <span className="text-[11px] font-mono text-slate-400">Click mission to filter comms</span>
                    </div>
                    <div className="flex flex-col gap-2 max-h-96 overflow-y-auto pr-1">
                      {data.missions.map((m) => (
                        <div
                          key={m.id}
                          onClick={() => setSelectedMissionId(m.id === selectedMissionId ? 'ALL' : m.id)}
                          className={`rounded-lg p-3 border cursor-pointer transition ${
                            selectedMissionId === m.id
                              ? 'bg-cyan-500/10 border-cyan-400/50'
                              : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-mono text-xs">
                              <span className="text-cyan-300 font-bold">{m.mission_code}</span>
                              <span className="text-slate-400">[{m.trigger_type}]</span>
                              <MissionBadge status={m.status} />
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono text-slate-400">
                                Conf: {Math.round(m.confidence_score * 100)}%
                              </span>
                              {m.status === 'AWAITING_APPROVAL' && isCommander && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runAction(
                                      `approve-${m.id}`,
                                      () => api.approveMission(m.id),
                                      `Commander approved ${m.mission_code}`
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-mono cursor-pointer"
                                >
                                  Approve & Execute
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{m.orchestrator_summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="xl:col-span-5 flex flex-col gap-4">
                  <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
                      Manual Swarm Mission Launcher
                    </h3>
                    <p className="text-xs text-slate-400">
                      Dispatch the 6-agent swarm against any unresolved incident. AEGIS-COMPLIANCE automatically enforces risk & airlift safety gates.
                    </p>
                    <div className="flex flex-col gap-2">
                      {data.incidents
                        .filter((i) => i.status !== 'RESOLVED')
                        .map((inc) => (
                          <div
                            key={inc.id}
                            className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs font-mono">
                                <span className="text-cyan-300">{inc.code}</span>
                                <SeverityBadge severity={inc.severity} />
                              </div>
                              <div className="text-xs text-slate-200 truncate">{inc.title}</div>
                            </div>
                            {canOperate ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={!!busyAction}
                                  onClick={() =>
                                    void runAction(
                                      `launch-${inc.id}`,
                                      () => api.launchSwarm(inc.id, false),
                                      `Swarm completed planning for ${inc.code}`
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-mono cursor-pointer"
                                >
                                  Run Swarm
                                </button>
                                {isCommander && (
                                  <button
                                    type="button"
                                    disabled={!!busyAction}
                                    onClick={() =>
                                      void runAction(
                                        `force-${inc.id}`,
                                        () => api.launchSwarm(inc.id, true),
                                        `Commander autonomous override executed for ${inc.code}`
                                      )
                                    }
                                    className="px-2 py-1.5 rounded bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/40 text-blue-200 text-[11px] font-mono cursor-pointer"
                                  >
                                    Force Auto
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] font-mono text-slate-500">READ-ONLY</span>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>

                  <SwarmCommsFeed messages={filteredMessages} maxItems={40} />
                </div>
              </div>
            )}

            {/* 3. TACTICAL MAP & ROUTING */}
            {activeTab === 'MAP' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-8">
                  <TacticalMap
                    incidents={data.incidents}
                    warehouses={data.warehouses}
                    fleet={data.fleet}
                    hazards={data.hazards}
                    dispatches={data.dispatches}
                  />
                </div>
                <div className="xl:col-span-4 flex flex-col gap-4">
                  <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-red-400" /> Hazard & Roadblock Zones
                    </h3>
                    {canOperate && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!hazName.trim()) return;
                          void runAction(
                            'add-hazard',
                            async () => {
                              await api.createHazard({
                                name: hazName,
                                hazardType: hazType,
                                severity: hazSeverity,
                                lat: 19.08 + (Math.random() - 0.5) * 0.1,
                                lng: 72.89 + (Math.random() - 0.5) * 0.1,
                                radiusKm: 2.2,
                              });
                              setHazName('');
                            },
                            `Added tactical hazard zone: ${hazName}`
                          );
                        }}
                        className="flex flex-col gap-2 p-2.5 rounded-lg bg-slate-950/75 border border-slate-800"
                      >
                        <input
                          type="text"
                          placeholder="Hazard name (e.g. Link Road Washout)"
                          value={hazName}
                          onChange={(e) => setHazName(e.target.value)}
                          className="rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={hazType}
                            onChange={(e) => setHazType(e.target.value)}
                            className="rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
                          >
                            <option value="BRIDGE_COLLAPSE">BRIDGE_COLLAPSE</option>
                            <option value="FLOOD_BARRIER">FLOOD_BARRIER</option>
                            <option value="LANDSLIDE_ZONE">LANDSLIDE_ZONE</option>
                            <option value="POWER_ARC">POWER_ARC</option>
                          </select>
                          <select
                            value={hazSeverity}
                            onChange={(e) => setHazSeverity(e.target.value as 'CRITICAL' | 'HIGH' | 'MEDIUM')}
                            className="rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
                          >
                            <option value="CRITICAL">CRITICAL</option>
                            <option value="HIGH">HIGH</option>
                            <option value="MEDIUM">MEDIUM</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="py-1.5 rounded bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 text-xs font-mono cursor-pointer"
                        >
                          + Inject Dynamic Hazard
                        </button>
                      </form>
                    )}
                    <div className="flex flex-col gap-2 max-h-72 overflow-y-auto">
                      {data.hazards.map((h) => (
                        <div
                          key={h.id}
                          className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-100">{h.name}</div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {h.hazard_type} · {h.severity} · r={h.radius_km}km
                            </div>
                          </div>
                          {canOperate && (
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(`haz-${h.id}`, () => api.toggleHazard(h.id), `Toggled hazard ${h.name}`)
                              }
                              className={`px-2 py-1 rounded text-[10px] font-mono border cursor-pointer ${
                                h.active
                                  ? 'bg-red-500/15 border-red-500/40 text-red-300'
                                  : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                            >
                              {h.active ? 'ACTIVE' : 'CLEARED'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 4. INCIDENTS & TRIAGE */}
            {activeTab === 'INCIDENTS' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                {canOperate && (
                  <div className="xl:col-span-4 glass-panel rounded-xl p-4 flex flex-col gap-3 h-fit">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                      <Plus className="w-4 h-4 text-cyan-400" /> Report New Disaster Incident
                    </h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newIncTitle.trim()) return;
                        void runAction(
                          'create-inc',
                          async () => {
                            await api.createIncident({
                              title: newIncTitle,
                              category: newIncCategory,
                              severity: newIncSeverity,
                              sector: newIncSector,
                              affectedPop: newIncPop,
                              requiredSupplies: { 'MED-TRAUMA': 25, 'WATER-PUR': 30, 'FOOD-MRE': 70 },
                              autoTrigger: autoTriggerSwarm,
                            });
                            setNewIncTitle('');
                          },
                          `Incident reported${autoTriggerSwarm && newIncSeverity === 'CRITICAL' ? ' & Auto-Swarm triggered!' : ''}`
                        );
                      }}
                      className="flex flex-col gap-3 text-xs"
                    >
                      <input
                        type="text"
                        placeholder="Incident Title (e.g. Dockyard Substation Collapse)"
                        value={newIncTitle}
                        onChange={(e) => setNewIncTitle(e.target.value)}
                        className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
                        required
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={newIncCategory}
                          onChange={(e) => setNewIncCategory(e.target.value)}
                          className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-2 text-slate-100"
                        >
                          <option value="FLOOD">FLOOD</option>
                          <option value="GRID_OUTAGE">GRID_OUTAGE</option>
                          <option value="LANDSLIDE">LANDSLIDE</option>
                          <option value="EARTHQUAKE">EARTHQUAKE</option>
                          <option value="HAZMAT">HAZMAT</option>
                        </select>
                        <select
                          value={newIncSeverity}
                          onChange={(e) => setNewIncSeverity(e.target.value as 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW')}
                          className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-2 text-slate-100"
                        >
                          <option value="CRITICAL">CRITICAL</option>
                          <option value="HIGH">HIGH</option>
                          <option value="MEDIUM">MEDIUM</option>
                          <option value="LOW">LOW</option>
                        </select>
                      </div>
                      <input
                        type="text"
                        value={newIncSector}
                        onChange={(e) => setNewIncSector(e.target.value)}
                        placeholder="Sector / Zone"
                        className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
                      />
                      <input
                        type="number"
                        value={newIncPop}
                        onChange={(e) => setNewIncPop(Number(e.target.value))}
                        placeholder="Affected Population"
                        className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
                      />
                      <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoTriggerSwarm}
                          onChange={(e) => setAutoTriggerSwarm(e.target.checked)}
                          className="accent-cyan-400"
                        />
                        Auto-trigger AI Swarm when severity is CRITICAL
                      </label>
                      <button
                        type="submit"
                        disabled={!!busyAction}
                        className="py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-slate-950 font-semibold cursor-pointer"
                      >
                        Create Incident
                      </button>
                    </form>
                  </div>
                )}

                <div className={`${canOperate ? 'xl:col-span-8' : 'xl:col-span-12'} glass-panel rounded-xl p-4 flex flex-col gap-3`}>
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
                    Incident Registry & AI Triage Priority
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] font-mono uppercase text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-2 pr-3">Code</th>
                          <th className="py-2 pr-3">Incident / Sector</th>
                          <th className="py-2 pr-3">Severity</th>
                          <th className="py-2 pr-3">Priority</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {data.incidents.map((inc) => (
                          <tr key={inc.id} className="hover:bg-slate-900/40">
                            <td className="py-2.5 pr-3 font-mono text-cyan-300 font-semibold">{inc.code}</td>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-100">{inc.title}</div>
                              <div className="text-[11px] text-slate-400">
                                {inc.sector} · {inc.affected_pop.toLocaleString()} affected
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <SeverityBadge severity={inc.severity} />
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-200">{inc.priority_score}/100</td>
                            <td className="py-2.5 pr-3 font-mono text-slate-300">{inc.status}</td>
                            <td className="py-2.5 text-right">
                              {canOperate && inc.status !== 'RESOLVED' && (
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAction(
                                        `inc-swarm-${inc.id}`,
                                        () => api.launchSwarm(inc.id),
                                        `Swarm executed for ${inc.code}`
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 font-mono text-[11px] cursor-pointer"
                                  >
                                    Deploy Swarm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAction(
                                        `inc-res-${inc.id}`,
                                        () => api.updateIncidentStatus(inc.id, 'RESOLVED'),
                                        `Marked ${inc.code} RESOLVED`
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 font-mono text-[11px] cursor-pointer"
                                  >
                                    Resolve
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 5. WAREHOUSES & STOCK */}
            {activeTab === 'WAREHOUSES' && (
              <div className="flex flex-col gap-4">
                {canOperate && (
                  <div className="glass-panel rounded-xl p-4 flex flex-wrap items-end gap-3 text-xs">
                    <div>
                      <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">From Hub</label>
                      <select
                        value={transferFrom}
                        onChange={(e) => setTransferFrom(e.target.value)}
                        className="rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
                      >
                        {data.warehouses.map((w) => (
                          <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">To Hub</label>
                      <select
                        value={transferTo}
                        onChange={(e) => setTransferTo(e.target.value)}
                        className="rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
                      >
                        {data.warehouses.map((w) => (
                          <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">SKU</label>
                      <select
                        value={transferSku}
                        onChange={(e) => setTransferSku(e.target.value)}
                        className="rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
                      >
                        <option value="MED-TRAUMA">MED-TRAUMA</option>
                        <option value="WATER-PUR">WATER-PUR</option>
                        <option value="FOOD-MRE">FOOD-MRE</option>
                        <option value="PWR-GEN5">PWR-GEN5</option>
                        <option value="SHL-TENT">SHL-TENT</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">Qty</label>
                      <input
                        type="number"
                        value={transferQty}
                        onChange={(e) => setTransferQty(Number(e.target.value))}
                        className="w-20 rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          'transfer-stock',
                          () => api.transferInventory(transferFrom, transferTo, transferSku, transferQty),
                          `Transferred ${transferQty} ${transferSku}`
                        )
                      }
                      className="px-3 py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 font-mono cursor-pointer"
                    >
                      Execute Atomic Stock Transfer
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {data.warehouses.map((wh) => {
                    const items = data.inventory.filter((i) => i.warehouse_id === wh.id);
                    return (
                      <div key={wh.id} className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="font-mono text-xs text-cyan-400">{wh.code} · {wh.region}</div>
                            <h4 className="text-sm font-semibold text-slate-100">{wh.name}</h4>
                          </div>
                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                              wh.status === 'LOW_STOCK'
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            }`}
                          >
                            {wh.status}
                          </span>
                        </div>
                        <div className="flex flex-col gap-2">
                          {items.map((item) => {
                            const free = Math.max(0, item.quantity - item.reserved);
                            const low = item.quantity <= item.reorder_threshold;
                            return (
                              <div key={item.id} className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 text-xs flex items-center justify-between gap-2">
                                <div>
                                  <div className="font-medium text-slate-200">
                                    {item.name} <span className="font-mono text-[10px] text-slate-400">({item.sku})</span>
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-400">
                                    Total: <span className={low ? 'text-amber-300 font-semibold' : 'text-slate-200'}>{item.quantity}</span> · Reserved: {item.reserved} · Free: <span className="text-emerald-300">{free}</span> {item.unit}
                                  </div>
                                </div>
                                {canOperate && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runAction(
                                        `restock-${item.id}`,
                                        () => api.restockInventory(wh.id, item.sku, 50),
                                        `Restocked +50 ${item.sku} at ${wh.code}`
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 font-mono text-[10px] cursor-pointer"
                                  >
                                    +50 Restock
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 6. FLEET & DISPATCH */}
            {activeTab === 'FLEET' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-7 glass-panel rounded-xl p-4 flex flex-col gap-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
                    Active & Staged Dispatches
                  </h3>
                  <div className="flex flex-col gap-2.5">
                    {data.dispatches.map((dsp) => {
                      const inc = data.incidents.find((i) => i.id === dsp.incident_id);
                      const unit = data.fleet.find((f) => f.id === dsp.fleet_unit_id);
                      return (
                        <div key={dsp.id} className="rounded-lg bg-slate-950/75 border border-slate-800 p-3 flex flex-col gap-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-mono">
                              <span className="text-cyan-300 font-semibold">{unit?.callsign || dsp.fleet_unit_id}</span>
                              <span className="text-slate-500">→</span>
                              <span className="text-slate-200">{inc?.code || dsp.incident_id}</span>
                              <MissionBadge status={dsp.status} />
                            </div>
                            <div className="font-mono text-[11px] text-slate-400">
                              {dsp.distance_km}km · ETA {dsp.eta_minutes}m · Risk {dsp.risk_score}
                            </div>
                          </div>
                          <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-500 ${
                                dsp.status === 'COMPLETED'
                                  ? 'bg-emerald-500'
                                  : dsp.status === 'AWAITING_APPROVAL'
                                  ? 'bg-amber-500'
                                  : 'bg-cyan-400'
                              }`}
                              style={{ width: `${dsp.progress_pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                            <span>Cargo: {dsp.cargo_json}</span>
                            {dsp.status === 'AWAITING_APPROVAL' && dsp.mission_id && isCommander && (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    `dsp-app-${dsp.id}`,
                                    () => api.approveMission(dsp.mission_id!),
                                    `Commander authorized dispatch ${dsp.id}`
                                  )
                                }
                                className="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 cursor-pointer"
                              >
                                Approve Dispatch
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="xl:col-span-5 glass-panel rounded-xl p-4 flex flex-col gap-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100">
                    Fleet Telemetry Units
                  </h3>
                  <div className="flex flex-col gap-2">
                    {data.fleet.map((unit) => (
                      <div key={unit.id} className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="flex items-center gap-2 font-mono">
                            <span className="text-cyan-300 font-semibold">{unit.callsign}</span>
                            <span className="text-[10px] text-slate-400">{unit.vehicle_type}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            Status: <span className="text-slate-200">{unit.status}</span> · Fuel: <span className={unit.fuel_pct < 50 ? 'text-amber-300' : 'text-emerald-300'}>{unit.fuel_pct}%</span> · Cap: {unit.capacity_units}u
                          </div>
                        </div>
                        {canOperate && (unit.fuel_pct < 90 || unit.status === 'MAINTENANCE') && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(`refuel-${unit.id}`, () => api.refuelFleet(unit.id), `${unit.callsign} refueled & set IDLE`)
                            }
                            className="px-2.5 py-1 rounded bg-blue-500/15 border border-blue-500/40 text-blue-200 font-mono text-[10px] cursor-pointer"
                          >
                            Refuel & Ready
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 7. AUTOMATION & SECURITY */}
            {activeTab === 'SECURITY' && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-5 flex flex-col gap-4">
                  <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                      <Zap className="w-4 h-4 text-cyan-400" /> Autonomous Rules Engine
                    </h3>
                    {data.rules.map((rule) => (
                      <div key={rule.id} className="rounded-lg bg-slate-950/75 border border-slate-800 p-3 flex flex-col gap-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{rule.name}</span>
                          <button
                            type="button"
                            disabled={!isCommander}
                            onClick={() =>
                              void runAction(`rule-${rule.id}`, () => api.toggleRule(rule.id), `Updated rule: ${rule.name}`)
                            }
                            className={`px-2 py-0.5 rounded font-mono text-[10px] border cursor-pointer disabled:opacity-50 ${
                              rule.enabled
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                            }`}
                          >
                            {rule.enabled ? 'ENABLED' : 'PAUSED'}
                          </button>
                        </div>
                        <p className="text-slate-400 text-[11px]">{rule.description}</p>
                        <div className="text-[10px] font-mono text-slate-500">
                          Trigger: {rule.trigger_event} · Executions: {rule.executions_count}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="glass-panel rounded-xl p-4 flex flex-col gap-2 text-xs">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-cyan-400" /> RBAC Access Matrix
                    </h3>
                    <div className="font-mono text-[11px] text-slate-300 flex flex-col gap-1.5">
                      <div><span className="text-cyan-300">COMMANDER</span> — Full Swarm override, HITL approval, automation rules, all ops</div>
                      <div><span className="text-blue-300">OPERATOR</span> — Create incidents, run Swarm, inject hazards, restock & transfer</div>
                      <div><span className="text-emerald-300">AUDITOR</span> — Read-only telemetry, verify SHA-256 audit ledger</div>
                    </div>
                  </div>
                </div>

                <div className="xl:col-span-7 glass-panel rounded-xl p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-100 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" /> Tamper-Evident Security & Agent Audit Chain
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        void api.verifyAuditChain().then((res) => {
                          setAuditCheck(res);
                          notify(res.valid ? 'ok' : 'err', res.valid ? `SHA-256 Chain Verified (${res.total} entries intact)` : `Chain broken at ${res.brokenAtId}`);
                        })
                      }
                      className="px-3 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-xs font-mono cursor-pointer"
                    >
                      Verify SHA-256 Chain
                    </button>
                  </div>

                  {auditCheck && (
                    <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs font-mono text-emerald-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      Chain Status: {auditCheck.valid ? 'INTACT' : 'COMPROMISED'} ({auditCheck.total} blocks verified)
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5 max-h-[460px] overflow-y-auto pr-1 font-mono text-[11px]">
                    {data.auditLogs.map((log) => (
                      <div key={log.id} className="rounded bg-slate-950/80 border border-slate-800/90 px-3 py-2 flex flex-col gap-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-cyan-300 font-semibold">{log.action}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] ${
                              log.verdict === 'ALLOWED'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : log.verdict === 'FLAGGED'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-red-500/15 text-red-300'
                            }`}
                          >
                            {log.verdict}
                          </span>
                        </div>
                        <div className="text-slate-400">
                          Actor: {log.actor_id} ({log.actor_role}) · Target: {log.resource_type}:{log.resource_id}
                        </div>
                        <div className="text-[10px] text-slate-600 truncate">
                          HASH: {log.entry_hash}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const KpiCard: React.FC<{ label: string; value: number; sub: string; tone: 'cyan' | 'green' | 'amber' | 'red' }> = ({
  label,
  value,
  sub,
  tone,
}) => {
  const toneClass =
    tone === 'red'
      ? 'text-red-400 border-red-500/30'
      : tone === 'amber'
      ? 'text-amber-400 border-amber-500/30'
      : tone === 'green'
      ? 'text-emerald-400 border-emerald-500/30'
      : 'text-cyan-400 border-cyan-500/25';
  return (
    <div className={`glass-panel rounded-xl p-3.5 border ${toneClass}`}>
      <div className="text-[11px] font-mono uppercase text-slate-400">{label}</div>
      <div className={`text-2xl font-bold font-mono mt-1 ${toneClass.split(' ')[0]}`}>{value}</div>
      <div className="text-[11px] text-slate-400 mt-0.5">{sub}</div>
    </div>
  );
};

const SeverityBadge: React.FC<{ severity: string }> = ({ severity }) => {
  const cls =
    severity === 'CRITICAL'
      ? 'bg-red-500/20 text-red-300 border-red-500/40'
      : severity === 'HIGH'
      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
      : severity === 'MEDIUM'
      ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
      : 'bg-slate-800 text-slate-300 border-slate-700';
  return <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${cls}`}>{severity}</span>;
};

const MissionBadge: React.FC<{ status: string }> = ({ status }) => {
  const cls =
    status === 'EXECUTED' || status === 'ACTIVE' || status === 'COMPLETED'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : status === 'AWAITING_APPROVAL'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
      : status === 'FAILED' || status === 'VETOED'
      ? 'bg-red-500/15 text-red-300 border-red-500/40'
      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
  return <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${cls}`}>{status}</span>;
};

export default App;
