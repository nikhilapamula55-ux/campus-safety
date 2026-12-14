import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  AlertSignalSummary,
  AssignedUnit,
  DetectedEnrolledMember,
  DispatchOriginId,
  EmergencyCategory,
  EmergencyIncident,
  EnrolledMember,
  EnrolledMemberRole,
  IncidentStatus,
  LatLngPoint,
  MisuseAction,
  MisuseRestrictionRecord,
} from '../types/emergency';

export interface CreateIncidentPayload {
  category: EmergencyCategory;
  premiseId: string;
  premiseName: string;
  floorRoom: string;
  location: LatLngPoint;
  locationSource: 'gps' | 'map_pin' | 'campus_block';
  gpsAccuracyMeters?: number;
  rollNumber?: string;
  reporterName?: string;
  reporterPhone?: string;
  deviceId?: string;
  notes: string;
  capturedPhotoDataUrl?: string;
}

export interface NewEnrolledMemberInput {
  rollNumber: string;
  fullName: string;
  phone: string;
  role: EnrolledMemberRole;
  department: string;
  batchOrDesignation?: string;
}

export interface AdminAuthStatus {
  configured: boolean;
  requiresSetup: boolean;
  authenticated: boolean;
}

export type HistoryDeleteScope =
  | 'resolved'
  | 'false_alarm'
  | 'cancelled'
  | 'archived'
  | 'all';

export async function fetchAdminStatus(
  token: string | null
): Promise<AdminAuthStatus> {
  const res = await fetch('/api/admin/status', {
    headers: token ? {Authorization: `Bearer ${token}`} : {},
  });
  if (!res.ok) {
    throw new Error('Unable to verify Admin session status.');
  }
  return (await res.json()) as AdminAuthStatus;
}

export async function claimAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/claim', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({passcode}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Unable to set Admin passcode.');
  }
  return data.token;
}

export async function loginAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({passcode}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Invalid Admin passcode.');
  }
  return data.token;
}

export async function logoutAdminSession(token: string | null): Promise<void> {
  await fetch('/api/admin/logout', {
    method: 'POST',
    headers: token ? {Authorization: `Bearer ${token}`} : {},
  }).catch(() => {
    // Ignore network error during logout
  });
}

export interface UpdateIncidentPayload {
  status?: IncidentStatus;
  assignedUnit?: AssignedUnit;
  dispatchOriginId?: DispatchOriginId;
  responderLocation?: LatLngPoint;
  routeProgressPct?: number;
  distanceRemainingMeters?: number;
  etaMinutes?: number;
  responderNote?: string;
  misuseReason?: string;
  misuseAction?: MisuseAction;
}

const DEVICE_STORAGE_KEY = 'gist_campus_device_id';

export function getOrCreateCampusDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (existing) return existing;
    const generated = `GIST-DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem(DEVICE_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'GIST-DEV-SESSION';
  }
}

let activeAudioCtx: AudioContext | null = null;
let activeStopTimer: number | null = null;

export function stopEmergencySiren(): void {
  if (activeStopTimer !== null) {
    window.clearTimeout(activeStopTimer);
    activeStopTimer = null;
  }
  if (activeAudioCtx) {
    try {
      void activeAudioCtx.close();
    } catch {
      // Ignore close error
    }
    activeAudioCtx = null;
  }
}

/**
 * Plays a vibrant, urgent emergency ambulance-style siren using Web Audio API:
 * dual-oscillator frequency sweep + hi-lo harmonic cadence over ~2.6 seconds.
 */
export function playEmergencyAlertChime(): void {
  try {
    stopEmergencySiren();

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    activeAudioCtx = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    const duration = 2.6;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.26, now + 0.06);
    masterGain.gain.setValueAtTime(0.26, now + duration - 0.18);
    masterGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Primary wail oscillator (sweeping 640Hz -> 1220Hz -> 640Hz twice)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(640, now);
    osc1.frequency.exponentialRampToValueAtTime(1220, now + 0.62);
    osc1.frequency.exponentialRampToValueAtTime(660, now + 1.25);
    osc1.frequency.exponentialRampToValueAtTime(1260, now + 1.9);
    osc1.frequency.exponentialRampToValueAtTime(640, now + duration);

    // Sub-harmonic layer for vibrant siren richness
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(480, now);
    osc2.frequency.exponentialRampToValueAtTime(915, now + 0.62);
    osc2.frequency.exponentialRampToValueAtTime(495, now + 1.25);
    osc2.frequency.exponentialRampToValueAtTime(945, now + 1.9);
    osc2.frequency.exponentialRampToValueAtTime(480, now + duration);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.55, now);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration + 0.02);
    osc2.stop(now + duration + 0.02);

    activeStopTimer = window.setTimeout(() => {
      stopEmergencySiren();
    }, (duration + 0.15) * 1000);
  } catch {
    // Ignore autoplay restriction if user hasn't interacted yet
  }
}

export function useIncidentsStream(
  adminToken: string | null,
  onNewAlert?: (signal: AlertSignalSummary) => void
) {
  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [alertSignals, setAlertSignals] = useState<AlertSignalSummary[]>([]);
  const [restrictions, setRestrictions] = useState<MisuseRestrictionRecord[]>(
    []
  );
  const [enrolledMembers, setEnrolledMembers] = useState<EnrolledMember[]>([]);
  const [enrolledCount, setEnrolledCount] = useState<number>(0);
  const [detectedMember, setDetectedMember] =
    useState<DetectedEnrolledMember | null>(null);
  const [detectLoading, setDetectLoading] = useState<boolean>(true);
  const [passRedeemError, setPassRedeemError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const onNewAlertRef = useRef(onNewAlert);
  const adminTokenRef = useRef(adminToken);

  useEffect(() => {
    onNewAlertRef.current = onNewAlert;
    adminTokenRef.current = adminToken;
  });

  const refreshDeviceDetection = useCallback(async () => {
    try {
      const myDeviceId = getOrCreateCampusDeviceId();
      const res = await fetch(
        `/api/enrollment/detect?deviceId=${encodeURIComponent(myDeviceId)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        detected?: boolean;
        enrolledCount?: number;
        member?: DetectedEnrolledMember | null;
      };
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
      setDetectedMember(data.detected && data.member ? data.member : null);
    } catch {
      // Ignore transient network errors
    } finally {
      setDetectLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const passToken = params.get('gistPass')?.trim();
    if (!passToken) return;
    const myDeviceId = getOrCreateCampusDeviceId();

    params.delete('gistPass');
    const cleanSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);

    fetch('/api/enrollment/redeem-pass', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({passToken, deviceId: myDeviceId}),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          detected?: boolean;
          enrolledCount?: number;
          member?: DetectedEnrolledMember | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(
            data.error || 'Unable to activate campus enrollment pass.'
          );
        }
        if (typeof data.enrolledCount === 'number') {
          setEnrolledCount(data.enrolledCount);
        }
        setDetectedMember(data.detected && data.member ? data.member : null);
        setPassRedeemError(null);
      })
      .catch((err: unknown) => {
        setPassRedeemError(
          err instanceof Error
            ? err.message
            : 'Unable to activate campus enrollment pass.'
        );
      });
  }, []);

  const fetchInitial = useCallback(async () => {
    try {
      setLoading(true);
      const token = adminTokenRef.current;
      const myDeviceId = getOrCreateCampusDeviceId();
      const headers: Record<string, string> = token
        ? {Authorization: `Bearer ${token}`}
        : {};
      const querySuffix = token
        ? ''
        : `?deviceId=${encodeURIComponent(myDeviceId)}`;

      const [incRes, restRes, enrRes, detectRes] = await Promise.all([
        fetch(`/api/incidents${querySuffix}`, {headers}),
        fetch(`/api/misuse-restrictions${querySuffix}`, {headers}),
        fetch(token ? '/api/enrollment' : '/api/enrollment/summary', {
          headers,
        }),
        fetch(
          `/api/enrollment/detect?deviceId=${encodeURIComponent(myDeviceId)}`
        ),
      ]);
      if (!incRes.ok) {
        throw new Error(`HTTP ${incRes.status}`);
      }
      const incData = (await incRes.json()) as {
        incidents?: EmergencyIncident[];
        alertSignals?: AlertSignalSummary[];
      };
      setIncidents(Array.isArray(incData.incidents) ? incData.incidents : []);
      setAlertSignals(
        Array.isArray(incData.alertSignals) ? incData.alertSignals : []
      );

      if (restRes.ok) {
        const restData = (await restRes.json()) as {
          restrictions?: MisuseRestrictionRecord[];
        };
        setRestrictions(
          Array.isArray(restData.restrictions) ? restData.restrictions : []
        );
      }

      if (enrRes.ok) {
        const enrData = (await enrRes.json()) as {
          members?: EnrolledMember[];
          enrolledCount?: number;
        };
        if (token && Array.isArray(enrData.members)) {
          setEnrolledMembers(enrData.members);
          setEnrolledCount(enrData.enrolledCount ?? enrData.members.length);
        } else {
          setEnrolledMembers([]);
          if (typeof enrData.enrolledCount === 'number') {
            setEnrolledCount(enrData.enrolledCount);
          }
        }
      } else if (!token) {
        setEnrolledMembers([]);
      }

      if (detectRes.ok) {
        const detectData = (await detectRes.json()) as {
          detected?: boolean;
          enrolledCount?: number;
          member?: DetectedEnrolledMember | null;
        };
        setDetectedMember(
          detectData.detected && detectData.member ? detectData.member : null
        );
        if (typeof detectData.enrolledCount === 'number') {
          setEnrolledCount(detectData.enrolledCount);
        }
      }
      setError(null);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to fetch emergency queue.'
      );
    } finally {
      setLoading(false);
      setDetectLoading(false);
    }
  }, []);

  const fetchInitialRef = useRef(fetchInitial);
  const refreshDetectRef = useRef(refreshDeviceDetection);
  useEffect(() => {
    fetchInitialRef.current = fetchInitial;
    refreshDetectRef.current = refreshDeviceDetection;
  }, [fetchInitial, refreshDeviceDetection]);

  useEffect(() => {
    void fetchInitial();
  }, [adminToken, fetchInitial]);

  useEffect(() => {
    const source = new EventSource('/api/incidents/stream');

    source.addEventListener('connected', () => {
      setSseConnected(true);
    });

    source.addEventListener('incident_created', (event: MessageEvent) => {
      try {
        const signal = JSON.parse(event.data) as AlertSignalSummary;
        if (signal.status === 'alerted') {
          setAlertSignals((prev) => {
            if (prev.some((s) => s.id === signal.id)) return prev;
            return [signal, ...prev];
          });
        }
        onNewAlertRef.current?.(signal);
        if (adminTokenRef.current) {
          void fetchInitialRef.current();
        }
      } catch {
        // Ignore malformed frame
      }
    });

    source.addEventListener('incident_updated', (event: MessageEvent) => {
      try {
        const updated = JSON.parse(event.data) as Partial<EmergencyIncident> & {
          id: string;
          status: IncidentStatus;
        };
        if (updated.status !== 'alerted') {
          setAlertSignals((prev) => prev.filter((s) => s.id !== updated.id));
        }
        setIncidents((prev) =>
          prev.map((item) =>
            item.id === updated.id ? {...item, ...updated} : item
          )
        );
        if (
          updated.status === 'false_alarm' ||
          updated.status === 'cancelled' ||
          updated.status === 'resolved'
        ) {
          stopEmergencySiren();
        }
        if (adminTokenRef.current && updated.status === 'false_alarm') {
          void fetchInitialRef.current();
        }
      } catch {
        // Ignore malformed frame
      }
    });

    source.addEventListener('restriction_updated', (event: MessageEvent) => {
      try {
        const updated = JSON.parse(event.data) as MisuseRestrictionRecord;
        const myDeviceId = getOrCreateCampusDeviceId();
        if (!adminTokenRef.current && updated.deviceId !== myDeviceId) {
          return;
        }
        setRestrictions((prev) => {
          const exists = prev.some((r) => r.id === updated.id);
          if (exists) {
            return prev.map((r) =>
              r.id === updated.id ? {...r, ...updated} : r
            );
          }
          return [updated, ...prev];
        });
      } catch {
        // Ignore malformed frame
      }
    });

    source.addEventListener('incident_deleted', (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as {id?: string};
        if (!payload.id) return;
        setAlertSignals((prev) => prev.filter((s) => s.id !== payload.id));
        setIncidents((prev) => prev.filter((item) => item.id !== payload.id));
      } catch {
        // Ignore malformed frame
      }
    });

    source.addEventListener('history_cleared', (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as {deletedIds?: string[]};
        if (!Array.isArray(payload.deletedIds)) return;
        const deletedSet = new Set(payload.deletedIds);
        setAlertSignals((prev) => prev.filter((s) => !deletedSet.has(s.id)));
        setIncidents((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      } catch {
        // Ignore malformed frame
      }
    });

    source.addEventListener('enrollment_updated', (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as {enrolledCount?: number};
        if (typeof payload.enrolledCount === 'number') {
          setEnrolledCount(payload.enrolledCount);
        }
        void refreshDetectRef.current();
        if (adminTokenRef.current) {
          void fetchInitialRef.current();
        }
      } catch {
        // Ignore malformed frame
      }
    });

    source.onerror = () => {
      setSseConnected(false);
    };

    return () => {
      source.close();
      setSseConnected(false);
    };
  }, []);

  const createIncident = useCallback(
    async (payload: CreateIncidentPayload): Promise<EmergencyIncident> => {
      const res = await fetch('/api/incidents', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Failed to send emergency alert.');
      }
      const data = (await res.json()) as {incident: EmergencyIncident};
      setIncidents((prev) => {
        if (prev.some((i) => i.id === data.incident.id)) return prev;
        return [data.incident, ...prev];
      });
      if (data.incident.status === 'alerted') {
        setAlertSignals((prev) => {
          if (prev.some((s) => s.id === data.incident.id)) return prev;
          return [
            {
              id: data.incident.id,
              category: data.incident.category,
              status: data.incident.status,
              premiseName: data.incident.premiseName,
              floorRoom: data.incident.floorRoom,
              createdAt: data.incident.createdAt,
            },
            ...prev,
          ];
        });
      }
      return data.incident;
    },
    []
  );

  const updateIncident = useCallback(
    async (
      id: string,
      payload: UpdateIncidentPayload,
      adminToken: string
    ): Promise<EmergencyIncident> => {
      const res = await fetch(`/api/incidents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Failed to update dispatch status.');
      }
      const data = (await res.json()) as {incident: EmergencyIncident};
      setIncidents((prev) =>
        prev.map((item) => (item.id === data.incident.id ? data.incident : item))
      );
      return data.incident;
    },
    []
  );

  const liftRestriction = useCallback(
    async (
      restrictionId: string,
      adminToken: string
    ): Promise<MisuseRestrictionRecord> => {
      const res = await fetch(
        `/api/misuse-restrictions/${encodeURIComponent(restrictionId)}/lift`,
        {
          method: 'POST',
          headers: {Authorization: `Bearer ${adminToken}`},
        }
      );
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Failed to unblock user.');
      }
      const data = (await res.json()) as {
        restriction: MisuseRestrictionRecord;
        liftedIds?: string[];
      };
      const liftedSet = new Set(data.liftedIds ?? [data.restriction.id]);
      setRestrictions((prev) =>
        prev.map((r) =>
          liftedSet.has(r.id) ? {...r, active: false} : r
        )
      );
      return data.restriction;
    },
    []
  );

  const deleteIncidentByAdmin = useCallback(
    async (id: string, adminToken: string): Promise<void> => {
      const res = await fetch(`/api/incidents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${adminToken}`},
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Failed to delete history record.');
      }
      setIncidents((prev) => prev.filter((item) => item.id !== id));
    },
    []
  );

  const clearHistoryByAdmin = useCallback(
    async (scope: HistoryDeleteScope, adminToken: string): Promise<number> => {
      const res = await fetch(
        `/api/incidents?scope=${encodeURIComponent(scope)}`,
        {
          method: 'DELETE',
          headers: {Authorization: `Bearer ${adminToken}`},
        }
      );
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Failed to clear history records.');
      }
      const data = (await res.json()) as {deletedIds?: string[]};
      const deletedSet = new Set(data.deletedIds ?? []);
      if (deletedSet.size > 0) {
        setIncidents((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      }
      return deletedSet.size;
    },
    []
  );

  const cancelIncidentByVictim = useCallback(
    async (
      id: string,
      payload: {deviceId?: string; reason: string}
    ): Promise<EmergencyIncident> => {
      const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(errBody.error || 'Unable to cancel emergency request.');
      }
      const data = (await res.json()) as {incident: EmergencyIncident};
      setIncidents((prev) =>
        prev.map((item) => (item.id === data.incident.id ? data.incident : item))
      );
      stopEmergencySiren();
      return data.incident;
    },
    []
  );

  const enrollMemberByAdmin = useCallback(
    async (
      member: NewEnrolledMemberInput,
      adminToken: string
    ): Promise<EnrolledMember> => {
      const res = await fetch('/api/enrollment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(member),
      });
      const data = (await res.json().catch(() => ({}))) as {
        added?: EnrolledMember[];
        enrolledCount?: number;
        error?: string;
      };
      if (!res.ok || !data.added?.[0]) {
        throw new Error(data.error || 'Failed to enroll student or staff.');
      }
      const created = data.added[0];
      setEnrolledMembers((prev) => [created, ...prev]);
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
      return created;
    },
    []
  );

  const bulkEnrollMembersByAdmin = useCallback(
    async (
      members: NewEnrolledMemberInput[],
      adminToken: string
    ): Promise<{
      added: EnrolledMember[];
      skipped: Array<{rollNumber: string; reason: string}>;
    }> => {
      const res = await fetch('/api/enrollment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({members}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        added?: EnrolledMember[];
        skipped?: Array<{rollNumber: string; reason: string}>;
        enrolledCount?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Bulk enrollment failed.');
      }
      const addedList = Array.isArray(data.added) ? data.added : [];
      if (addedList.length > 0) {
        setEnrolledMembers((prev) => [...addedList, ...prev]);
      }
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
      return {
        added: addedList,
        skipped: Array.isArray(data.skipped) ? data.skipped : [],
      };
    },
    []
  );

  const deleteEnrolledMemberByAdmin = useCallback(
    async (id: string, adminToken: string): Promise<void> => {
      const res = await fetch(`/api/enrollment/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${adminToken}`},
      });
      const data = (await res.json().catch(() => ({}))) as {
        enrolledCount?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to remove enrolled member.');
      }
      setEnrolledMembers((prev) => prev.filter((m) => m.id !== id));
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
    },
    []
  );

  const deleteGraduatedBatchByAdmin = useCallback(
    async (batch: string, adminToken: string): Promise<number> => {
      const res = await fetch(
        `/api/enrollment?batch=${encodeURIComponent(batch)}`,
        {
          method: 'DELETE',
          headers: {Authorization: `Bearer ${adminToken}`},
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        deletedIds?: string[];
        enrolledCount?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to remove graduated batch.');
      }
      const deletedSet = new Set(data.deletedIds ?? []);
      if (deletedSet.size > 0) {
        setEnrolledMembers((prev) => prev.filter((m) => !deletedSet.has(m.id)));
      }
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
      return deletedSet.size;
    },
    []
  );

  const verifyDeviceOnce = useCallback(
    async (
      rollNumber: string,
      phone: string
    ): Promise<DetectedEnrolledMember> => {
      const myDeviceId = getOrCreateCampusDeviceId();
      const res = await fetch('/api/enrollment/verify-device', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({rollNumber, phone, deviceId: myDeviceId}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        detected?: boolean;
        enrolledCount?: number;
        member?: DetectedEnrolledMember | null;
        error?: string;
      };
      if (!res.ok || !data.member) {
        throw new Error(
          data.error ||
            'Could not verify enrolled GIST membership for this device.'
        );
      }
      setDetectedMember(data.member);
      if (typeof data.enrolledCount === 'number') {
        setEnrolledCount(data.enrolledCount);
      }
      setPassRedeemError(null);
      return data.member;
    },
    []
  );

  const unlinkCurrentDevice = useCallback(async (): Promise<void> => {
    const myDeviceId = getOrCreateCampusDeviceId();
    await fetch('/api/enrollment/unlink-device', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({deviceId: myDeviceId}),
    }).catch(() => {
      // Ignore network error
    });
    setDetectedMember(null);
    setPassRedeemError(null);
  }, []);

  const pairDeviceByAdmin = useCallback(
    async (
      memberId: string,
      deviceId: string,
      token: string
    ): Promise<EnrolledMember> => {
      const res = await fetch(
        `/api/enrollment/${encodeURIComponent(memberId)}/pair-device`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({action: 'pair', deviceId}),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        member?: EnrolledMember;
        error?: string;
      };
      if (!res.ok || !data.member) {
        throw new Error(data.error || 'Failed to pair campus device.');
      }
      setEnrolledMembers((prev) =>
        prev.map((m) =>
          m.id === data.member!.id
            ? data.member!
            : {
                ...m,
                trustedDeviceIds: (m.trustedDeviceIds ?? []).filter(
                  (d) => d !== deviceId
                ),
              }
        )
      );
      void refreshDeviceDetection();
      return data.member;
    },
    [refreshDeviceDetection]
  );

  const unlinkMemberDevicesByAdmin = useCallback(
    async (memberId: string, token: string): Promise<EnrolledMember> => {
      const res = await fetch(
        `/api/enrollment/${encodeURIComponent(memberId)}/pair-device`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({action: 'unlink_all'}),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        member?: EnrolledMember;
        error?: string;
      };
      if (!res.ok || !data.member) {
        throw new Error(data.error || 'Failed to unlink member devices.');
      }
      setEnrolledMembers((prev) =>
        prev.map((m) => (m.id === data.member!.id ? data.member! : m))
      );
      void refreshDeviceDetection();
      return data.member;
    },
    [refreshDeviceDetection]
  );

  return {
    incidents,
    alertSignals,
    restrictions,
    enrolledMembers,
    enrolledCount,
    detectedMember,
    detectLoading,
    passRedeemError,
    loading,
    error,
    sseConnected,
    createIncident,
    updateIncident,
    cancelIncidentByVictim,
    liftRestriction,
    deleteIncidentByAdmin,
    clearHistoryByAdmin,
    enrollMemberByAdmin,
    bulkEnrollMembersByAdmin,
    deleteEnrolledMemberByAdmin,
    deleteGraduatedBatchByAdmin,
    verifyDeviceOnce,
    unlinkCurrentDevice,
    pairDeviceByAdmin,
    unlinkMemberDevicesByAdmin,
    reload: fetchInitial,
  };
}
