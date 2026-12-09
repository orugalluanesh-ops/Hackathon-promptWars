import React, { useMemo, useState } from 'react';
import { Layers, ShieldAlert, Truck, Warehouse as WarehouseIcon, Navigation } from 'lucide-react';
import type { Dispatch, FleetUnit, HazardZone, Incident, Warehouse } from '../types.ts';

interface TacticalMapProps {
  incidents: Incident[];
  warehouses: Warehouse[];
  fleet: FleetUnit[];
  hazards: HazardZone[];
  dispatches: Dispatch[];
  compact?: boolean;
  onSelectIncident?: (inc: Incident) => void;
}

const BOUNDS = {
  minLat: 18.92,
  maxLat: 19.29,
  minLng: 72.78,
  maxLng: 73.04,
};

function project(lat: number, lng: number, width = 900, height = 520) {
  const x = ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * (width - 80) + 40;
  const y = height - (((lat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * (height - 70) + 35);
  return { x, y };
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  incidents,
  warehouses,
  fleet,
  hazards,
  dispatches,
  compact = false,
  onSelectIncident,
}) => {
  const [showHazards, setShowHazards] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [selectedLabel, setSelectedLabel] = useState<string>('Click any tactical marker to inspect telemetry');

  const activeRoutes = useMemo(() => {
    return dispatches
      .filter((d) => d.status === 'ACTIVE' || d.status === 'AWAITING_APPROVAL')
      .map((d) => {
        const pts = (JSON.parse(d.route_json || '[]') as Array<{ lat: number; lng: number; label?: string }>).map(
          (p) => ({ ...p, ...project(p.lat, p.lng) })
        );
        return { dispatch: d, pts };
      });
  }, [dispatches]);

  return (
    <div className="glass-panel rounded-xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Navigation className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
            Geospatial Tactical Grid — Coastal Basin Sector
          </h3>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setShowHazards((v) => !v)}
            className={`px-2.5 py-1 rounded-md border flex items-center gap-1.5 transition cursor-pointer ${
              showHazards
                ? 'bg-red-500/15 border-red-500/40 text-red-300'
                : 'bg-slate-900/70 border-slate-700 text-slate-400'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Hazards
          </button>
          <button
            type="button"
            onClick={() => setShowRoutes((v) => !v)}
            className={`px-2.5 py-1 rounded-md border flex items-center gap-1.5 transition cursor-pointer ${
              showRoutes
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                : 'bg-slate-900/70 border-slate-700 text-slate-400'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Routes
          </button>
        </div>
      </div>

      <div className="relative rounded-lg overflow-hidden border border-cyan-500/20 bg-[#050912]">
        <svg viewBox="0 0 900 520" className={`w-full ${compact ? 'h-64' : 'h-[430px]'} block select-none`}>
          <defs>
            <pattern id="tac-grid" width="45" height="45" patternUnits="userSpaceOnUse">
              <path d="M 45 0 L 0 0 0 45" fill="none" stroke="rgba(56, 189, 248, 0.08)" strokeWidth="1" />
            </pattern>
            <radialGradient id="hazard-grad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(239, 68, 68, 0.36)" />
              <stop offset="100%" stopColor="rgba(239, 68, 68, 0.02)" />
            </radialGradient>
          </defs>

          <rect width="900" height="520" fill="url(#tac-grid)" />

          {/* Stylized Coastal & River Basin Topography */}
          <path
            d="M 0,480 L 140,420 L 210,330 L 175,240 L 230,150 L 280,60 L 340,0 L 0,0 Z"
            fill="rgba(14, 116, 144, 0.12)"
            stroke="rgba(34, 211, 238, 0.22)"
            strokeWidth="1.5"
          />
          <path
            d="M 210,330 Q 430,305 640,260 T 900,190"
            fill="none"
            stroke="rgba(56, 189, 248, 0.16)"
            strokeWidth="8"
            strokeLinecap="round"
          />

          {/* Hazard Zones */}
          {showHazards &&
            hazards
              .filter((h) => h.active === 1)
              .map((h) => {
                const { x, y } = project(h.lat, h.lng);
                const r = Math.max(18, h.radius_km * 14);
                return (
                  <g
                    key={h.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedLabel(`HAZARD [${h.severity}]: ${h.name} (${h.hazard_type}, r=${h.radius_km}km)`)}
                  >
                    <circle cx={x} cy={y} r={r} fill="url(#hazard-grad)" stroke="rgba(239,68,68,0.65)" strokeDasharray="4 4" />
                    <text x={x} y={y + r + 13} textAnchor="middle" className="fill-red-300/80 text-[10px] font-mono">
                      {h.name}
                    </text>
                  </g>
                );
              })}

          {/* Active & Staged Routes */}
          {showRoutes &&
            activeRoutes.map(({ dispatch, pts }) => {
              if (pts.length < 2) return null;
              const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
              const isApproval = dispatch.status === 'AWAITING_APPROVAL';
              return (
                <g key={dispatch.id}>
                  <polyline
                    points={poly}
                    fill="none"
                    stroke={isApproval ? '#f59e0b' : '#22d3ee'}
                    strokeWidth="2.5"
                    strokeDasharray={isApproval ? '6 4' : '8 4'}
                    opacity="0.9"
                  />
                  {pts.slice(1, -1).map((wp, idx) => (
                    <circle key={idx} cx={wp.x} cy={wp.y} r="4" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="1" />
                  ))}
                </g>
              );
            })}

          {/* Warehouses (Cyan Diamonds) */}
          {warehouses.map((wh) => {
            const { x, y } = project(wh.lat, wh.lng);
            const color = wh.status === 'LOW_STOCK' ? '#f59e0b' : '#38bdf8';
            return (
              <g
                key={wh.id}
                transform={`translate(${x},${y})`}
                className="cursor-pointer"
                onClick={() => setSelectedLabel(`HUB ${wh.code}: ${wh.name} — Status: ${wh.status} (${wh.capacity_pct}% cap)`)}
              >
                <polygon points="0,-10 10,0 0,10 -10,0" fill="#0c192c" stroke={color} strokeWidth="2.2" />
                <text x="14" y="4" className="fill-cyan-200 text-[11px] font-mono font-semibold">
                  {wh.code}
                </text>
              </g>
            );
          })}

          {/* Incidents */}
          {incidents.map((inc) => {
            const { x, y } = project(inc.lat, inc.lng);
            const color =
              inc.status === 'RESOLVED'
                ? '#10b981'
                : inc.severity === 'CRITICAL'
                ? '#ef4444'
                : inc.severity === 'HIGH'
                ? '#f59e0b'
                : '#3b82f6';
            return (
              <g
                key={inc.id}
                transform={`translate(${x},${y})`}
                className="cursor-pointer"
                onClick={() => {
                  setSelectedLabel(
                    `${inc.code} [${inc.severity}/${inc.status}]: ${inc.title} — ${inc.affected_pop.toLocaleString()} affected`
                  );
                  onSelectIncident?.(inc);
                }}
              >
                {inc.status !== 'RESOLVED' && inc.severity === 'CRITICAL' && (
                  <circle cx="0" cy="0" r="14" fill="none" stroke={color} strokeWidth="1.5" className="pulse-ring" />
                )}
                <circle cx="0" cy="0" r="7" fill={color} stroke="#060a13" strokeWidth="2" />
                <text x="11" y="-6" className="fill-slate-100 text-[10px] font-mono font-semibold">
                  {inc.code}
                </text>
              </g>
            );
          })}

          {/* Fleet Units */}
          {fleet.map((unit) => {
            const { x, y } = project(unit.current_lat, unit.current_lng);
            const isMoving = unit.status === 'EN_ROUTE' || unit.status === 'DELIVERING';
            const color = isMoving ? '#10b981' : unit.status === 'MAINTENANCE' ? '#ef4444' : '#94a3b8';
            return (
              <g
                key={unit.id}
                transform={`translate(${x},${y})`}
                className="cursor-pointer"
                onClick={() =>
                  setSelectedLabel(
                    `UNIT ${unit.callsign} (${unit.vehicle_type}) — ${unit.status} | Fuel ${unit.fuel_pct}% | Cap ${unit.capacity_units}u`
                  )
                }
              >
                <rect x="-6" y="-6" width="12" height="12" rx="3" fill="#091322" stroke={color} strokeWidth="2" />
                {isMoving && (
                  <text x="10" y="12" className="fill-emerald-300 text-[10px] font-mono">
                    {unit.callsign}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Bottom Legend & Inspector Bar */}
        <div className="px-3 py-2 bg-slate-950/90 border-t border-cyan-500/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span className="text-cyan-200 truncate">{selectedLabel}</span>
          <div className="flex items-center gap-4 text-slate-400">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" /> Critical Incident
            </span>
            <span className="flex items-center gap-1">
              <WarehouseIcon className="w-3 h-3 text-cyan-400" /> Hub
            </span>
            <span className="flex items-center gap-1">
              <Truck className="w-3 h-3 text-emerald-400" /> En-Route Unit
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
