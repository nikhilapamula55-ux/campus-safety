import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Ambulance,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  GraduationCap,
  Link2,
  Lock,
  LogOut,
  Navigation,
  Pause,
  Phone,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Smartphone,
  Trash2,
  Unlink,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import {
  CAMPUS_PREMISES,
  EMERGENCY_CATEGORY_META,
  MISUSE_ACTION_META,
  MISUSE_REASONS,
  RESPONSE_DEPARTMENTS,
  STATUS_META,
  getCompassBearing,
  getRecommendedUnit,
  haversineMeters,
  offsetLatLngByMeters,
} from '../types/emergency';
import type {
  AlertSignalSummary,
  AssignedUnit,
  CampusPlaceInfo,
  DispatchOriginId,
  EmergencyIncident,
  EnrolledMember,
  EnrolledMemberRole,
  IncidentStatus,
  LatLngPoint,
  MisuseAction,
  MisuseReason,
  MisuseRestrictionRecord,
} from '../types/emergency';
import {CampusRouteDisplay} from './CampusRouteDisplay';
import type {RouteSummary} from './CampusRouteDisplay';
import {CampusFallbackMap} from './CampusFallbackMap';
import {SecureIncidentImage} from './SecureIncidentImage';
import {computeInternalCampusRoute} from '../utils/campusRouting';
import {
  claimAdminPasscode,
  fetchAdminStatus,
  getOrCreateCampusDeviceId,
  loginAdminPasscode,
  logoutAdminSession,
  playEmergencyAlertChime,
  stopEmergencySiren,
} from '../hooks/useIncidentsStream';
import type {
  AdminAuthStatus,
  NewEnrolledMemberInput,
  UpdateIncidentPayload,
} from '../hooks/useIncidentsStream';

interface AdminConsoleProps {
  campusPlace: CampusPlaceInfo | null;
  campusLoading: boolean;
  campusError: string | null;
  mapsApiAvailable: boolean;
  incidents: EmergencyIncident[];
  alertSignals?: AlertSignalSummary[];
  restrictions?: MisuseRestrictionRecord[];
  enrolledMembers?: EnrolledMember[];
  loading: boolean;
  sseConnected: boolean;
  soundMuted: boolean;
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onNavigateSos?: () => void;
  initialSelectedId?: string | null;
  onToggleSound: () => void;
  onOpenHistory?: () => void;
  onUpdateIncident: (
    id: string,
    payload: UpdateIncidentPayload,
    adminToken: string
  ) => Promise<EmergencyIncident>;
  onLiftRestriction?: (
    restrictionId: string,
    adminToken: string
  ) => Promise<unknown>;
  onEnrollMember?: (
    member: NewEnrolledMemberInput,
    adminToken: string
  ) => Promise<EnrolledMember>;
  onBulkEnrollMembers?: (
    members: NewEnrolledMemberInput[],
    adminToken: string
  ) => Promise<{
    added: EnrolledMember[];
    skipped: Array<{rollNumber: string; reason: string}>;
  }>;
  onDeleteEnrolledMember?: (
    memberId: string,
    adminToken: string
  ) => Promise<void>;
  onDeleteGraduatedBatch?: (
    batch: string,
    adminToken: string
  ) => Promise<number>;
  onPairDevice?: (
    memberId: string,
    deviceId: string,
    adminToken: string
  ) => Promise<EnrolledMember>;
  onUnlinkMemberDevices?: (
    memberId: string,
    adminToken: string
  ) => Promise<EnrolledMember>;
}

const DEPARTMENT_GROUPS = Array.from(
  new Set(RESPONSE_DEPARTMENTS.map((d) => d.group))
);

const LIFECYCLE_STEPS: Array<{key: IncidentStatus; label: string}> = [
  {key: 'alerted', label: 'Alerted'},
  {key: 'dispatched', label: 'Dispatched'},
  {key: 'en_route', label: 'En Route'},
  {key: 'on_scene', label: 'On Scene'},
  {key: 'resolved', label: 'Resolved'},
];

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function FocusMapPoint({point}: {point: LatLngPoint | null}) {
  const map = useMap();
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!map || initializedRef.current) return;
    initializedRef.current = true;
    map.setMapTypeId('hybrid');
  }, [map]);

  useEffect(() => {
    if (!map || !point) return;
    map.panTo(point);
    const currentZoom = map.getZoom();
    if (typeof currentZoom === 'number' && currentZoom < 18) {
      map.setZoom(18);
    }
  }, [map, point?.lat, point?.lng]);
  return null;
}

function interpolatePathPoint(
  path: LatLngPoint[],
  fraction: number
): LatLngPoint | null {
  if (!path || path.length === 0) return null;
  if (path.length === 1) return path[0];
  const clamped = Math.max(0, Math.min(1, fraction));
  const scaled = clamped * (path.length - 1);
  const idx = Math.floor(scaled);
  const nextIdx = Math.min(path.length - 1, idx + 1);
  const t = scaled - idx;
  const a = path[idx];
  const b = path[nextIdx];
  return {
    lat: Number((a.lat + (b.lat - a.lat) * t).toFixed(6)),
    lng: Number((a.lng + (b.lng - a.lng) * t).toFixed(6)),
  };
}

export function AdminConsole({
  campusPlace,
  campusLoading,
  campusError,
  mapsApiAvailable,
  incidents,
  alertSignals = [],
  restrictions = [],
  enrolledMembers = [],
  loading,
  sseConnected,
  soundMuted,
  adminToken,
  onSetAdminToken,
  onNavigateSos,
  initialSelectedId,
  onToggleSound,
  onOpenHistory,
  onUpdateIncident,
  onLiftRestriction,
  onEnrollMember,
  onBulkEnrollMembers,
  onDeleteEnrolledMember,
  onDeleteGraduatedBatch,
  onPairDevice,
  onUnlinkMemberDevices,
}: AdminConsoleProps) {
  const currentBrowserDeviceId = useMemo(() => getOrCreateCampusDeviceId(), []);
  const [adminView, setAdminView] = useState<'dispatch' | 'roster'>('dispatch');
  const [adminStatus, setAdminStatus] = useState<AdminAuthStatus>({
    configured: true,
    requiresSetup: false,
    authenticated: false,
  });
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [authSubmitting, setAuthSubmitting] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sirenSilencedLocally, setSirenSilencedLocally] =
    useState<boolean>(false);
  const [pairingMemberId, setPairingMemberId] = useState<string | null>(null);
  const [copiedPassMemberId, setCopiedPassMemberId] = useState<string | null>(
    null
  );

  const [enrollRoll, setEnrollRoll] = useState<string>('');
  const [enrollName, setEnrollName] = useState<string>('');
  const [enrollPhone, setEnrollPhone] = useState<string>('');
  const [enrollRole, setEnrollRole] = useState<EnrolledMemberRole>('student');
  const [enrollDept, setEnrollDept] = useState<string>('');
  const [enrollBatch, setEnrollBatch] = useState<string>('');
  const [enrollSubmitting, setEnrollSubmitting] = useState<boolean>(false);
  const [bulkOpen, setBulkOpen] = useState<boolean>(false);
  const [bulkText, setBulkText] = useState<string>('');
  const [bulkSubmitting, setBulkSubmitting] = useState<boolean>(false);
  const [rosterSearch, setRosterSearch] = useState<string>('');
  const [rosterRoleFilter, setRosterRoleFilter] = useState<
    'all' | EnrolledMemberRole
  >('all');
  const [selectedBatchToDelete, setSelectedBatchToDelete] =
    useState<string>('');
  const [confirmBatchDelete, setConfirmBatchDelete] = useState<boolean>(false);
  const [rosterFeedback, setRosterFeedback] = useState<string | null>(null);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [deletingMemberId, setDeletingMemberId] = useState<string | null>(null);

  const [filter, setFilter] = useState<
    'active' | 'resolved' | 'misuse' | 'all'
  >('active');
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId ?? null
  );
  const [originBaseId, setOriginBaseId] =
    useState<DispatchOriginId>('medical-bay');
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING'>(
    'WALKING'
  );
  const [mapMode, setMapMode] = useState<'satellite' | 'campus_plan'>(
    mapsApiAvailable ? 'satellite' : 'campus_plan'
  );
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [focusedWaypoint, setFocusedWaypoint] = useState<LatLngPoint | null>(
    null
  );

  const [responderNote, setResponderNote] = useState<string>('');
  const [selectedUnit, setSelectedUnit] = useState<AssignedUnit>(
    'Emergency Nurse & Medical Dispensary'
  );
  const [updating, setUpdating] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveGpsTracking, setLiveGpsTracking] = useState<boolean>(false);
  const [autoRouteEnabled, setAutoRouteEnabled] = useState<boolean>(true);
  const [autoDispatchIncoming, setAutoDispatchIncoming] =
    useState<boolean>(false);
  const [autoResolvePausedIds, setAutoResolvePausedIds] = useState<
    Record<string, boolean>
  >({});
  const [onSceneSecondsLeft, setOnSceneSecondsLeft] = useState<number | null>(
    null
  );
  const [sirenTestCooldown, setSirenTestCooldown] = useState<boolean>(false);
  const [showMisusePanel, setShowMisusePanel] = useState<boolean>(false);
  const [misuseReason, setMisuseReason] = useState<MisuseReason>(
    MISUSE_REASONS[0]
  );
  const [misuseAction, setMisuseAction] = useState<MisuseAction>(
    'device_restricted_24h'
  );
  const [liftingId, setLiftingId] = useState<string | null>(null);
  const [unblockFeedback, setUnblockFeedback] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    url: string;
    caption: string;
  } | null>(null);

  const routeSummaryRef = useRef<RouteSummary | null>(null);
  const fallbackCampusRouteRef = useRef<ReturnType<
    typeof computeInternalCampusRoute
  > | null>(null);
  const onUpdateIncidentRef = useRef(onUpdateIncident);
  const gpsWatchRef = useRef<number | null>(null);
  const autoDispatchedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    routeSummaryRef.current = routeSummary;
    onUpdateIncidentRef.current = onUpdateIncident;
  });

  useEffect(() => {
    let cancelled = false;
    setAuthChecking(true);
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
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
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
      setAuthError('Enter your Admin passcode.');
      return;
    }
    setAuthSubmitting(true);
    setAuthError(null);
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
    } catch (err: unknown) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to verify Admin passcode.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLock = async () => {
    stopEmergencySiren();
    setLiveGpsTracking(false);
    await logoutAdminSession(adminToken);
    onSetAdminToken(null);
    setAdminStatus((prev) => ({...prev, authenticated: false}));
  };

  useEffect(() => {
    if (!mapsApiAvailable) {
      setMapMode('campus_plan');
    }
  }, [mapsApiAvailable]);

  useEffect(() => {
    if (!initialSelectedId) return;
    setSelectedId(initialSelectedId);
    const matched = incidents.find((i) => i.id === initialSelectedId);
    if (matched?.status === 'resolved') {
      setFilter('resolved');
    } else if (matched?.status === 'false_alarm') {
      setFilter('misuse');
    } else if (matched?.status === 'cancelled') {
      setFilter('all');
    }
  }, [initialSelectedId, incidents]);

  const filteredIncidents = useMemo(() => {
    if (filter === 'active') {
      return incidents.filter(
        (i) =>
          i.status !== 'resolved' &&
          i.status !== 'false_alarm' &&
          i.status !== 'cancelled'
      );
    }
    if (filter === 'resolved') {
      return incidents.filter((i) => i.status === 'resolved');
    }
    if (filter === 'misuse') {
      return incidents.filter((i) => i.status === 'false_alarm');
    }
    return incidents;
  }, [incidents, filter]);

  const unacknowledgedAlerts = useMemo(
    () => incidents.filter((i) => i.status === 'alerted'),
    [incidents]
  );

  const ringingSignals = useMemo<AlertSignalSummary[]>(
    () =>
      adminUnlocked
        ? unacknowledgedAlerts.map((i) => ({
            id: i.id,
            category: i.category,
            status: i.status,
            premiseName: i.premiseName,
            floorRoom: i.floorRoom,
            createdAt: i.createdAt,
          }))
        : alertSignals,
    [adminUnlocked, unacknowledgedAlerts, alertSignals]
  );

  const prevUnackCountRef = useRef<number>(0);

  useEffect(() => {
    if (ringingSignals.length > prevUnackCountRef.current) {
      setSirenSilencedLocally(false);
    }
    if (ringingSignals.length === 0) {
      setSirenSilencedLocally(false);
    }
    prevUnackCountRef.current = ringingSignals.length;
  }, [ringingSignals.length]);

  const sirenRinging =
    ringingSignals.length > 0 && !soundMuted && !sirenSilencedLocally;

  useEffect(() => {
    if (!sirenRinging) {
      return;
    }

    playEmergencyAlertChime();
    const intervalId = window.setInterval(() => {
      playEmergencyAlertChime();
    }, 3600);

    const handleFirstInteraction = () => {
      playEmergencyAlertChime();
    };
    window.addEventListener('pointerdown', handleFirstInteraction, {once: true});
    window.addEventListener('keydown', handleFirstInteraction, {once: true});

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
    };
  }, [sirenRinging]);

  const selectedIncident = useMemo(() => {
    if (selectedId) {
      const found = incidents.find((i) => i.id === selectedId);
      if (found) return found;
    }
    return filteredIncidents[0] ?? incidents[0] ?? null;
  }, [incidents, filteredIncidents, selectedId]);

  const deviceTriggerCount = useMemo(() => {
    if (!selectedIncident?.deviceId) return 0;
    return incidents.filter(
      (i) => i.deviceId === selectedIncident.deviceId
    ).length;
  }, [incidents, selectedIncident?.deviceId]);

  const activeRestrictions = useMemo(() => {
    const now = Date.now();
    return restrictions.filter(
      (r) => r.active && new Date(r.restrictedUntil).getTime() > now
    );
  }, [restrictions]);

  const selectedIncidentActiveRestriction = useMemo(() => {
    if (!selectedIncident) return null;
    return (
      activeRestrictions.find(
        (r) =>
          (Boolean(selectedIncident.deviceId) &&
            r.deviceId === selectedIncident.deviceId) ||
          (Boolean(selectedIncident.reporterPhone) &&
            r.reporterPhone === selectedIncident.reporterPhone)
      ) ?? null
    );
  }, [activeRestrictions, selectedIncident]);

  const handleUnblockUser = async (restrictionId: string) => {
    if (!onLiftRestriction || !adminToken) return;
    setLiftingId(restrictionId);
    setUnblockFeedback(null);
    setActionError(null);
    try {
      await onLiftRestriction(restrictionId, adminToken);
      setUnblockFeedback('User SOS access has been unblocked cleanly.');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to unblock user.';
      setActionError(msg);
      if (msg.toLowerCase().includes('admin')) {
        onSetAdminToken(null);
      }
    } finally {
      setLiftingId(null);
    }
  };

  const rosterStats = useMemo(() => {
    const students = enrolledMembers.filter((m) => m.role === 'student').length;
    const staff = enrolledMembers.filter((m) => m.role === 'staff').length;
    return {
      total: enrolledMembers.length,
      students,
      staff,
    };
  }, [enrolledMembers]);

  const graduationBatches = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of enrolledMembers) {
      const label = m.batchOrDesignation?.trim();
      if (!label) continue;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
  }, [enrolledMembers]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return enrolledMembers.filter((m) => {
      if (rosterRoleFilter !== 'all' && m.role !== rosterRoleFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        m.rollNumber,
        m.fullName,
        m.phone,
        m.department ?? '',
        m.batchOrDesignation ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [enrolledMembers, rosterSearch, rosterRoleFilter]);

  const handleSingleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onEnrollMember || !adminToken) return;
    setRosterError(null);
    setRosterFeedback(null);

    const roll = enrollRoll.trim().toUpperCase();
    const name = enrollName.trim();
    const digits = enrollPhone.replace(/\D/g, '').slice(-10);
    if (roll.length < 2) {
      setRosterError('Enter a valid Roll No. / Employee ID.');
      return;
    }
    if (name.length < 2) {
      setRosterError('Enter full name of the student or staff member.');
      return;
    }
    if (digits.length < 10) {
      setRosterError('Enter a valid 10-digit mobile number.');
      return;
    }

    setEnrollSubmitting(true);
    try {
      const added = await onEnrollMember(
        {
          rollNumber: roll,
          fullName: name,
          phone: enrollPhone.trim(),
          role: enrollRole,
          department: enrollDept.trim() || 'General',
          batchOrDesignation: enrollBatch.trim() || undefined,
        },
        adminToken
      );
      setRosterFeedback(
        `Enrolled ${added.fullName} (${added.rollNumber}) — authorized to submit SOS alerts.`
      );
      setEnrollRoll('');
      setEnrollName('');
      setEnrollPhone('');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to enroll member.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setEnrollSubmitting(false);
    }
  };

  const handleBulkEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onBulkEnrollMembers || !adminToken) return;
    setRosterError(null);
    setRosterFeedback(null);

    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: NewEnrolledMemberInput[] = [];

    for (const line of lines) {
      const parts = line.split(/[,\t|;]+/).map((p) => p.trim());
      if (parts.length < 3) continue;
      if (
        parts[0].toLowerCase().includes('roll') &&
        parts[1].toLowerCase().includes('name')
      ) {
        continue;
      }
      const [rollNumber, fullName, phone, rawRole, department, batchYear] = parts;
      if (
        !rollNumber ||
        !fullName ||
        phone.replace(/\D/g, '').slice(-10).length < 10
      ) {
        continue;
      }
      const role: EnrolledMemberRole =
        rawRole?.toLowerCase() === 'staff' ? 'staff' : 'student';
      parsed.push({
        rollNumber,
        fullName,
        phone,
        role,
        department: department || 'General',
        batchOrDesignation: batchYear || undefined,
      });
    }

    if (parsed.length === 0) {
      setRosterError(
        'No valid rows found. Use format: RollNo, Full Name, 10-digit Mobile, student/staff, Dept, Batch'
      );
      return;
    }

    setBulkSubmitting(true);
    try {
      const res = await onBulkEnrollMembers(parsed, adminToken);
      setRosterFeedback(
        `Bulk enrollment complete: added ${res.added.length} members` +
          (res.skipped.length > 0
            ? ` (${res.skipped.length} duplicates/invalid skipped).`
            : '.')
      );
      setBulkText('');
      setBulkOpen(false);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to bulk enroll members.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleDeleteMember = async (member: EnrolledMember) => {
    if (!onDeleteEnrolledMember || !adminToken) return;
    setDeletingMemberId(member.id);
    setRosterError(null);
    setRosterFeedback(null);
    try {
      await onDeleteEnrolledMember(member.id, adminToken);
      setRosterFeedback(
        `Removed ${member.fullName} (${member.rollNumber}) from GIST active roster. Their future SOS requests are now blocked.`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to delete member.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setDeletingMemberId(null);
    }
  };

  const handleDeleteBatch = async () => {
    if (!onDeleteGraduatedBatch || !adminToken || !selectedBatchToDelete) return;
    setRosterError(null);
    setRosterFeedback(null);
    try {
      const removed = await onDeleteGraduatedBatch(
        selectedBatchToDelete,
        adminToken
      );
      setRosterFeedback(
        `Removed ${removed} members in graduated/exited batch "${selectedBatchToDelete}".`
      );
      setSelectedBatchToDelete('');
      setConfirmBatchDelete(false);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to remove batch.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    }
  };

  const handlePairCurrentBrowser = async (member: EnrolledMember) => {
    if (!onPairDevice || !adminToken) return;
    setPairingMemberId(member.id);
    setRosterError(null);
    setRosterFeedback(null);
    try {
      await onPairDevice(member.id, currentBrowserDeviceId, adminToken);
      setRosterFeedback(
        `Paired this browser (${currentBrowserDeviceId}) with ${member.fullName} (${member.rollNumber}). Emergency SOS will now auto-detect them immediately.`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to pair browser.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setPairingMemberId(null);
    }
  };

  const handleUnlinkMemberDevices = async (member: EnrolledMember) => {
    if (!onUnlinkMemberDevices || !adminToken) return;
    setPairingMemberId(member.id);
    setRosterError(null);
    setRosterFeedback(null);
    try {
      await onUnlinkMemberDevices(member.id, adminToken);
      setRosterFeedback(
        `Unlinked registered devices for ${member.fullName} (${member.rollNumber}).`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to unlink devices.';
      setRosterError(msg);
      if (msg.toLowerCase().includes('authorization')) {
        onSetAdminToken(null);
      }
    } finally {
      setPairingMemberId(null);
    }
  };

  const handleCopyPassLink = async (member: EnrolledMember) => {
    if (!member.memberPassToken) return;
    const passUrl = `${window.location.origin}/?gistPass=${encodeURIComponent(
      member.memberPassToken
    )}`;
    try {
      await navigator.clipboard.writeText(passUrl);
      setCopiedPassMemberId(member.id);
      setRosterFeedback(
        `Copied 1-Tap Auto-Detect Pass Link for ${member.fullName} (${member.rollNumber}). When opened on their phone, SOS detects them automatically without login.`
      );
      window.setTimeout(() => {
        setCopiedPassMemberId((prev) => (prev === member.id ? null : prev));
      }, 2500);
    } catch {
      setRosterFeedback(
        `1-Tap Pass Link for ${member.rollNumber}: ${passUrl}`
      );
    }
  };

  useEffect(() => {
    if (!selectedIncident) return;
    setFocusedWaypoint(null);
    setShowMisusePanel(false);
    setResponderNote(selectedIncident.responderNote ?? '');
    if (selectedIncident.dispatchOriginId) {
      setOriginBaseId(selectedIncident.dispatchOriginId);
    }
    if (selectedIncident.assignedUnit !== 'Unassigned') {
      setSelectedUnit(selectedIncident.assignedUnit);
    } else {
      setSelectedUnit(
        getRecommendedUnit(
          selectedIncident.category,
          selectedIncident.premiseId
        )
      );
    }
  }, [selectedIncident?.id]);

  const selectedUnitMeta = useMemo(
    () => RESPONSE_DEPARTMENTS.find((d) => d.name === selectedUnit) ?? null,
    [selectedUnit]
  );

  const isLegacyCustomUnit =
    selectedUnit !== 'Unassigned' && !selectedUnitMeta;

  const originPremise =
    CAMPUS_PREMISES.find((p) => p.id === originBaseId) ?? CAMPUS_PREMISES[0];

  const targetPremise = selectedIncident
    ? CAMPUS_PREMISES.find((p) => p.id === selectedIncident.premiseId)
    : undefined;

  const dispatchOrigin: LatLngPoint | null = useMemo(() => {
    if (!campusPlace) return null;
    return offsetLatLngByMeters(
      campusPlace.center,
      originPremise.northMeters,
      originPremise.eastMeters
    );
  }, [
    campusPlace?.center.lat,
    campusPlace?.center.lng,
    originPremise.northMeters,
    originPremise.eastMeters,
  ]);

  const handleRouteSummary = useCallback(
    (summary: RouteSummary | null, err: string | null) => {
      setRouteSummary(summary);
      setRouteError(err);
    },
    []
  );

  const showGoogleSatellite =
    mapsApiAvailable && mapMode === 'satellite' && Boolean(campusPlace);

  // Compute pure-TS campus route summary whenever using the interactive Campus Map fallback
  const fallbackCampusRoute = useMemo(() => {
    if (!campusPlace || !selectedIncident) return null;
    return computeInternalCampusRoute({
      campusCenter: campusPlace.center,
      originBaseId,
      destination: selectedIncident.location,
      premiseId: selectedIncident.premiseId,
      premiseName: selectedIncident.premiseName,
      floorRoom: selectedIncident.floorRoom,
      travelMode,
    });
  }, [
    campusPlace?.center.lat,
    campusPlace?.center.lng,
    originBaseId,
    selectedIncident?.id,
    selectedIncident?.location.lat,
    selectedIncident?.location.lng,
    selectedIncident?.premiseId,
    selectedIncident?.premiseName,
    selectedIncident?.floorRoom,
    travelMode,
  ]);

  useEffect(() => {
    fallbackCampusRouteRef.current = fallbackCampusRoute;
  }, [fallbackCampusRoute]);

  useEffect(() => {
    if (showGoogleSatellite) return;
    if (!fallbackCampusRoute) {
      setRouteSummary(null);
      setRouteError(null);
      return;
    }
    setRouteSummary({
      distanceMeters: fallbackCampusRoute.distanceMeters,
      durationMillis: fallbackCampusRoute.durationMillis,
      path: fallbackCampusRoute.path,
      waypoints: fallbackCampusRoute.waypoints,
      steps: fallbackCampusRoute.steps,
      isInternalCampusRoute: true,
    });
    setRouteError(null);
  }, [showGoogleSatellite, fallbackCampusRoute]);

  useEffect(() => {
    if (
      !selectedIncident ||
      selectedIncident.status !== 'en_route' ||
      !liveGpsTracking
    ) {
      if (gpsWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      if (!selectedIncident || selectedIncident.status !== 'en_route') {
        setLiveGpsTracking(false);
      }
    }
  }, [selectedIncident?.id, selectedIncident?.status, liveGpsTracking]);

  // Automatic Stage 1 -> 2: Dispatched -> En Route once route is ready
  useEffect(() => {
    if (
      !adminUnlocked ||
      !adminToken ||
      !autoRouteEnabled ||
      !selectedIncident ||
      selectedIncident.status !== 'dispatched' ||
      liveGpsTracking
    ) {
      return;
    }

    const activeId = selectedIncident.id;
    const victimLoc = selectedIncident.location;
    const activeUnit =
      selectedIncident.assignedUnit !== 'Unassigned'
        ? selectedIncident.assignedUnit
        : selectedUnit;
    const activeOriginId = selectedIncident.dispatchOriginId ?? originBaseId;

    const timer = window.setTimeout(() => {
      const activePath =
        routeSummaryRef.current?.path && routeSummaryRef.current.path.length > 0
          ? routeSummaryRef.current.path
          : fallbackCampusRouteRef.current?.path &&
              fallbackCampusRouteRef.current.path.length > 0
            ? fallbackCampusRouteRef.current.path
            : dispatchOrigin
              ? [dispatchOrigin, victimLoc]
              : [];
      const startPos =
        (activePath.length > 0 && interpolatePathPoint(activePath, 0.14)) ||
        dispatchOrigin ||
        undefined;
      const remaining = startPos ? haversineMeters(startPos, victimLoc) : 95;
      void onUpdateIncidentRef
        .current(
          activeId,
          {
            status: 'en_route',
            assignedUnit: activeUnit,
            dispatchOriginId: activeOriginId,
            responderLocation: startPos,
            routeProgressPct: 14,
            distanceRemainingMeters: remaining,
            etaMinutes: Math.max(1, Math.ceil(remaining / 65)),
          },
          adminToken
        )
        .catch(() => {
          // Ignore transient error
        });
    }, 1400);

    return () => window.clearTimeout(timer);
  }, [
    adminUnlocked,
    adminToken,
    autoRouteEnabled,
    selectedIncident?.id,
    selectedIncident?.status,
    selectedIncident?.assignedUnit,
    selectedIncident?.dispatchOriginId,
    selectedUnit,
    originBaseId,
    dispatchOrigin,
    liveGpsTracking,
  ]);

  // Automatic Stage 2 -> 3: Move along map path and auto-mark On Scene upon arrival
  useEffect(() => {
    if (
      !adminUnlocked ||
      !adminToken ||
      !selectedIncident ||
      selectedIncident.status !== 'en_route' ||
      liveGpsTracking
    ) {
      return;
    }

    const activeId = selectedIncident.id;
    const victimLoc = selectedIncident.location;
    const activeUnit =
      selectedIncident.assignedUnit !== 'Unassigned'
        ? selectedIncident.assignedUnit
        : selectedUnit;
    const activeOriginId = selectedIncident.dispatchOriginId ?? originBaseId;
    let currentPct = selectedIncident.routeProgressPct ?? 14;
    if (currentPct >= 100) currentPct = 14;
    let completed = false;

    const timer = window.setInterval(() => {
      if (completed) return;
      const activePath =
        routeSummaryRef.current?.path && routeSummaryRef.current.path.length > 0
          ? routeSummaryRef.current.path
          : fallbackCampusRouteRef.current?.path &&
              fallbackCampusRouteRef.current.path.length > 0
            ? fallbackCampusRouteRef.current.path
            : dispatchOrigin
              ? [dispatchOrigin, victimLoc]
              : [];
      if (activePath.length === 0) return;

      const stepIncrement = autoRouteEnabled ? 18 : 12;
      const capPct = autoRouteEnabled ? 100 : 96;
      currentPct = Math.min(capPct, currentPct + stepIncrement);

      if (autoRouteEnabled && currentPct >= 100) {
        completed = true;
        window.clearInterval(timer);
        void onUpdateIncidentRef
          .current(
            activeId,
            {
              status: 'on_scene',
              assignedUnit: activeUnit,
              dispatchOriginId: activeOriginId,
              responderLocation: victimLoc,
              routeProgressPct: 100,
              distanceRemainingMeters: 0,
              etaMinutes: 0,
            },
            adminToken
          )
          .catch(() => {
            completed = false;
          });
        return;
      }

      const nextPos = interpolatePathPoint(activePath, currentPct / 100);
      if (!nextPos) return;

      const remainingMeters = haversineMeters(nextPos, victimLoc);
      const etaMins = Math.max(1, Math.ceil(remainingMeters / 65));

      void onUpdateIncidentRef
        .current(
          activeId,
          {
            responderLocation: nextPos,
            routeProgressPct: currentPct,
            distanceRemainingMeters: remainingMeters,
            etaMinutes: etaMins,
          },
          adminToken
        )
        .catch(() => {
          // Ignore transient network tick error
        });
    }, 1800);

    return () => window.clearInterval(timer);
  }, [
    adminUnlocked,
    adminToken,
    autoRouteEnabled,
    selectedIncident?.id,
    selectedIncident?.status,
    selectedIncident?.assignedUnit,
    selectedIncident?.dispatchOriginId,
    selectedUnit,
    originBaseId,
    dispatchOrigin,
    liveGpsTracking,
  ]);

  // Automatic Stage 3 -> 4: Brief On-Scene countdown then auto-mark Resolved
  useEffect(() => {
    if (
      !adminUnlocked ||
      !adminToken ||
      !autoRouteEnabled ||
      !selectedIncident ||
      selectedIncident.status !== 'on_scene' ||
      autoResolvePausedIds[selectedIncident.id]
    ) {
      setOnSceneSecondsLeft(null);
      return;
    }

    const activeId = selectedIncident.id;
    const activeUnit =
      selectedIncident.assignedUnit !== 'Unassigned'
        ? selectedIncident.assignedUnit
        : selectedUnit;
    const activeOriginId = selectedIncident.dispatchOriginId ?? originBaseId;
    const finalNote =
      selectedIncident.responderNote ||
      'Response team reached victim on campus map and resolved emergency.';

    let remainingSeconds = 8;
    setOnSceneSecondsLeft(remainingSeconds);
    let resolvedSent = false;

    const interval = window.setInterval(() => {
      remainingSeconds -= 1;
      setOnSceneSecondsLeft(Math.max(0, remainingSeconds));
      if (remainingSeconds <= 0 && !resolvedSent) {
        resolvedSent = true;
        window.clearInterval(interval);
        void onUpdateIncidentRef
          .current(
            activeId,
            {
              status: 'resolved',
              assignedUnit: activeUnit,
              dispatchOriginId: activeOriginId,
              responderNote: finalNote,
              routeProgressPct: 100,
              distanceRemainingMeters: 0,
              etaMinutes: 0,
            },
            adminToken
          )
          .catch(() => {
            resolvedSent = false;
          });
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [
    adminUnlocked,
    adminToken,
    autoRouteEnabled,
    autoResolvePausedIds,
    selectedIncident?.id,
    selectedIncident?.status,
    selectedIncident?.assignedUnit,
    selectedIncident?.dispatchOriginId,
    selectedIncident?.responderNote,
    selectedUnit,
    originBaseId,
  ]);

  // Optional hands-free mode: auto-dispatch incoming alerted SOS with recommended unit
  useEffect(() => {
    if (
      !adminUnlocked ||
      !adminToken ||
      !autoDispatchIncoming ||
      unacknowledgedAlerts.length === 0
    ) {
      return;
    }

    const nextAlert = unacknowledgedAlerts.find(
      (a) => !autoDispatchedIdsRef.current.has(a.id)
    );
    if (!nextAlert) return;

    autoDispatchedIdsRef.current.add(nextAlert.id);
    setSelectedId(nextAlert.id);

    const recUnit = getRecommendedUnit(nextAlert.category, nextAlert.premiseId);
    const originPrem =
      CAMPUS_PREMISES.find((p) => p.id === originBaseId) ?? CAMPUS_PREMISES[0];
    const originPt = campusPlace
      ? offsetLatLngByMeters(
          campusPlace.center,
          originPrem.northMeters,
          originPrem.eastMeters
        )
      : undefined;
    const totalDist = originPt
      ? haversineMeters(originPt, nextAlert.location)
      : 120;

    const timer = window.setTimeout(() => {
      setSirenSilencedLocally(true);
      stopEmergencySiren();
      void onUpdateIncidentRef
        .current(
          nextAlert.id,
          {
            status: 'dispatched',
            assignedUnit: recUnit,
            dispatchOriginId: originBaseId,
            responderLocation: originPt,
            routeProgressPct: 0,
            distanceRemainingMeters: totalDist,
            etaMinutes: Math.max(1, Math.ceil(totalDist / 65)),
          },
          adminToken
        )
        .catch(() => {
          autoDispatchedIdsRef.current.delete(nextAlert.id);
        });
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    adminUnlocked,
    adminToken,
    autoDispatchIncoming,
    unacknowledgedAlerts,
    originBaseId,
    campusPlace,
  ]);

  const handleToggleLiveResponderGps = () => {
    if (!selectedIncident || !adminUnlocked || !adminToken) return;
    if (liveGpsTracking) {
      if (gpsWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      setLiveGpsTracking(false);
      return;
    }
    if (!navigator.geolocation) {
      setActionError('Live device GPS unavailable — using campus path tracker.');
      return;
    }
    setActionError(null);
    setLiveGpsTracking(true);
    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const currentPos = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        const remaining = haversineMeters(currentPos, selectedIncident.location);
        const total = Math.max(
          remaining,
          routeSummaryRef.current?.distanceMeters ?? remaining
        );
        const pct =
          total > 0
            ? Math.max(
                0,
                Math.min(99, Math.round(((total - remaining) / total) * 100))
              )
            : 0;
        const arrivedOnScene = autoRouteEnabled && remaining <= 18;
        if (arrivedOnScene) {
          if (gpsWatchRef.current !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(gpsWatchRef.current);
            gpsWatchRef.current = null;
          }
          setLiveGpsTracking(false);
        }
        void onUpdateIncidentRef.current(
          selectedIncident.id,
          {
            status: arrivedOnScene
              ? 'on_scene'
              : selectedIncident.status === 'alerted' ||
                  selectedIncident.status === 'dispatched'
                ? 'en_route'
                : selectedIncident.status,
            responderLocation: arrivedOnScene
              ? selectedIncident.location
              : currentPos,
            distanceRemainingMeters: arrivedOnScene ? 0 : remaining,
            routeProgressPct: arrivedOnScene ? 100 : pct,
            etaMinutes: arrivedOnScene
              ? 0
              : Math.max(1, Math.ceil(remaining / 65)),
          },
          adminToken
        );
      },
      () => {
        setActionError('Device GPS unavailable indoors — using campus route tracker.');
        setLiveGpsTracking(false);
      },
      {enableHighAccuracy: true, maximumAge: 2000, timeout: 10000}
    );
  };

  const handleStatusChange = async (nextStatus: IncidentStatus) => {
    if (!selectedIncident || !adminUnlocked || !adminToken) return;
    setUpdating(true);
    setActionError(null);
    if (nextStatus === 'dispatched') {
      setSirenSilencedLocally(true);
      stopEmergencySiren();
      setAutoResolvePausedIds((prev) => {
        if (!prev[selectedIncident.id]) return prev;
        const next = {...prev};
        delete next[selectedIncident.id];
        return next;
      });
    }
    try {
      const totalDist =
        routeSummary?.distanceMeters ??
        (dispatchOrigin
          ? haversineMeters(dispatchOrigin, selectedIncident.location)
          : 120);

      let payload: UpdateIncidentPayload = {
        status: nextStatus,
        assignedUnit: selectedUnit,
        dispatchOriginId: originBaseId,
        responderNote,
      };

      if (nextStatus === 'dispatched' && dispatchOrigin) {
        payload = {
          ...payload,
          responderLocation: dispatchOrigin,
          routeProgressPct: 0,
          distanceRemainingMeters: totalDist,
          etaMinutes: Math.max(
            1,
            Math.ceil((routeSummary?.durationMillis ?? 60000) / 60000)
          ),
        };
      } else if (nextStatus === 'en_route') {
        const path =
          routeSummary?.path && routeSummary.path.length > 0
            ? routeSummary.path
            : fallbackCampusRoute?.path;
        const startPos =
          (path && interpolatePathPoint(path, 0.15)) ??
          dispatchOrigin ??
          undefined;
        const remaining = startPos
          ? haversineMeters(startPos, selectedIncident.location)
          : totalDist;
        payload = {
          ...payload,
          responderLocation: startPos,
          routeProgressPct: 15,
          distanceRemainingMeters: remaining,
          etaMinutes: Math.max(1, Math.ceil(remaining / 65)),
        };
      } else if (nextStatus === 'on_scene') {
        setLiveGpsTracking(false);
        payload = {
          ...payload,
          responderLocation: selectedIncident.location,
          routeProgressPct: 100,
          distanceRemainingMeters: 0,
          etaMinutes: 0,
        };
      }

      await onUpdateIncident(selectedIncident.id, payload, adminToken);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update incident.';
      setActionError(msg);
      if (msg.toLowerCase().includes('admin')) {
        onSetAdminToken(null);
      }
    } finally {
      setUpdating(false);
    }
  };

  const googleMapsNavUrl = useMemo(() => {
    if (!dispatchOrigin || !selectedIncident) return null;
    const modeParam = travelMode === 'WALKING' ? 'walking' : 'driving';
    const originPoint =
      selectedIncident.status === 'en_route' &&
      selectedIncident.responderLocation
        ? selectedIncident.responderLocation
        : dispatchOrigin;
    return `https://www.google.com/maps/dir/?api=1&origin=${originPoint.lat},${originPoint.lng}&destination=${selectedIncident.location.lat},${selectedIncident.location.lng}&travelmode=${modeParam}`;
  }, [dispatchOrigin, selectedIncident, travelMode]);

  const activeStepIndex = useMemo(() => {
    if (!selectedIncident) return 0;
    return LIFECYCLE_STEPS.findIndex((s) => s.key === selectedIncident.status);
  }, [selectedIncident?.status]);

  const currentDirectionStepIndex = useMemo(() => {
    if (!routeSummary || routeSummary.steps.length === 0 || !selectedIncident) {
      return 0;
    }
    if (
      selectedIncident.status === 'on_scene' ||
      selectedIncident.status === 'resolved'
    ) {
      return routeSummary.steps.length - 1;
    }
    const pct = selectedIncident.routeProgressPct ?? 0;
    const idx = Math.min(
      routeSummary.steps.length - 1,
      Math.floor((pct / 100) * routeSummary.steps.length)
    );
    return Math.max(0, idx);
  }, [
    routeSummary,
    selectedIncident?.status,
    selectedIncident?.routeProgressPct,
  ]);

  const activeDirectionStep =
    routeSummary?.steps[currentDirectionStepIndex] ?? null;

  const liveDistanceRemaining = useMemo(() => {
    if (!selectedIncident) return null;
    if (
      selectedIncident.status === 'on_scene' ||
      selectedIncident.status === 'resolved'
    ) {
      return 0;
    }
    if (typeof selectedIncident.distanceRemainingMeters === 'number') {
      return selectedIncident.distanceRemainingMeters;
    }
    if (routeSummary) return routeSummary.distanceMeters;
    if (dispatchOrigin) {
      return haversineMeters(dispatchOrigin, selectedIncident.location);
    }
    return null;
  }, [selectedIncident, routeSummary, dispatchOrigin]);

  const bearingToVictim = useMemo(() => {
    if (!selectedIncident) return null;
    const fromPt = selectedIncident.responderLocation ?? dispatchOrigin;
    if (!fromPt) return null;
    return getCompassBearing(fromPt, selectedIncident.location);
  }, [selectedIncident, dispatchOrigin]);

  if (!adminUnlocked) {
    return (
      <div className="max-w-xl mx-auto flex flex-col gap-5">
        {ringingSignals.length > 0 ? (
          <div className="bg-red-600 text-white rounded-2xl p-5 shadow-lg border-2 border-red-300 flex flex-col gap-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="relative w-11 h-11 rounded-xl bg-white/15 border border-white/30 flex items-center justify-center shrink-0">
                  {sirenRinging ? (
                    <span className="absolute -inset-1 rounded-xl bg-white/25 animate-ping" />
                  ) : null}
                  <Siren
                    className={`w-6 h-6 text-white relative z-10 ${
                      sirenRinging ? 'animate-pulse' : ''
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-red-100">
                      {sirenRinging ? (
                        <>
                          <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                          Siren Ringing Live
                        </>
                      ) : (
                        <>
                          <VolumeX className="w-3.5 h-3.5" />
                          Siren Silenced · Alert Active
                        </>
                      )}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold text-white mt-0.5">
                    {ringingSignals.length} Incoming Campus Emergency{' '}
                    {ringingSignals.length === 1 ? 'SOS' : 'SOS Alerts'}
                  </h3>
                  <p className="text-xs sm:text-sm text-red-50 mt-0.5">
                    {EMERGENCY_CATEGORY_META[ringingSignals[0].category].label}{' '}
                    at{' '}
                    <span className="font-bold">
                      {ringingSignals[0].premiseName}
                      {ringingSignals[0].floorRoom
                        ? ` (${ringingSignals[0].floorRoom})`
                        : ''}
                    </span>
                    . Sign in below with your Admin Dispatch passcode to respond.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {sirenRinging ? (
                <button
                  type="button"
                  onClick={() => {
                    setSirenSilencedLocally(true);
                    stopEmergencySiren();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-800/80 hover:bg-red-900 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  Silence Siren Sound
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSirenSilencedLocally(false);
                    if (soundMuted) onToggleSound();
                    playEmergencyAlertChime();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-red-700 hover:bg-red-50 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Ring Siren Audio
                </button>
              )}
              <span className="text-[11px] text-red-100">
                Received {formatDateTime(ringingSignals[0].createdAt)}
              </span>
            </div>
          </div>
        ) : null}

        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-red-700">
                Admin Control Room Only
              </p>
              <h2 className="text-xl font-extrabold text-slate-900 mt-0.5">
                {adminStatus.requiresSetup
                  ? 'Set Admin Control Room Passcode'
                  : 'Sign In to Admin Dispatch'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                Only authorized Geethanjali Institute Admin Dispatchers can
                manage emergency queues, assign teams, change Dispatch / En
                Route / On Scene / Resolved statuses, or unblock restricted
                devices.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
            <span className="flex items-center gap-1.5 font-medium">
              <Siren
                className={`w-4 h-4 ${
                  sirenRinging
                    ? 'text-red-600 animate-pulse'
                    : 'text-emerald-600'
                }`}
              />
              {ringingSignals.length > 0
                ? 'Active SOS detected — unlock to dispatch response unit'
                : 'Control room siren armed — alerts ring here automatically'}
            </span>
          </div>

          <form onSubmit={handleAdminAuthSubmit} className="space-y-3">
            <div>
              <label
                htmlFor="admin-dispatch-passcode"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                {adminStatus.requiresSetup
                  ? 'Create First-Run Admin Passcode (4–64 characters)'
                  : 'Admin Dispatch Passcode'}
              </label>
              <input
                id="admin-dispatch-passcode"
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={
                  adminStatus.requiresSetup
                    ? 'Choose a secure Admin Dispatch passcode'
                    : 'Enter your Admin Dispatch passcode'
                }
                autoComplete="current-password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {authError ? (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {authError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={authSubmitting || authChecking}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              {authSubmitting
                ? 'Verifying...'
                : adminStatus.requiresSetup
                  ? 'Save Passcode & Open Admin Dispatch'
                  : 'Unlock Admin Dispatch'}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>Need to report an emergency or check your SOS alert?</span>
            {onNavigateSos ? (
              <button
                type="button"
                onClick={onNavigateSos}
                className="font-bold text-red-700 hover:text-red-800 underline underline-offset-4 cursor-pointer"
              >
                Go to Emergency SOS Portal
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {unacknowledgedAlerts.length > 0 ? (
        <div className="bg-red-600 text-white rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative flex items-center justify-center shrink-0">
              {sirenRinging ? (
                <span className="absolute -inset-1.5 rounded-full bg-white/30 animate-ping" />
              ) : null}
              <Siren
                className={`w-5 h-5 relative z-10 ${
                  sirenRinging ? 'animate-pulse' : ''
                }`}
              />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold">
                {unacknowledgedAlerts.length} Incoming Campus Emergency{' '}
                {unacknowledgedAlerts.length === 1 ? 'Alert' : 'Alerts'} —
                Immediate Admin Response Needed
              </p>
              <p className="text-xs text-red-100 truncate">
                Latest:{' '}
                {EMERGENCY_CATEGORY_META[unacknowledgedAlerts[0].category].label}{' '}
                at {unacknowledgedAlerts[0].premiseName}
                {unacknowledgedAlerts[0].floorRoom
                  ? ` (${unacknowledgedAlerts[0].floorRoom})`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSirenSilencedLocally(true);
                stopEmergencySiren();
              }}
              className="px-3 py-1.5 rounded-lg bg-red-800/70 hover:bg-red-800 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              Silence Siren
            </button>
            <button
              type="button"
              onClick={() => setSelectedId(unacknowledgedAlerts[0].id)}
              className="px-3.5 py-1.5 rounded-lg bg-white text-red-700 text-xs font-bold hover:bg-red-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              Focus on Map
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-3">
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setAdminView('dispatch')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              adminView === 'dispatch'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Siren className="w-3.5 h-3.5 text-red-600" />
            Dispatch &amp; Live Map
          </button>
          <button
            type="button"
            onClick={() => setAdminView('roster')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              adminView === 'roster'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-indigo-600" />
            Enrolled Students &amp; Staff ({enrolledMembers.length})
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          {enrolledMembers.length === 0 ? (
            <button
              type="button"
              onClick={() => setAdminView('roster')}
              className="font-semibold text-red-700 hover:text-red-800 underline underline-offset-2 cursor-pointer"
            >
              Roster Empty — Enroll Students First
            </button>
          ) : (
            <span>
              <span className="font-bold text-slate-900">
                {rosterStats.students}
              </span>{' '}
              Students ·{' '}
              <span className="font-bold text-slate-900">
                {rosterStats.staff}
              </span>{' '}
              Staff Authorized
            </span>
          )}
        </div>
      </div>

      {adminView === 'roster' ? (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Total Enrolled GIST Members
              </p>
              <p className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
                {rosterStats.total}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Active Enrolled Students
              </p>
              <p className="text-2xl font-extrabold text-indigo-700 font-mono tabular-nums mt-1">
                {rosterStats.students}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
              <p className="text-xs font-medium text-slate-500">
                Active Faculty &amp; Staff
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums mt-1">
                {rosterStats.staff}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-indigo-600" />
                  Enroll GIST Student or Staff Member
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enrolled members can submit SOS alerts immediately without a
                  login password. Unenrolled outsiders are blocked.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen((prev) => !prev)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                {bulkOpen ? 'Hide Bulk Class Import' : 'Bulk Enroll Class / CSV'}
              </button>
            </div>

            <form
              onSubmit={handleSingleEnroll}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label
                  htmlFor="enroll-roll"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Roll No. / Employee ID *
                </label>
                <input
                  id="enroll-roll"
                  type="text"
                  value={enrollRoll}
                  onChange={(e) => setEnrollRoll(e.target.value)}
                  placeholder="e.g. 22491A0501"
                  maxLength={32}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 uppercase placeholder:normal-case placeholder:text-slate-400"
                />
              </div>
              <div>
                <label
                  htmlFor="enroll-name"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Full Name *
                </label>
                <input
                  id="enroll-name"
                  type="text"
                  value={enrollName}
                  onChange={(e) => setEnrollName(e.target.value)}
                  placeholder="Student or Staff Name"
                  maxLength={80}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label
                  htmlFor="enroll-phone"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  10-Digit Mobile *
                </label>
                <input
                  id="enroll-phone"
                  type="tel"
                  value={enrollPhone}
                  onChange={(e) => setEnrollPhone(e.target.value)}
                  placeholder="9876543210"
                  maxLength={20}
                  required
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div>
                <label
                  htmlFor="enroll-role"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Role
                </label>
                <select
                  id="enroll-role"
                  value={enrollRole}
                  onChange={(e) =>
                    setEnrollRole(e.target.value as EnrolledMemberRole)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="student">Student</option>
                  <option value="staff">Staff / Faculty</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="enroll-dept"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Dept &amp; Graduating Batch
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    id="enroll-dept"
                    type="text"
                    value={enrollDept}
                    onChange={(e) => setEnrollDept(e.target.value)}
                    placeholder="CSE"
                    maxLength={40}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                  <input
                    type="text"
                    value={enrollBatch}
                    onChange={(e) => setEnrollBatch(e.target.value)}
                    placeholder="2026"
                    maxLength={24}
                    aria-label="Graduating batch"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={enrollSubmitting}
                className="w-full py-2 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {enrollSubmitting ? 'Enrolling...' : 'Enroll Member'}
              </button>
            </form>

            {bulkOpen ? (
              <form
                onSubmit={handleBulkEnroll}
                className="border-t border-slate-200 pt-4 space-y-2.5"
              >
                <label
                  htmlFor="bulk-enroll-textarea"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Paste Class / Staff List (one person per line:{' '}
                  <span className="font-mono">
                    RollNo, Full Name, Mobile, student|staff, Dept, Batch
                  </span>
                  )
                </label>
                <textarea
                  id="bulk-enroll-textarea"
                  rows={4}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`22491A0501, Aarav Reddy, 9876543210, student, CSE, 2026\n22491A0502, Priya Sharma, 9123456789, student, ECE, 2026\nGIST-FAC-09, Dr. Ramesh Rao, 9988776655, staff, Administration, Staff`}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={bulkSubmitting}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {bulkSubmitting ? 'Importing...' : 'Import Enrolled List'}
                  </button>
                </div>
              </form>
            ) : null}

            {rosterError ? (
              <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {rosterError}
              </p>
            ) : null}
            {rosterFeedback ? (
              <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {rosterFeedback}
              </p>
            ) : null}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-950">
              <span className="font-bold">What is the 1-Tap Pass Link?</span>{' '}
              Click <span className="font-semibold">Copy 1-Tap Pass Link</span>{' '}
              for any enrolled student or staff member and share it via WhatsApp
              or SMS once. When they tap that link on their phone, the portal
              automatically binds and detects their phone so they can press SOS
              with zero login and without ever typing their Roll No. or mobile
              number.
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search by Roll No., Name, Mobile, Dept, or Batch..."
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
                  {(
                    [
                      {key: 'all', label: 'All'},
                      {key: 'student', label: 'Students'},
                      {key: 'staff', label: 'Staff'},
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setRosterRoleFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                        rosterRoleFilter === tab.key
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {graduationBatches.length > 0 ? (
                  <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg px-2.5 py-1 bg-slate-50 text-xs">
                    <GraduationCap className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <select
                      aria-label="Select graduated batch to remove"
                      value={selectedBatchToDelete}
                      onChange={(e) => {
                        setSelectedBatchToDelete(e.target.value);
                        setConfirmBatchDelete(false);
                      }}
                      className="bg-transparent text-slate-800 font-semibold focus:outline-none"
                    >
                      <option value="">Remove Graduated Batch...</option>
                      {graduationBatches.map(([batch, count]) => (
                        <option key={batch} value={batch}>
                          Batch {batch} ({count})
                        </option>
                      ))}
                    </select>
                    {selectedBatchToDelete ? (
                      confirmBatchDelete ? (
                        <button
                          type="button"
                          onClick={handleDeleteBatch}
                          className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                        >
                          Confirm Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmBatchDelete(true)}
                          className="px-2 py-0.5 rounded bg-red-100 hover:bg-red-200 text-red-800 font-bold cursor-pointer"
                        >
                          Remove Batch
                        </button>
                      )
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            {filteredRoster.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                {enrolledMembers.length === 0
                  ? 'No GIST students or staff enrolled yet. Add enrolled members above so their SOS alerts are accepted.'
                  : 'No enrolled members match your search filter.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                {filteredRoster.map((member) => {
                  const linkedCount = member.trustedDeviceIds?.length ?? 0;
                  const pairedToThisBrowser = Boolean(
                    member.trustedDeviceIds?.includes(currentBrowserDeviceId)
                  );

                  return (
                  <div
                    key={member.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-white hover:bg-slate-50/70 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 text-sm">
                          {member.rollNumber}
                        </span>
                        <span className="font-semibold text-slate-900 text-sm">
                          {member.fullName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                            member.role === 'staff'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          }`}
                        >
                          {member.role}
                        </span>
                        {pairedToThisBrowser ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold">
                            Active on This Device
                          </span>
                        ) : linkedCount > 0 ? (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-semibold">
                            {linkedCount} Device{linkedCount > 1 ? 's' : ''} Paired
                          </span>
                        ) : null}
                      </div>
                      <p className="text-slate-600">
                        Mobile:{' '}
                        <span className="font-mono font-semibold text-slate-800">
                          {member.phone}
                        </span>
                        {member.department ? ` · Dept: ${member.department}` : ''}
                        {member.batchOrDesignation
                          ? ` · Batch/Role: ${member.batchOrDesignation}`
                          : ''}
                        {' · '}Enrolled {formatDateTime(member.enrolledAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {member.memberPassToken ? (
                        <button
                          type="button"
                          onClick={() => handleCopyPassLink(member)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          title="Copy 1-Tap Campus Auto-Detect Pass Link for this member"
                        >
                          {copiedPassMemberId === member.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              Pass Copied
                            </>
                          ) : (
                            <>
                              <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                              Copy 1-Tap Pass Link
                            </>
                          )}
                        </button>
                      ) : null}
                      {onPairDevice && !pairedToThisBrowser ? (
                        <button
                          type="button"
                          disabled={pairingMemberId === member.id}
                          onClick={() => handlePairCurrentBrowser(member)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          {pairingMemberId === member.id
                            ? 'Pairing...'
                            : 'Pair This Device'}
                        </button>
                      ) : null}
                      {onUnlinkMemberDevices && linkedCount > 0 ? (
                        <button
                          type="button"
                          disabled={pairingMemberId === member.id}
                          onClick={() => handleUnlinkMemberDevices(member)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          Unlink Device
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={deletingMemberId === member.id}
                        onClick={() => handleDeleteMember(member)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {deletingMemberId === member.id
                          ? 'Removing...'
                          : 'Delete / Graduated'}
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {enrolledMembers.length === 0 ? (
            <div className="bg-amber-50 border border-amber-300 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-bold text-amber-950">
                  No Students or Staff Enrolled Yet
                </p>
                <p className="text-amber-900">
                  Enroll active GIST students and staff so their SOS alerts are
                  accepted without login while unknown outsiders are blocked.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdminView('roster')}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer whitespace-nowrap"
              >
                Enroll GIST Students &amp; Staff
              </button>
            </div>
          ) : null}

      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl px-5 py-3">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => setFilter('active')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                filter === 'active'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Active (
              {
                incidents.filter(
                  (i) =>
                    i.status !== 'resolved' &&
                    i.status !== 'false_alarm' &&
                    i.status !== 'cancelled'
                ).length
              }
              )
            </button>
            <button
              type="button"
              onClick={() => setFilter('resolved')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                filter === 'resolved'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Resolved ({incidents.filter((i) => i.status === 'resolved').length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('misuse')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                filter === 'misuse'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Misuse ({incidents.filter((i) => i.status === 'false_alarm').length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                filter === 'all'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({incidents.length})
            </button>
          </div>

          {onOpenHistory ? (
            <button
              type="button"
              onClick={onOpenHistory}
              className="text-xs font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-4 px-2 whitespace-nowrap cursor-pointer"
            >
              Full History Log
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="font-medium">
            {sseConnected
              ? 'Live Admin Stream Connected'
              : 'Reconnecting Stream...'}
          </span>
          <button
            type="button"
            onClick={() => setAutoRouteEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              autoRouteEnabled
                ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Navigation className="w-3.5 h-3.5" />
            {autoRouteEnabled ? 'Auto-Route: ON' : 'Auto-Route: OFF'}
          </button>
          <button
            type="button"
            onClick={() => setAutoDispatchIncoming((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              autoDispatchIncoming
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {autoDispatchIncoming
              ? 'Auto-Dispatch SOS: ON'
              : 'Auto-Dispatch SOS: OFF'}
          </button>
          <button
            type="button"
            onClick={onToggleSound}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            {soundMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                Siren Muted
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5 text-red-600" />
                Siren Active
              </>
            )}
          </button>
          <button
            type="button"
            disabled={sirenTestCooldown}
            onClick={() => {
              if (sirenTestCooldown) return;
              playEmergencyAlertChime();
              setSirenTestCooldown(true);
              window.setTimeout(() => setSirenTestCooldown(false), 3500);
            }}
            className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-semibold hover:bg-red-100 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {sirenTestCooldown ? 'Siren Playing...' : 'Test Siren'}
          </button>
          <button
            type="button"
            onClick={stopEmergencySiren}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Stop Audio
          </button>
          <button
            type="button"
            onClick={handleAdminLock}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 text-white font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Lock Admin
          </button>
        </div>
      </div>

      {activeRestrictions.length > 0 ? (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-amber-950 flex items-center gap-2">
              <Ban className="w-4 h-4 text-amber-700 shrink-0" />
              Blocked Persons / Misuse Restrictions ({activeRestrictions.length})
            </h2>
            <span className="text-xs text-amber-900">
              Admin can unblock any person below so they can send SOS again.
            </span>
          </div>
          <div className="divide-y divide-amber-200 bg-white rounded-lg border border-amber-200">
            {activeRestrictions.map((rst) => {
              const linkedIncident = incidents.find(
                (i) => i.id === rst.incidentId
              );
              return (
                <div
                  key={rst.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-slate-900">
                      {linkedIncident?.reporterName ?? 'Campus Reporter'} · Device{' '}
                      <span className="font-mono">
                        {rst.deviceId ?? 'Unknown'}
                      </span>
                      {rst.reporterPhone ? ` · Phone: ${rst.reporterPhone}` : ''}
                    </p>
                    <p className="text-slate-600">
                      Reason: {rst.reason} · Alert {rst.incidentId} · Blocked until{' '}
                      <span className="font-mono tabular-nums">
                        {formatDateTime(rst.restrictedUntil)}
                      </span>
                    </p>
                  </div>
                  {onLiftRestriction ? (
                    <button
                      type="button"
                      disabled={liftingId === rst.id}
                      onClick={() => handleUnblockUser(rst.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer shrink-0"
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
      ) : unblockFeedback ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{unblockFeedback}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Emergency Intimation Queue
              </h2>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {filteredIncidents.length} listed
              </span>
            </div>

            {loading ? (
              <div className="p-6 text-sm text-slate-500">
                Loading campus emergency alerts...
              </div>
            ) : filteredIncidents.length === 0 ? (
              <div className="p-6 text-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-900">
                  No {filter === 'active' ? 'active' : ''} emergencies right now
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Any emergency SOS triggered on campus appears here immediately
                  with exact routing.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[260px] overflow-y-auto">
                {filteredIncidents.map((item) => {
                  const isSelected = selectedIncident?.id === item.id;
                  const statusMeta = STATUS_META[item.status];
                  const catMeta = EMERGENCY_CATEGORY_META[item.category];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`w-full text-left px-5 py-3.5 transition-colors flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'bg-slate-100/90'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                          <span
                            className={`font-sans font-semibold ${
                              statusMeta.tone === 'red'
                                ? 'text-red-700'
                                : statusMeta.tone === 'amber'
                                  ? 'text-amber-700'
                                  : statusMeta.tone === 'blue'
                                    ? 'text-blue-700'
                                    : 'text-emerald-700'
                            }`}
                          >
                            {catMeta.shortLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDateTime(item.createdAt)}</span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                          {item.premiseName}
                          {item.floorRoom ? ` · ${item.floorRoom}` : ''}
                        </p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {statusMeta.label} · {item.assignedUnit}
                          {item.photoUrl ? ' · Photo Attached' : ''}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {selectedIncident ? (
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-slate-500 tabular-nums">
                    {selectedIncident.id} ·{' '}
                    {formatDateTime(selectedIncident.createdAt)}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 mt-0.5">
                    {EMERGENCY_CATEGORY_META[selectedIncident.category].label}
                  </h3>
                </div>
                <span
                  className={`text-xs font-bold ${
                    STATUS_META[selectedIncident.status].tone === 'red'
                      ? 'text-red-700'
                      : STATUS_META[selectedIncident.status].tone === 'amber'
                        ? 'text-amber-700'
                        : STATUS_META[selectedIncident.status].tone === 'blue'
                          ? 'text-blue-700'
                          : STATUS_META[selectedIncident.status].tone === 'slate'
                            ? 'text-slate-600'
                            : 'text-emerald-700'
                  }`}
                >
                  {STATUS_META[selectedIncident.status].label}
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1.5 pt-1">
                {LIFECYCLE_STEPS.map((step, idx) => {
                  const done = idx <= activeStepIndex;
                  const isCurrent = idx === activeStepIndex;
                  return (
                    <div key={step.key} className="flex flex-col gap-1">
                      <div
                        className={`h-1.5 rounded-full transition-colors ${
                          isCurrent
                            ? step.key === 'resolved'
                              ? 'bg-emerald-600'
                              : step.key === 'alerted'
                                ? 'bg-red-600'
                                : 'bg-blue-600'
                            : done
                              ? 'bg-slate-800'
                              : 'bg-slate-200'
                        }`}
                      />
                      <span
                        className={`text-[11px] font-medium truncate ${
                          isCurrent
                            ? 'text-slate-900 font-bold'
                            : done
                              ? 'text-slate-700'
                              : 'text-slate-400'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Exact Premise</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedIncident.premiseName}
                    {selectedIncident.floorRoom
                      ? ` · ${selectedIncident.floorRoom}`
                      : ''}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Victim Pin</span>
                  <span className="font-mono text-xs text-slate-800 tabular-nums">
                    {selectedIncident.location.lat.toFixed(5)},{' '}
                    {selectedIncident.location.lng.toFixed(5)} (
                    {selectedIncident.locationSource === 'gps'
                      ? `Live GPS${
                          selectedIncident.gpsAccuracyMeters
                            ? ` ±${selectedIncident.gpsAccuracyMeters}m`
                            : ''
                        }`
                      : selectedIncident.locationSource === 'map_pin'
                        ? 'Map Pin'
                        : 'Campus Block'}
                    )
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Enrolled Reporter</span>
                  <span className="text-slate-800 text-right">
                    <span className="font-semibold text-slate-900">
                      {selectedIncident.reporterName}
                    </span>
                    {selectedIncident.rollNumber ? (
                      <span className="ml-1.5 font-mono text-xs font-bold text-indigo-700">
                        ({selectedIncident.rollNumber}
                        {selectedIncident.department
                          ? ` · ${selectedIncident.department}`
                          : ''}
                        )
                      </span>
                    ) : null}
                    {selectedIncident.reporterPhone ? (
                      <>
                        {' · '}
                        <a
                          href={`tel:${selectedIncident.reporterPhone}`}
                          className="inline-flex items-center gap-1 font-semibold text-red-700 hover:underline"
                        >
                          <Phone className="w-3 h-3" />
                          {selectedIncident.reporterPhone}
                        </a>
                      </>
                    ) : null}
                  </span>
                </div>
                {selectedIncident.deviceId ? (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Reporter Device</span>
                    <span className="font-mono text-xs text-slate-700 tabular-nums text-right">
                      {selectedIncident.deviceId}
                      {deviceTriggerCount > 1
                        ? ` · ${deviceTriggerCount} triggers logged`
                        : ''}
                    </span>
                  </div>
                ) : null}
                {selectedIncident.notes ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">
                      Reporter Note:{' '}
                    </span>
                    {selectedIncident.notes}
                  </div>
                ) : null}
                {selectedIncident.status === 'cancelled' ? (
                  <div className="bg-slate-100 border border-slate-300 rounded-lg p-3 text-xs text-slate-800">
                    <p className="font-bold text-slate-900">
                      Cancelled by Victim Before Arrival
                    </p>
                    <p className="mt-0.5 text-slate-700">
                      Reason:{' '}
                      {selectedIncident.cancelReason ??
                        'Situation resolved safely before caretaker arrival.'}
                    </p>
                    {selectedIncident.cancelledAt ? (
                      <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        Cancelled at {formatDateTime(selectedIncident.cancelledAt)}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {selectedIncident.misuseFlag ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold">
                        Flagged False Alarm / Misuse ·{' '}
                        {selectedIncident.misuseFlag.reason}
                      </p>
                      <p className="mt-0.5 text-amber-800">
                        Action:{' '}
                        {MISUSE_ACTION_META[selectedIncident.misuseFlag.action].label}
                      </p>
                    </div>
                    {selectedIncidentActiveRestriction && onLiftRestriction ? (
                      <button
                        type="button"
                        disabled={liftingId === selectedIncidentActiveRestriction.id}
                        onClick={() =>
                          handleUnblockUser(selectedIncidentActiveRestriction.id)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer shrink-0"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        {liftingId === selectedIncidentActiveRestriction.id
                          ? 'Unblocking...'
                          : 'Unblock Person'}
                      </button>
                    ) : null}
                  </div>
                ) : selectedIncidentActiveRestriction && onLiftRestriction ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
                    <span>
                      This person&apos;s device is currently blocked from SOS triggers.
                    </span>
                    <button
                      type="button"
                      disabled={liftingId === selectedIncidentActiveRestriction.id}
                      onClick={() =>
                        handleUnblockUser(selectedIncidentActiveRestriction.id)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer shrink-0"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      {liftingId === selectedIncidentActiveRestriction.id
                        ? 'Unblocking...'
                        : 'Unblock Person'}
                    </button>
                  </div>
                ) : null}
              </div>

              {selectedIncident.photoUrl ? (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <div className="relative group">
                    <SecureIncidentImage
                      src={selectedIncident.photoUrl}
                      adminToken={adminToken}
                      alt={`Scene photo captured for ${selectedIncident.id}`}
                      className="w-full h-44 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxPhoto({
                          url: selectedIncident.photoUrl!,
                          caption: `${selectedIncident.id} · ${selectedIncident.premiseName}${selectedIncident.floorRoom ? ` (${selectedIncident.floorRoom})` : ''}`,
                        })
                      }
                      className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900/85 hover:bg-slate-900 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      Enlarge Photo
                    </button>
                  </div>
                  <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      Victim Scene Capture
                    </span>
                    {selectedIncident.photoCapturedAt ? (
                      <span className="font-mono text-[11px] tabular-nums">
                        {formatDateTime(selectedIncident.photoCapturedAt)}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {targetPremise?.landmarkImage ? (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <img
                    src={targetPremise.landmarkImage}
                    alt={targetPremise.landmarkCaption ?? targetPremise.name}
                    className="w-full h-28 object-cover"
                  />
                  <p className="px-3 py-1.5 text-xs text-slate-600 font-medium">
                    Visual Landmark: {targetPremise.landmarkCaption}
                  </p>
                </div>
              ) : null}

              {selectedIncident.status === 'cancelled' ? (
                <div className="border-t border-slate-200 pt-3">
                  <p className="text-xs text-slate-600">
                    Dispatch controls are closed because the victim cancelled this request before caretaker arrival. This record is archived in History.
                  </p>
                </div>
              ) : (
              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="assigned-unit"
                      className="text-xs font-medium text-slate-600"
                    >
                      Assign Response Unit
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedUnit(
                          getRecommendedUnit(
                            selectedIncident.category,
                            selectedIncident.premiseId
                          )
                        )
                      }
                      className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                    >
                      Auto-Match Unit
                    </button>
                  </div>
                  <select
                    id="assigned-unit"
                    value={selectedUnit}
                    onChange={(e) => setSelectedUnit(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {isLegacyCustomUnit ? (
                      <option value={selectedUnit}>{selectedUnit}</option>
                    ) : null}
                    {DEPARTMENT_GROUPS.map((groupName) => (
                      <optgroup key={groupName} label={groupName}>
                        {RESPONSE_DEPARTMENTS.filter(
                          (d) => d.group === groupName
                        ).map((dept) => (
                          <option key={dept.id} value={dept.name}>
                            {dept.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {selectedUnitMeta ? (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Scope: {selectedUnitMeta.focus}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="responder-note"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    Message to Victim / Dispatch Log
                  </label>
                  <input
                    id="responder-note"
                    type="text"
                    value={responderNote}
                    onChange={(e) => setResponderNote(e.target.value)}
                    placeholder="e.g. Security & Proctor team heading to Boys Hostel 1st Floor"
                    maxLength={400}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                {actionError ? (
                  <p className="text-xs text-red-700">{actionError}</p>
                ) : null}

                {selectedIncident.status === 'alerted' ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleStatusChange('dispatched')}
                      className="w-full py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Ambulance className="w-4 h-4" />
                      {updating
                        ? 'Dispatching Team...'
                        : autoRouteEnabled
                          ? 'Send Response Team (Auto-Route & Resolve)'
                          : 'Send Response Team (Dispatch Now)'}
                    </button>
                    {autoRouteEnabled ? (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Once sent, the system automatically switches to{' '}
                        <span className="font-semibold text-slate-800">
                          En Route
                        </span>
                        , moves the responder along the campus map, marks{' '}
                        <span className="font-semibold text-slate-800">
                          On Scene
                        </span>{' '}
                        upon arrival, and completes{' '}
                        <span className="font-semibold text-slate-800">
                          Resolved
                        </span>
                        .
                      </p>
                    ) : null}
                  </div>
                ) : selectedIncident.status === 'dispatched' ||
                  selectedIncident.status === 'en_route' ||
                  selectedIncident.status === 'on_scene' ? (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/75 p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                          {autoRouteEnabled
                            ? 'Automatic Map Dispatch Active'
                            : 'Auto-Route Paused (Manual Mode)'}
                        </p>
                        <p className="text-xs text-blue-900 mt-0.5">
                          {selectedIncident.status === 'dispatched'
                            ? autoRouteEnabled
                              ? 'Team dispatched — starting live campus map route to En Route automatically...'
                              : 'Team dispatched — click Mark En Route below or turn Auto-Route ON.'
                            : selectedIncident.status === 'en_route'
                              ? `Responder En Route on map (${selectedIncident.routeProgressPct ?? 0}%${
                                  typeof liveDistanceRemaining === 'number'
                                    ? ` · ${liveDistanceRemaining}m remaining`
                                    : ''
                                })${autoRouteEnabled ? ' — auto-marking On Scene at arrival.' : '.'}`
                              : autoResolvePausedIds[selectedIncident.id]
                                ? 'Responder is On Scene — auto-resolve is held.'
                                : autoRouteEnabled
                                  ? `Responder arrived On Scene — auto-resolving in ${onSceneSecondsLeft ?? 8}s...`
                                  : 'Responder is On Scene — mark Resolved when complete.'}
                        </p>
                      </div>
                    </div>

                    {selectedIncident.status === 'on_scene' ? (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {autoRouteEnabled ? (
                          <button
                            type="button"
                            onClick={() =>
                              setAutoResolvePausedIds((prev) => ({
                                ...prev,
                                [selectedIncident.id]:
                                  !prev[selectedIncident.id],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 bg-white hover:bg-blue-50 text-blue-900 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            {autoResolvePausedIds[selectedIncident.id] ? (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                Resume Auto-Resolve
                              </>
                            ) : (
                              <>
                                <Pause className="w-3.5 h-3.5" />
                                Hold On Scene
                              </>
                            )}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={updating}
                          onClick={() => handleStatusChange('resolved')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Resolved Now
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : selectedIncident.status === 'resolved' ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Emergency Resolved &amp; Archived in History.</span>
                  </div>
                ) : null}

                <details className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <summary className="text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
                    Manual Step Overrides (Dispatch / En Route / On Scene / Resolved)
                  </summary>
                  <div className="grid grid-cols-2 gap-2 mt-2.5">
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleStatusChange('dispatched')}
                      className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 whitespace-nowrap ${
                        selectedIncident.status === 'dispatched'
                          ? 'bg-red-700 text-white ring-2 ring-red-300'
                          : 'bg-red-600 hover:bg-red-700 text-white'
                      }`}
                    >
                      1. Dispatch Now
                    </button>
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleStatusChange('en_route')}
                      className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 whitespace-nowrap ${
                        selectedIncident.status === 'en_route'
                          ? 'bg-blue-600 text-white ring-2 ring-blue-300'
                          : 'border border-blue-600 bg-blue-50 hover:bg-blue-100 text-blue-800'
                      }`}
                    >
                      2. Mark En Route
                    </button>
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleStatusChange('on_scene')}
                      className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 whitespace-nowrap ${
                        selectedIncident.status === 'on_scene'
                          ? 'bg-slate-900 text-white ring-2 ring-slate-300'
                          : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-900'
                      }`}
                    >
                      3. Mark On Scene
                    </button>
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleStatusChange('resolved')}
                      className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 whitespace-nowrap ${
                        selectedIncident.status === 'resolved'
                          ? 'bg-emerald-700 text-white ring-2 ring-emerald-300'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      4. Mark Resolved
                    </button>
                  </div>
                </details>

                {selectedIncident.status === 'en_route' ||
                selectedIncident.status === 'dispatched' ? (
                  <button
                    type="button"
                    onClick={handleToggleLiveResponderGps}
                    className={`w-full py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
                      liveGpsTracking
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {liveGpsTracking
                      ? 'Streaming Live Responder Device GPS (Click to Stop)'
                      : 'Stream My Live Device GPS as Responder'}
                  </button>
                ) : null}

                {selectedIncident.status !== 'resolved' &&
                selectedIncident.status !== 'false_alarm' ? (
                  <div className="pt-2 border-t border-slate-100">
                    {!showMisusePanel ? (
                      <button
                        type="button"
                        onClick={() => setShowMisusePanel(true)}
                        className="w-full py-2 px-3 rounded-lg border border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-amber-950 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                        Flag Prank / False Alarm Misuse
                      </button>
                    ) : (
                      <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                            <Ban className="w-3.5 h-3.5 text-amber-700" />
                            Flag Misuse / Prank Siren
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowMisusePanel(false)}
                            className="text-[11px] font-semibold text-amber-900 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>

                        <div>
                          <label
                            htmlFor="misuse-reason"
                            className="block text-[11px] font-medium text-amber-900 mb-1"
                          >
                            Misuse Reason
                          </label>
                          <select
                            id="misuse-reason"
                            value={misuseReason}
                            onChange={(e) =>
                              setMisuseReason(e.target.value as MisuseReason)
                            }
                            className="w-full rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            {MISUSE_REASONS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="misuse-action"
                            className="block text-[11px] font-medium text-amber-900 mb-1"
                          >
                            Disciplinary Action
                          </label>
                          <select
                            id="misuse-action"
                            value={misuseAction}
                            onChange={(e) =>
                              setMisuseAction(e.target.value as MisuseAction)
                            }
                            className="w-full rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            {(Object.keys(MISUSE_ACTION_META) as MisuseAction[]).map(
                              (actKey) => (
                                <option key={actKey} value={actKey}>
                                  {MISUSE_ACTION_META[actKey].label}
                                </option>
                              )
                            )}
                          </select>
                          <p className="text-[11px] text-amber-800 mt-1">
                            {MISUSE_ACTION_META[misuseAction].description}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={updating}
                          onClick={async () => {
                            if (!selectedIncident || !adminToken) return;
                            setUpdating(true);
                            setActionError(null);
                            stopEmergencySiren();
                            setLiveGpsTracking(false);
                            try {
                              await onUpdateIncident(
                                selectedIncident.id,
                                {
                                  status: 'false_alarm',
                                  assignedUnit: 'Security & Chief Proctor Team',
                                  responderNote:
                                    responderNote ||
                                    `Flagged as ${misuseReason}`,
                                  misuseReason,
                                  misuseAction,
                                },
                                adminToken
                              );
                              setShowMisusePanel(false);
                            } catch (err: unknown) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to flag misuse.';
                              setActionError(msg);
                              if (msg.toLowerCase().includes('admin')) {
                                onSetAdminToken(null);
                              }
                            } finally {
                              setUpdating(false);
                            }
                          }}
                          className="w-full py-2 px-3 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          Confirm False Alarm &amp; Silence Siren
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="lg:col-span-7 flex flex-col gap-5">
          {selectedIncident && activeDirectionStep ? (
            <div className="bg-slate-900 text-white rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <Navigation className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-mono text-slate-300 tabular-nums">
                    Step {currentDirectionStepIndex + 1} of{' '}
                    {routeSummary?.steps.length ?? 1}
                    {selectedIncident.floorRoom
                      ? ` · Target: ${selectedIncident.premiseName} (${selectedIncident.floorRoom})`
                      : ` · Target: ${selectedIncident.premiseName}`}
                  </div>
                  <p className="text-sm font-bold text-white mt-0.5">
                    {activeDirectionStep.instruction}
                  </p>
                </div>
              </div>
              <div className="font-mono text-xs font-bold text-emerald-300 tabular-nums shrink-0">
                {activeDirectionStep.distanceText}
              </div>
            </div>
          ) : null}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Dispatch Origin:
                </span>
                <select
                  aria-label="Dispatch Origin"
                  value={originBaseId}
                  onChange={(e) =>
                    setOriginBaseId(e.target.value as DispatchOriginId)
                  }
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                >
                  <option value="medical-bay">
                    Admin &amp; Medical Dispensary
                  </option>
                  <option value="main-gate">
                    Main Gate &amp; Ambulance Bay
                  </option>
                </select>

                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => setTravelMode('WALKING')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                      travelMode === 'WALKING'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Campus Walk Path
                  </button>
                  <button
                    type="button"
                    onClick={() => setTravelMode('DRIVING')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                      travelMode === 'DRIVING'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Ambulance Road
                  </button>
                </div>

                {mapsApiAvailable ? (
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => setMapMode('satellite')}
                      className={`px-2 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        mapMode === 'satellite'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Satellite
                    </button>
                    <button
                      type="button"
                      onClick={() => setMapMode('campus_plan')}
                      className={`px-2 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        mapMode === 'campus_plan'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Campus Map
                    </button>
                  </div>
                ) : null}
              </div>

              {googleMapsNavUrl ? (
                <a
                  href={googleMapsNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Open Google Maps
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : null}
            </div>

            <div className="relative w-full h-[380px] sm:h-[440px] bg-slate-100">
              {campusLoading ? (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-600">
                  Loading Geethanjali Institute campus map...
                </div>
              ) : campusError || !campusPlace ? (
                <div className="absolute inset-0 flex items-center justify-center p-6 text-sm text-slate-700 text-center">
                  {campusError ?? 'Unable to resolve campus coordinates.'}
                </div>
              ) : showGoogleSatellite ? (
                <GoogleMap
                  defaultCenter={campusPlace.center}
                  defaultZoom={18}
                  mapId="DEMO_MAP_ID"
                  gestureHandling="greedy"
                  streetViewControl={false}
                  mapTypeControl={true}
                  fullscreenControl={true}
                  internalUsageAttributionIds={[
                    'gmp_mcp_codeassist_v1_aistudio',
                  ]}
                  style={{width: '100%', height: '100%'}}
                >
                  <FocusMapPoint
                    point={
                      focusedWaypoint ??
                      (selectedIncident ? null : campusPlace.center)
                    }
                  />

                  {dispatchOrigin ? (
                    <AdvancedMarker
                      position={dispatchOrigin}
                      title={originPremise.name}
                    >
                      <Pin
                        background="#0f766e"
                        borderColor="#ffffff"
                        glyphColor="#ffffff"
                        scale={1.05}
                      />
                    </AdvancedMarker>
                  ) : null}

                  {selectedIncident ? (
                    <AdvancedMarker
                      position={selectedIncident.location}
                      title={`Sufferer: ${selectedIncident.premiseName}${
                        selectedIncident.floorRoom
                          ? ` (${selectedIncident.floorRoom})`
                          : ''
                      }`}
                    >
                      <Pin
                        background="#dc2626"
                        borderColor="#ffffff"
                        glyphColor="#ffffff"
                        scale={1.35}
                      />
                    </AdvancedMarker>
                  ) : null}

                  {selectedIncident?.responderLocation &&
                  selectedIncident.status !== 'resolved' &&
                  selectedIncident.status !== 'cancelled' &&
                  selectedIncident.status !== 'false_alarm' ? (
                    <AdvancedMarker
                      position={selectedIncident.responderLocation}
                      title={`Live Responder (${selectedIncident.assignedUnit})`}
                    >
                      <Pin
                        background="#0284c7"
                        borderColor="#ffffff"
                        glyphColor="#ffffff"
                        scale={1.25}
                      />
                    </AdvancedMarker>
                  ) : null}

                  {dispatchOrigin && selectedIncident ? (
                    <CampusRouteDisplay
                      campusCenter={campusPlace.center}
                      originBaseId={originBaseId}
                      origin={dispatchOrigin}
                      destination={selectedIncident.location}
                      premiseId={selectedIncident.premiseId}
                      originName={originPremise.name}
                      destinationName={selectedIncident.premiseName}
                      floorRoom={selectedIncident.floorRoom}
                      travelMode={travelMode}
                      responderLocation={
                        selectedIncident.status !== 'resolved' &&
                        selectedIncident.status !== 'cancelled' &&
                        selectedIncident.status !== 'false_alarm'
                          ? selectedIncident.responderLocation
                          : undefined
                      }
                      routeProgressPct={selectedIncident.routeProgressPct ?? 0}
                      showWaypoints={true}
                      onRouteSummary={handleRouteSummary}
                    />
                  ) : null}
                </GoogleMap>
              ) : (
                <CampusFallbackMap
                  campusCenter={campusPlace.center}
                  selectedPremiseId={selectedIncident?.premiseId}
                  targetLocation={selectedIncident?.location ?? null}
                  dispatchOrigin={dispatchOrigin}
                  dispatchOriginLabel={originPremise.name}
                  responderLocation={
                    selectedIncident?.status !== 'resolved' &&
                    selectedIncident?.status !== 'cancelled' &&
                    selectedIncident?.status !== 'false_alarm'
                      ? selectedIncident?.responderLocation
                      : null
                  }
                  responderLabel={selectedIncident?.assignedUnit}
                  routePath={fallbackCampusRoute?.path}
                  routeProgressPct={selectedIncident?.routeProgressPct ?? 0}
                  waypoints={fallbackCampusRoute?.waypoints ?? []}
                />
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-700">
                <Ambulance className="w-4 h-4 text-red-600 shrink-0" />
                {selectedIncident ? (
                  <span>
                    Red Pin: Sufferer · Numbered Pins: Campus Turns · Blue Pin:
                    Responder · Teal Pin: Origin
                  </span>
                ) : (
                  <span>
                    Select an alert from the queue to track exact campus route.
                  </span>
                )}
              </div>
              {selectedIncident && liveDistanceRemaining !== null ? (
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {liveDistanceRemaining} m remaining ·{' '}
                  {selectedIncident.status === 'on_scene'
                    ? 'On Scene'
                    : `${
                        selectedIncident.etaMinutes ??
                        Math.max(
                          1,
                          Math.round(
                            (routeSummary?.durationMillis ?? 60000) / 60000
                          )
                        )
                      } min ETA`}
                </div>
              ) : routeError ? (
                <div className="text-amber-700">{routeError}</div>
              ) : null}
            </div>
          </div>

          {selectedIncident ? (
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-red-600 shrink-0" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Exact Campus Directions to {selectedIncident.premiseName}
                    {selectedIncident.floorRoom
                      ? ` (${selectedIncident.floorRoom})`
                      : ''}
                  </h3>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono text-slate-600 tabular-nums">
                  {bearingToVictim ? (
                    <span>Heading {bearingToVictim}</span>
                  ) : null}
                  {typeof selectedIncident.routeProgressPct === 'number' ? (
                    <span>
                      · {selectedIncident.routeProgressPct}% Route Covered
                    </span>
                  ) : null}
                </div>
              </div>

              {selectedIncident.status === 'en_route' ||
              selectedIncident.status === 'on_scene' ? (
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      selectedIncident.status === 'on_scene'
                        ? 'bg-emerald-600'
                        : 'bg-blue-600'
                    }`}
                    style={{
                      width: `${selectedIncident.routeProgressPct ?? 15}%`,
                    }}
                  />
                </div>
              ) : null}

              {routeSummary && routeSummary.steps.length > 0 ? (
                <ol className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {routeSummary.steps.map((step, idx) => {
                    const isActiveStep = idx === currentDirectionStepIndex;
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          onClick={() => {
                            if (step.waypoint) {
                              setFocusedWaypoint({...step.waypoint});
                            }
                          }}
                          className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs transition-colors ${
                            isActiveStep
                              ? 'bg-blue-50/90 text-slate-900 font-semibold'
                              : 'bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <span
                              className={`font-mono font-bold tabular-nums mt-0.5 ${
                                isActiveStep
                                  ? 'text-blue-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {step.isIndoorStep
                                ? 'INDOOR'
                                : `${String(idx + 1).padStart(2, '0')}.`}
                            </span>
                            <span className="leading-relaxed">
                              {step.instruction}
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                            {step.distanceText}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-xs text-slate-500">
                  Calculating exact campus directions to{' '}
                  {selectedIncident.premiseName}...
                </p>
              )}
            </div>
          ) : null}
        </div>
      </div>
        </>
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
                Victim Scene Photo · {lightboxPhoto.caption}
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
