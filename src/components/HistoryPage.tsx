import {useEffect, useMemo, useState} from 'react';
import {
  Ban,
  Camera,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  EMERGENCY_CATEGORY_META,
  MISUSE_ACTION_META,
  RESPONSE_DEPARTMENTS,
} from '../types/emergency';
import type {
  EmergencyCategory,
  EmergencyIncident,
  MisuseRestrictionRecord,
} from '../types/emergency';
import {
  claimAdminPasscode,
  fetchAdminStatus,
  loginAdminPasscode,
  logoutAdminSession,
} from '../hooks/useIncidentsStream';
import type {
  AdminAuthStatus,
  HistoryDeleteScope,
} from '../hooks/useIncidentsStream';
import {SecureIncidentImage} from './SecureIncidentImage';

interface HistoryPageProps {
  incidents: EmergencyIncident[];
  restrictions?: MisuseRestrictionRecord[];
  loading: boolean;
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onNavigateSos: () => void;
  onInspectIncident?: (incidentId: string) => void;
  onLiftRestriction?: (restrictionId: string, token: string) => Promise<unknown>;
  onDeleteIncident?: (id: string, token: string) => Promise<void>;
  onClearHistory?: (scope: HistoryDeleteScope, token: string) => Promise<number>;
}

function formatFullDateTime(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatDuration(startIso?: string, endIso?: string): string {
  if (!startIso || !endIso) return '—';
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return '—';
  }
  const totalSec = Math.round((end - start) / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

export function HistoryPage({
  incidents,
  restrictions = [],
  loading,
  adminToken,
  onSetAdminToken,
  onNavigateSos,
  onInspectIncident,
  onLiftRestriction,
  onDeleteIncident,
  onClearHistory,
}: HistoryPageProps) {
  const [activeTab, setActiveTab] = useState<'resolved' | 'cancelled' | 'misuse'>('resolved');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EmergencyCategory>('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [liftingId, setLiftingId] = useState<string | null>(null);

  const [adminStatus, setAdminStatus] = useState<AdminAuthStatus>({
    configured: true,
    requiresSetup: false,
    authenticated: false,
  });
  const [showAuthForm, setShowAuthForm] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClearScope, setConfirmClearScope] =
    useState<HistoryDeleteScope | null>(null);
  const [clearingScope, setClearingScope] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    url: string;
    caption: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAdminStatus(adminToken)
      .then((status) => {
        if (cancelled) return;
        setAdminStatus(status);
        if (adminToken && !status.authenticated) {
          onSetAdminToken(null);
        }
      })
      .catch(() => {
        // Keep current status on transient error
      });
    return () => {
      cancelled = true;
    };
  }, [adminToken, onSetAdminToken]);

  const adminUnlocked = Boolean(adminToken) && adminStatus.authenticated;

  const handleAdminAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passcodeInput.trim();
    if (!trimmed) {
      setAuthError('Enter an Admin passcode.');
      return;
    }
    setAuthSubmitting(true);
    setAuthError(null);
    setDeleteFeedback(null);
    try {
      const nextToken = adminStatus.requiresSetup
        ? await claimAdminPasscode(trimmed)
        : await loginAdminPasscode(trimmed);
      onSetAdminToken(nextToken);
      setAdminStatus({
        configured: true,
        requiresSetup: false,
        authenticated: true,
      });
      setPasscodeInput('');
      setShowAuthForm(false);
    } catch (err: unknown) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to verify Admin passcode.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLock = async () => {
    await logoutAdminSession(adminToken);
    onSetAdminToken(null);
    setConfirmClearScope(null);
    setAdminStatus((prev) => ({...prev, authenticated: false}));
  };

  const handleSingleDelete = async (id: string) => {
    if (!adminToken || !onDeleteIncident) return;
    setDeletingId(id);
    setDeleteFeedback(null);
    try {
      await onDeleteIncident(id, adminToken);
      setDeleteFeedback(`Deleted record ${id} from campus archive.`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to delete record.';
      setDeleteFeedback(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleBulkClear = async (scope: HistoryDeleteScope) => {
    if (!adminToken || !onClearHistory) return;
    setClearingScope(true);
    setDeleteFeedback(null);
    try {
      const count = await onClearHistory(scope, adminToken);
      setConfirmClearScope(null);
      setDeleteFeedback(
        count > 0
          ? `Removed ${count} archived ${count === 1 ? 'record' : 'records'} cleanly.`
          : 'No matching archived records to remove.'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to clear history.';
      setDeleteFeedback(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setClearingScope(false);
    }
  };

  const resolvedIncidents = useMemo(() => {
    return incidents
      .filter((item) => item.status === 'resolved')
      .sort((a, b) => {
        const aTime = new Date(a.resolvedAt ?? a.updatedAt).getTime();
        const bTime = new Date(b.resolvedAt ?? b.updatedAt).getTime();
        return bTime - aTime;
      });
  }, [incidents]);

  const misuseIncidents = useMemo(() => {
    return incidents
      .filter((item) => item.status === 'false_alarm')
      .sort((a, b) => {
        const aTime = new Date(
          a.flaggedFalseAlarmAt ?? a.updatedAt
        ).getTime();
        const bTime = new Date(
          b.flaggedFalseAlarmAt ?? b.updatedAt
        ).getTime();
        return bTime - aTime;
      });
  }, [incidents]);

  const cancelledIncidents = useMemo(() => {
    return incidents
      .filter((item) => item.status === 'cancelled')
      .sort((a, b) => {
        const aTime = new Date(a.cancelledAt ?? a.updatedAt).getTime();
        const bTime = new Date(b.cancelledAt ?? b.updatedAt).getTime();
        return bTime - aTime;
      });
  }, [incidents]);

  const activeRestrictions = useMemo(() => {
    const now = Date.now();
    return restrictions.filter(
      (r) => r.active && new Date(r.restrictedUntil).getTime() > now
    );
  }, [restrictions]);

  const departmentOptions = useMemo(() => {
    const known = new Set<string>(RESPONSE_DEPARTMENTS.map((d) => d.name));
    resolvedIncidents.forEach((item) => {
      if (item.assignedUnit && item.assignedUnit !== 'Unassigned') {
        known.add(item.assignedUnit);
      }
    });
    return Array.from(known);
  }, [resolvedIncidents]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resolvedIncidents.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (
        departmentFilter !== 'all' &&
        item.assignedUnit !== departmentFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        item.id,
        item.premiseName,
        item.floorRoom,
        item.assignedUnit,
        item.reporterName,
        item.rollNumber ?? '',
        item.department ?? '',
        item.notes,
        item.responderNote,
        EMERGENCY_CATEGORY_META[item.category].label,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [resolvedIncidents, searchQuery, categoryFilter, departmentFilter]);

  const filteredMisuse = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return misuseIncidents;
    return misuseIncidents.filter((item) => {
      const haystack = [
        item.id,
        item.premiseName,
        item.floorRoom,
        item.reporterName,
        item.rollNumber ?? '',
        item.department ?? '',
        item.reporterPhone,
        item.deviceId ?? '',
        item.misuseFlag?.reason ?? '',
        item.responderNote,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [misuseIncidents, searchQuery]);

  const avgResponseText = useMemo(() => {
    const durations: number[] = [];
    for (const item of resolvedIncidents) {
      const end = item.onSceneAt ?? item.resolvedAt;
      if (!end) continue;
      const ms = new Date(end).getTime() - new Date(item.createdAt).getTime();
      if (Number.isFinite(ms) && ms >= 0) {
        durations.push(ms);
      }
    }
    if (durations.length === 0) return '—';
    const avgSec = Math.round(
      durations.reduce((acc, n) => acc + n, 0) / durations.length / 1000
    );
    if (avgSec < 60) return `${avgSec}s`;
    const mins = Math.floor(avgSec / 60);
    const secs = avgSec % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }, [resolvedIncidents]);

  const latestResolvedAt = resolvedIncidents[0]
    ? formatFullDateTime(
        resolvedIncidents[0].resolvedAt ?? resolvedIncidents[0].updatedAt
      )
    : 'No resolved incidents yet';

  if (!adminUnlocked) {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Geethanjali Institute of Science and Technology · Restricted
              Archive
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1">
              Emergency History &amp; Misuse Log
            </h1>
            <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
              Protected archive of campus emergency reports, reporter contact
              records, and disciplinary misuse logs.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateSos}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Back to Emergency SOS
          </button>
        </div>

        <div className="max-w-xl mx-auto w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">
                Admin Access Only · Privacy Protected
              </p>
              <h2 className="text-xl font-extrabold text-slate-900 mt-0.5">
                {adminStatus.requiresSetup
                  ? 'Set Admin Passcode to View History'
                  : 'Sign In to View Emergency History'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                To prevent misuse of reporter names, mobile numbers, scene
                photos, and incident details, the Campus History Archive is
                visible exclusively to authorized GIST Admin staff.
              </p>
            </div>
          </div>

          <form onSubmit={handleAdminAuthSubmit} className="space-y-3">
            <div>
              <label
                htmlFor="history-admin-passcode"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                {adminStatus.requiresSetup
                  ? 'Create Admin Passcode (4–64 characters)'
                  : 'Admin Passcode'}
              </label>
              <input
                id="history-admin-passcode"
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={
                  adminStatus.requiresSetup
                    ? 'Choose a secure Admin passcode'
                    : 'Enter your Admin passcode'
                }
                autoComplete="current-password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            {authError ? (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {authError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              {authSubmitting
                ? 'Verifying...'
                : adminStatus.requiresSetup
                  ? 'Save Passcode & Open History'
                  : 'Unlock Emergency History'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>
              Victims can view or cancel their active alert on the SOS Portal.
            </span>
            <button
              type="button"
              onClick={onNavigateSos}
              className="font-bold text-red-700 hover:text-red-800 underline underline-offset-4 cursor-pointer"
            >
              Go to Emergency SOS Portal
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Geethanjali Institute of Science and Technology · Incident &amp;
            Misuse Archive
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1">
            Emergency History &amp; Misuse Log
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Timestamped log of resolved campus emergencies alongside flagged
            false alarms, prank siren triggers, and active device restrictions.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateSos}
          className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Back to Emergency SOS
        </button>
      </div>

      <div className="bg-white/95 border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            {adminUnlocked ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Lock className="w-4 h-4 text-slate-600 shrink-0" />
            )}
            <div>
              <span className="font-bold text-slate-900">
                {adminUnlocked
                  ? 'Admin Controls Active'
                  : 'Admin-Protected History & Unblock Controls'}
              </span>
              <span className="text-slate-500 ml-2">
                {adminUnlocked
                  ? 'You can delete old records or unblock restricted devices.'
                  : 'Only authorized Admin staff can delete history records or unblock users.'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {adminUnlocked ? (
              <>
                {activeTab === 'resolved' && resolvedIncidents.length > 0 ? (
                  confirmClearScope === 'resolved' ? (
                    <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1 text-xs">
                      <span className="font-semibold text-red-900">
                        Delete all {resolvedIncidents.length} resolved logs?
                      </span>
                      <button
                        type="button"
                        disabled={clearingScope}
                        onClick={() => handleBulkClear('resolved')}
                        className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {clearingScope ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearScope(null)}
                        className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearScope('resolved')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Resolved History ({resolvedIncidents.length})
                    </button>
                  )
                ) : null}

                {activeTab === 'misuse' && misuseIncidents.length > 0 ? (
                  confirmClearScope === 'false_alarm' ? (
                    <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1 text-xs">
                      <span className="font-semibold text-red-900">
                        Delete all {misuseIncidents.length} misuse logs?
                      </span>
                      <button
                        type="button"
                        disabled={clearingScope}
                        onClick={() => handleBulkClear('false_alarm')}
                        className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {clearingScope ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearScope(null)}
                        className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearScope('false_alarm')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Misuse Log ({misuseIncidents.length})
                    </button>
                  )
                ) : null}

                {activeTab === 'cancelled' && cancelledIncidents.length > 0 ? (
                  confirmClearScope === 'cancelled' ? (
                    <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1 text-xs">
                      <span className="font-semibold text-red-900">
                        Delete all {cancelledIncidents.length} cancelled logs?
                      </span>
                      <button
                        type="button"
                        disabled={clearingScope}
                        onClick={() => handleBulkClear('cancelled')}
                        className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {clearingScope ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearScope(null)}
                        className="text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearScope('cancelled')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Cancelled ({cancelledIncidents.length})
                    </button>
                  )
                ) : null}

                <button
                  type="button"
                  onClick={handleAdminLock}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Lock Admin Access
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setShowAuthForm((prev) => !prev);
                  setAuthError(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                {adminStatus.requiresSetup
                  ? 'Setup Admin Delete Passcode'
                  : showAuthForm
                    ? 'Hide Admin Unlock'
                    : 'Unlock Admin Delete'}
              </button>
            )}
          </div>
        </div>

        {showAuthForm && !adminUnlocked ? (
          <form
            onSubmit={handleAdminAuthSubmit}
            className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-2.5"
          >
            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={
                adminStatus.requiresSetup
                  ? 'Create Admin Passcode (4-64 chars, saved hashed on server)'
                  : 'Enter Admin Passcode'
              }
              autoComplete="current-password"
              className="flex-1 min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={authSubmitting}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {authSubmitting
                ? 'Verifying...'
                : adminStatus.requiresSetup
                  ? 'Set Passcode & Unlock'
                  : 'Verify & Unlock'}
            </button>
            {authError ? (
              <p className="w-full text-xs text-red-700 font-medium">
                {authError}
              </p>
            ) : null}
          </form>
        ) : null}

        {deleteFeedback ? (
          <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5">
            {deleteFeedback}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('resolved')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'resolved'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          Resolved Emergencies ({resolvedIncidents.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cancelled')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'cancelled'
              ? 'bg-slate-700 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          Cancelled by Victim ({cancelledIncidents.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('misuse')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'misuse'
              ? 'bg-amber-700 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          False Alarms &amp; Misuse Log ({misuseIncidents.length})
        </button>
      </div>

      {activeTab === 'resolved' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Total Resolved Cases
              </p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
                {resolvedIncidents.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Avg. Response to Scene
              </p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
                {avgResponseText}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Latest Resolution Date &amp; Time
              </p>
              <p className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-2 truncate">
                {latestResolvedAt}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by block, floor, incident ID, department, or notes..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {(
                  [
                    {key: 'all', label: 'All'},
                    {key: 'medical', label: 'Medical'},
                    {key: 'ambulance', label: 'Ambulance'},
                    {key: 'accident', label: 'Accident'},
                    {key: 'safety', label: 'Safety'},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setCategoryFilter(tab.key)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      categoryFilter === tab.key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter by response department"
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 max-w-[240px]"
              >
                <option value="all">All Response Teams</option>
                {departmentOptions.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500 text-center">
              Loading resolved emergency records...
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto mb-2.5" />
              <h2 className="text-base font-bold text-slate-900">
                {resolvedIncidents.length === 0
                  ? 'No resolved emergencies recorded yet'
                  : 'No resolved records match your filters'}
              </h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                {resolvedIncidents.length === 0
                  ? 'When the Admin Department marks any active campus incident as Resolved, its full date, time, location, and assigned department log are stored here.'
                  : 'Try clearing the search term or switching the category and response team filters.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRecords.map((item) => {
                const catMeta = EMERGENCY_CATEGORY_META[item.category];
                const totalDuration = formatDuration(
                  item.createdAt,
                  item.resolvedAt ?? item.updatedAt
                );

                return (
                  <article
                    key={item.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                          <span className="font-sans font-bold text-slate-900">
                            {catMeta.label}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-sans font-semibold">
                            Resolved in {totalDuration}
                          </span>
                        </div>

                        <h2 className="text-base font-bold text-slate-900 mt-1 flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-red-600 shrink-0" />
                          <span>
                            {item.premiseName}
                            {item.floorRoom ? ` · ${item.floorRoom}` : ''}
                          </span>
                        </h2>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          {item.assignedUnit}
                        </span>
                        {onInspectIncident ? (
                          <button
                            type="button"
                            onClick={() => onInspectIncident(item.id)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            View in Dispatch
                          </button>
                        ) : null}
                        {adminUnlocked && onDeleteIncident ? (
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => handleSingleDelete(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {deletingId === item.id ? 'Deleting...' : 'Delete'}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                      <div>
                        <p className="text-slate-500 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          Alert Reported
                        </p>
                        <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {formatFullDateTime(item.createdAt)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Unit Dispatched</p>
                        <p className="font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
                          {formatFullDateTime(
                            item.dispatchedAt ?? item.enRouteAt
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Arrived On Scene</p>
                        <p className="font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
                          {formatFullDateTime(item.onSceneAt)}
                        </p>
                      </div>
                      <div>
                        <p className="text-emerald-700 font-medium">
                          Resolved Date &amp; Time
                        </p>
                        <p className="font-mono font-bold text-emerald-800 tabular-nums mt-0.5">
                          {formatFullDateTime(item.resolvedAt ?? item.updatedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-800">
                          Reporter:
                        </span>{' '}
                        {item.reporterName}
                        {item.rollNumber ? ` · ${item.rollNumber}` : ''}
                        {item.department ? ` (${item.department})` : ''}
                        {item.reporterPhone ? ` (${item.reporterPhone})` : ''}
                        <span className="mx-2 text-slate-300">|</span>
                        <span className="font-mono tabular-nums">
                          Pin: {item.location.lat.toFixed(5)},{' '}
                          {item.location.lng.toFixed(5)}
                        </span>
                      </div>
                    </div>

                    {item.photoUrl ? (
                      <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <SecureIncidentImage
                          src={item.photoUrl}
                          adminToken={adminToken}
                          alt={`Captured scene for ${item.id}`}
                          className="w-20 h-14 rounded object-cover shrink-0 border border-slate-200"
                        />
                        <div className="min-w-0 flex-1 text-xs">
                          <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                            <Camera className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            Captured Scene Moment Attached
                          </p>
                          <p className="text-slate-500 truncate mt-0.5">
                            {item.photoCapturedAt
                              ? `Captured ${formatFullDateTime(item.photoCapturedAt)}`
                              : 'Submitted via SOS Camera'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxPhoto({
                              url: item.photoUrl!,
                              caption: `${item.id} · ${item.premiseName}${item.floorRoom ? ` (${item.floorRoom})` : ''}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                          View Photo
                        </button>
                      </div>
                    ) : null}

                    {item.notes || item.responderNote ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        {item.notes ? (
                          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700">
                            <span className="font-semibold text-slate-900">
                              Reporter Details:{' '}
                            </span>
                            {item.notes}
                          </div>
                        ) : null}
                        {item.responderNote ? (
                          <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 text-slate-700">
                            <span className="font-semibold text-emerald-900">
                              Resolution Log:{' '}
                            </span>
                            {item.responderNote}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : activeTab === 'cancelled' ? (
        <div className="space-y-4">
          {cancelledIncidents.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <CheckCircle2 className="w-9 h-9 text-slate-400 mx-auto mb-2.5" />
              <h2 className="text-base font-bold text-slate-900">
                No Cancelled Requests Recorded
              </h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                When a reporter cancels an SOS request before responders arrive
                on scene, the timestamped cancellation log appears here.
              </p>
            </div>
          ) : (
            cancelledIncidents.map((item) => (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-500">
                      <span className="font-sans font-bold text-slate-700">
                        {EMERGENCY_CATEGORY_META[item.category].label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Cancelled {formatFullDateTime(item.cancelledAt ?? item.updatedAt)}
                      </span>
                    </div>
                    <h2 className="text-base font-bold text-slate-900 mt-1">
                      {item.premiseName}
                      {item.floorRoom ? ` · ${item.floorRoom}` : ''}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onInspectIncident ? (
                      <button
                        type="button"
                        onClick={() => onInspectIncident(item.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        View in Dispatch
                      </button>
                    ) : null}
                    {adminUnlocked && onDeleteIncident ? (
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => handleSingleDelete(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {deletingId === item.id ? 'Deleting...' : 'Delete'}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div>
                    <p className="text-slate-500">Alert Sent</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {formatFullDateTime(item.createdAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Reporter</p>
                    <p className="font-semibold text-slate-800 mt-0.5 truncate">
                      {item.reporterName}
                      {item.rollNumber ? ` · ${item.rollNumber}` : ''}
                      {item.reporterPhone ? ` (${item.reporterPhone})` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Cancellation Reason</p>
                    <p className="font-semibold text-slate-800 mt-0.5">
                      {item.cancelReason ?? 'Issue resolved before arrival'}
                    </p>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {activeRestrictions.length > 0 ? (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                  <Ban className="w-4 h-4 text-amber-700" />
                  Blocked Users &amp; 24-Hour SOS Restrictions (
                  {activeRestrictions.length})
                </h2>
                <span className="text-xs text-amber-900">
                  {adminUnlocked
                    ? 'Click Unblock User to restore SOS access immediately.'
                    : 'Unlock Admin controls above to unblock restricted devices.'}
                </span>
              </div>
              <div className="divide-y divide-amber-200 bg-white rounded-lg border border-amber-200">
                {activeRestrictions.map((rst) => {
                  const linked = incidents.find((i) => i.id === rst.incidentId);
                  return (
                    <div
                      key={rst.id}
                      className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-semibold text-slate-900">
                          {linked?.reporterName ?? 'Campus Reporter'} · Device:{' '}
                          <span className="font-mono">
                            {rst.deviceId ?? 'Unknown'}
                          </span>
                          {rst.reporterPhone ? ` · Phone: ${rst.reporterPhone}` : ''}
                        </p>
                        <p className="text-slate-600">
                          Reason: {rst.reason} · Alert {rst.incidentId} · Blocked
                          until{' '}
                          <span className="font-mono tabular-nums">
                            {formatFullDateTime(rst.restrictedUntil)}
                          </span>
                        </p>
                      </div>
                      {adminUnlocked && adminToken && onLiftRestriction ? (
                        <button
                          type="button"
                          disabled={liftingId === rst.id}
                          onClick={async () => {
                            setLiftingId(rst.id);
                            try {
                              await onLiftRestriction(rst.id, adminToken);
                              setDeleteFeedback(
                                `Unblocked ${linked?.reporterName ?? rst.deviceId ?? 'user'} cleanly.`
                              );
                            } catch (err: unknown) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to unblock user.';
                              setDeleteFeedback(msg);
                              if (msg.toLowerCase().includes('admin')) {
                                onSetAdminToken(null);
                              }
                            } finally {
                              setLiftingId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          {liftingId === rst.id ? 'Unblocking...' : 'Unblock User'}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search false alarms by device ID, block, reporter, or misuse reason..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {filteredMisuse.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <ShieldAlert className="w-9 h-9 text-amber-600 mx-auto mb-2.5" />
              <h2 className="text-base font-bold text-slate-900">
                No False Alarms or Prank Misuse Logged
              </h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                Any SOS triggered as a prank, repeated button mashing, or fake
                alarm can be flagged from Admin Dispatch and recorded here with
                full device and timestamp details.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredMisuse.map((item) => {
                const matchingBlock =
                  activeRestrictions.find(
                    (r) =>
                      (Boolean(item.deviceId) && r.deviceId === item.deviceId) ||
                      (Boolean(item.reporterPhone) &&
                        r.reporterPhone === item.reporterPhone)
                  ) ?? null;

                return (
                <article
                  key={item.id}
                  className="bg-white border border-amber-200 rounded-xl p-5 flex flex-col gap-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-500">
                        <span className="font-sans font-bold text-amber-800">
                          {item.misuseFlag?.reason ?? 'False Alarm / Misuse'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Flagged{' '}
                          {formatFullDateTime(
                            item.misuseFlag?.flaggedAt ??
                              item.flaggedFalseAlarmAt ??
                              item.updatedAt
                          )}
                        </span>
                      </div>
                      <h2 className="text-base font-bold text-slate-900 mt-1">
                        {item.premiseName}
                        {item.floorRoom ? ` · ${item.floorRoom}` : ''}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {matchingBlock &&
                      adminUnlocked &&
                      adminToken &&
                      onLiftRestriction ? (
                        <button
                          type="button"
                          disabled={liftingId === matchingBlock.id}
                          onClick={async () => {
                            setLiftingId(matchingBlock.id);
                            try {
                              await onLiftRestriction(
                                matchingBlock.id,
                                adminToken
                              );
                              setDeleteFeedback(
                                `Unblocked ${item.reporterName} (${item.deviceId ?? item.id}) cleanly.`
                              );
                            } catch (err: unknown) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to unblock user.';
                              setDeleteFeedback(msg);
                              if (msg.toLowerCase().includes('admin')) {
                                onSetAdminToken(null);
                              }
                            } finally {
                              setLiftingId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          {liftingId === matchingBlock.id
                            ? 'Unblocking...'
                            : 'Unblock User'}
                        </button>
                      ) : null}
                      {onInspectIncident ? (
                        <button
                          type="button"
                          onClick={() => onInspectIncident(item.id)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          View in Dispatch
                        </button>
                      ) : null}
                      {adminUnlocked && onDeleteIncident ? (
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => handleSingleDelete(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingId === item.id ? 'Deleting...' : 'Delete'}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <p className="text-slate-500">Triggered Date &amp; Time</p>
                      <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                        {formatFullDateTime(item.createdAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Device &amp; Reporter</p>
                      <p className="font-mono font-semibold text-slate-800 mt-0.5 truncate">
                        {item.deviceId ?? 'No Device Tag'} ·{' '}
                        <span className="font-sans">
                          {item.reporterName}
                          {item.rollNumber ? ` (${item.rollNumber})` : ''}
                        </span>
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Disciplinary Action</p>
                      <p className="font-semibold text-amber-900 mt-0.5">
                        {item.misuseFlag
                          ? MISUSE_ACTION_META[item.misuseFlag.action].label
                          : 'Warning Logged'}
                      </p>
                    </div>
                  </div>

                  {item.photoUrl ? (
                    <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/40 p-2.5">
                      <SecureIncidentImage
                        src={item.photoUrl}
                        adminToken={adminToken}
                        alt={`Captured scene for ${item.id}`}
                        className="w-20 h-14 rounded object-cover shrink-0 border border-amber-200"
                      />
                      <div className="min-w-0 flex-1 text-xs">
                        <p className="font-semibold text-slate-900">
                          Attached Scene Photo
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxPhoto({
                            url: item.photoUrl!,
                            caption: `${item.id} · ${item.premiseName}`,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        View Photo
                      </button>
                    </div>
                  ) : null}

                  {item.responderNote ? (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 text-xs text-slate-800">
                      <span className="font-semibold text-amber-950">
                        Proctor / Admin Note:{' '}
                      </span>
                      {item.responderNote}
                    </div>
                  ) : null}
                </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {lightboxPhoto ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="bg-white rounded-xl max-w-3xl w-full overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-slate-900 truncate">
                Archived Scene Photo · {lightboxPhoto.caption}
              </p>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                aria-label="Close enlarged photo"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-hidden">
              <SecureIncidentImage
                src={lightboxPhoto.url}
                adminToken={adminToken}
                alt={lightboxPhoto.caption}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
