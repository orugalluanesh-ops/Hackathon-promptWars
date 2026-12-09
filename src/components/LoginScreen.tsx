import React, { useState } from 'react';
import { Lock, Radio, Shield, Terminal } from 'lucide-react';
import { api, setStoredToken } from '../api/client.ts';
import type { AuthUser } from '../types.ts';

interface LoginScreenProps {
  onSuccess: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Commander (Full Override)',
    email: 'commander@reliefgrid.ai',
    pass: 'Commander@2026',
    role: 'COMMANDER',
    color: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20',
  },
  {
    label: 'Operations Lead (Dispatch)',
    email: 'operator@reliefgrid.ai',
    pass: 'Operator@2026',
    role: 'OPERATOR',
    color: 'border-blue-500/40 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20',
  },
  {
    label: 'Compliance Auditor (Read-Only)',
    email: 'auditor@reliefgrid.ai',
    pass: 'Auditor@2026',
    role: 'AUDITOR',
    color: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20',
  },
];

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [email, setEmail] = useState('commander@reliefgrid.ai');
  const [password, setPassword] = useState('Commander@2026');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login(targetEmail, targetPassword);
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md glass-panel rounded-2xl p-7 flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center">
            <Radio className="w-6 h-6 text-cyan-400" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-wider text-slate-100">RELIEFGRID AI</h1>
            <p className="text-xs font-mono text-cyan-400 uppercase">Stage 3 · AI Agent Control Center</p>
          </div>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          Authenticated RBAC Command Access. Sign in with your operational clearance or select a pre-provisioned role profile to evaluate access control.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void performLogin(email, password);
          }}
          className="flex flex-col gap-3"
        >
          <div>
            <label className="text-[11px] font-mono uppercase text-slate-400">Operator Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg bg-slate-950/90 border border-slate-700 focus:border-cyan-400 outline-none px-3 py-2 text-sm text-slate-100"
              required
            />
          </div>
          <div>
            <label className="text-[11px] font-mono uppercase text-slate-400">Access Key / Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg bg-slate-950/90 border border-slate-700 focus:border-cyan-400 outline-none px-3 py-2 text-sm text-slate-100"
              required
            />
          </div>

          {error && (
            <div className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-xs text-red-300 font-mono">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-1 w-full rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-semibold py-2.5 text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
          >
            <Lock className="w-4 h-4" />
            {loading ? 'Verifying Clearance...' : 'Establish Secure Session'}
          </button>
        </form>

        <div className="border-t border-slate-800 pt-4 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 uppercase">
            <Shield className="w-3.5 h-3.5 text-cyan-400" />
            Quick RBAC Role Profiles
          </div>
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.role}
              type="button"
              onClick={() => {
                setEmail(acc.email);
                setPassword(acc.pass);
                void performLogin(acc.email, acc.pass);
              }}
              className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between transition cursor-pointer ${acc.color}`}
            >
              <span className="font-medium">{acc.label}</span>
              <span className="font-mono text-[10px] opacity-80 flex items-center gap-1">
                <Terminal className="w-3 h-3" /> {acc.role}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
