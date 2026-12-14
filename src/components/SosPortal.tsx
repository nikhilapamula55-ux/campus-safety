import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import type {MapMouseEvent} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Ambulance,
  Camera,
  CheckCircle2,
  Crosshair,
  Eye,
  HeartPulse,
  Mail,
  MapPin,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CAMPUS_PREMISES,
  CANCEL_REASONS,
  EMERGENCY_CATEGORY_META,
  STATUS_META,
  offsetLatLngByMeters,
} from '../types/emergency';
import type {
  CampusPlaceInfo,
  DetectedEnrolledMember,
  EmergencyCategory,
  EmergencyIncident,
  IncidentStatus,
  LatLngPoint,
  MisuseRestrictionRecord,
} from '../types/emergency';
import {getOrCreateCampusDeviceId} from '../hooks/useIncidentsStream';
import type {CreateIncidentPayload} from '../hooks/useIncidentsStream';
import {CampusRouteDisplay} from './CampusRouteDisplay';
import {CampusFallbackMap} from './CampusFallbackMap';
import {SecureIncidentImage} from './SecureIncidentImage';
import {computeInternalCampusRoute} from '../utils/campusRouting';

interface SosPortalProps {
  campusPlace: CampusPlaceInfo | null;
  campusLoading: boolean;
  campusError: string | null;
  mapsApiAvailable: boolean;
  enrolledCount?: number;
  detectedMember?: DetectedEnrolledMember | null;
  detectLoading?: boolean;
  passRedeemError?: string | null;
  restrictions?: MisuseRestrictionRecord[];
  activeUserIncident: EmergencyIncident | null;
  openDeviceIncident?: EmergencyIncident | null;
  onCreateIncident: (
    payload: CreateIncidentPayload
  ) => Promise<EmergencyIncident>;
  onVerifyDeviceOnce?: (
    rollNumber: string,
    phone: string
  ) => Promise<DetectedEnrolledMember>;
  onUnlinkCurrentDevice?: () => Promise<void>;
  onCancelIncident?: (
    id: string,
    payload: {deviceId?: string; reason: string}
  ) => Promise<EmergencyIncident>;
  onClearActiveIncident: () => void;
  onResumeActiveIncident?: (incidentId: string) => void;
}

function MapCameraSync({center}: {center: LatLngPoint | null}) {
  const map = useMap();
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!map || initializedRef.current) return;
    initializedRef.current = true;
    map.setMapTypeId('hybrid');
  }, [map]);

  useEffect(() => {
    if (!map || !center) return;
    map.panTo(center);
  }, [map, center?.lat, center?.lng]);

  return null;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

const CATEGORY_ORDER: EmergencyCategory[] = [
  'medical',
  'ambulance',
  'accident',
  'safety',
];

const TRACKER_STEPS: Array<{key: IncidentStatus; label: string}> = [
  {key: 'alerted', label: 'Alert Sent'},
  {key: 'dispatched', label: 'Dispatched'},
  {key: 'en_route', label: 'En Route'},
  {key: 'on_scene', label: 'On Scene'},
];

const QUICK_FLOOR_OPTIONS = [
  'Ground Floor',
  '1st Floor',
  '2nd Floor',
  '3rd Floor',
];

export function SosPortal({
  campusPlace,
  campusLoading,
  campusError,
  mapsApiAvailable,
  enrolledCount,
  detectedMember = null,
  detectLoading = false,
  passRedeemError = null,
  restrictions = [],
  activeUserIncident,
  openDeviceIncident,
  onCreateIncident,
  onVerifyDeviceOnce,
  onUnlinkCurrentDevice,
  onCancelIncident,
  onClearActiveIncident,
  onResumeActiveIncident,
}: SosPortalProps) {
  const campusDeviceId = useMemo(() => getOrCreateCampusDeviceId(), []);
  const [showCancelPanel, setShowCancelPanel] = useState(false);
  const [cancelReason, setCancelReason] = useState<string>(CANCEL_REASONS[0]);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [category, setCategory] = useState<EmergencyCategory>('medical');
  const [selectedPremiseId, setSelectedPremiseId] =
    useState<string>('academic-block');
  const [floorRoom, setFloorRoom] = useState<string>('');
  const [customPin, setCustomPin] = useState<LatLngPoint | null>(null);
  const [locationSource, setLocationSource] = useState<
    'gps' | 'map_pin' | 'campus_block'
  >('campus_block');
  const [gpsAccuracy, setGpsAccuracy] = useState<number | undefined>(undefined);
  const [gpsLoading, setGpsLoading] = useState<boolean>(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<'satellite' | 'campus_plan'>(
    mapsApiAvailable ? 'satellite' : 'campus_plan'
  );

  const [rollNumber, setRollNumber] = useState<string>('');
  const [reporterPhone, setReporterPhone] = useState<string>('');
  const [verifyingDevice, setVerifyingDevice] = useState<boolean>(false);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [notes, setNotes] = useState<string>('');

  const normalizedPhoneDigits = reporterPhone.replace(/\D/g, '').slice(-10);
  const activeRestriction = useMemo(() => {
    const now = Date.now();
    return (
      restrictions.find((r) => {
        if (!r.active) return false;
        if (new Date(r.restrictedUntil).getTime() <= now) return false;
        if (r.deviceId === campusDeviceId) return true;
        if (normalizedPhoneDigits.length >= 10 && r.reporterPhone) {
          const rDigits = r.reporterPhone.replace(/\D/g, '').slice(-10);
          if (rDigits === normalizedPhoneDigits) return true;
        }
        return false;
      }) ?? null
    );
  }, [restrictions, campusDeviceId, normalizedPhoneDigits]);

  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    caption: string;
    isDraft?: boolean;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!previewPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewPhoto(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewPhoto]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {
        // Ignore autoplay interruption
      });
    }
  }, [cameraOpen]);

  useEffect(() => {
    if (!mapsApiAvailable) {
      setMapMode('campus_plan');
    }
  }, [mapsApiAvailable]);

  // Quietly read device GPS only if permission is already granted
  useEffect(() => {
    if (
      activeUserIncident ||
      !navigator.geolocation ||
      !navigator.permissions?.query
    ) {
      return;
    }
    let cancelled = false;
    navigator.permissions
      .query({name: 'geolocation'})
      .then((perm) => {
        if (cancelled || perm.state !== 'granted') return;
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            setCustomPin({
              lat: Number(pos.coords.latitude.toFixed(6)),
              lng: Number(pos.coords.longitude.toFixed(6)),
            });
            setLocationSource('gps');
            setGpsAccuracy(Math.round(pos.coords.accuracy));
          },
          () => {
            // Keep campus premise coordinate lock cleanly
          },
          {enableHighAccuracy: true, timeout: 6000, maximumAge: 15000}
        );
      })
      .catch(() => {
        // Ignore Permissions API errors in restricted browsers
      });
    return () => {
      cancelled = true;
    };
  }, [activeUserIncident?.id]);

  const selectedPremise =
    CAMPUS_PREMISES.find((p) => p.id === selectedPremiseId) ??
    CAMPUS_PREMISES[2];

  const resolvedPremisePoint: LatLngPoint | null = campusPlace
    ? offsetLatLngByMeters(
        campusPlace.center,
        selectedPremise.northMeters,
        selectedPremise.eastMeters
      )
    : null;

  const targetLocation: LatLngPoint | null = customPin ?? resolvedPremisePoint;

  const dispatchOriginForActive: LatLngPoint | null = useMemo(() => {
    if (!campusPlace || !activeUserIncident) return null;
    const base =
      CAMPUS_PREMISES.find(
        (p) => p.id === (activeUserIncident.dispatchOriginId ?? 'medical-bay')
      ) ?? CAMPUS_PREMISES[0];
    return offsetLatLngByMeters(
      campusPlace.center,
      base.northMeters,
      base.eastMeters
    );
  }, [campusPlace, activeUserIncident?.dispatchOriginId]);

  const activeFallbackRoute = useMemo(() => {
    if (!campusPlace || !activeUserIncident) return null;
    return computeInternalCampusRoute({
      campusCenter: campusPlace.center,
      originBaseId: activeUserIncident.dispatchOriginId ?? 'medical-bay',
      destination: activeUserIncident.location,
      premiseId: activeUserIncident.premiseId,
      premiseName: activeUserIncident.premiseName,
      floorRoom: activeUserIncident.floorRoom,
      travelMode: 'WALKING',
    });
  }, [campusPlace, activeUserIncident]);

  const handleSelectPremise = useCallback((premiseId: string) => {
    setSelectedPremiseId(premiseId);
    setCustomPin(null);
    setLocationSource('campus_block');
    setGpsAccuracy(undefined);
    setGpsNotice(null);
  }, []);

  const handleDetectGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsNotice(
        'Hardware GPS unavailable in this browser — campus block pin coordinates remain locked and ready.'
      );
      return;
    }
    setGpsLoading(true);
    setGpsNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomPin({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocationSource('gps');
        setGpsAccuracy(Math.round(pos.coords.accuracy));
        setGpsLoading(false);
      },
      (err) => {
        setGpsLoading(false);
        setGpsNotice(
          err.code === err.PERMISSION_DENIED
            ? 'Device GPS permission declined. Campus block coordinates & map tap-to-pin are active.'
            : 'Device GPS signal unavailable indoors. Using verified campus block GPS coordinates.'
        );
      },
      {enableHighAccuracy: true, timeout: 10000, maximumAge: 0}
    );
  }, []);

  const handleMapClick = useCallback((event: MapMouseEvent) => {
    const latLng = event.detail.latLng;
    if (!latLng) return;
    setCustomPin({
      lat: Number(latLng.lat.toFixed(6)),
      lng: Number(latLng.lng.toFixed(6)),
    });
    setLocationSource('map_pin');
    setGpsAccuracy(undefined);
    setGpsNotice(null);
  }, []);

  const handleFallbackMapPin = useCallback((pt: LatLngPoint) => {
    setCustomPin(pt);
    setLocationSource('map_pin');
    setGpsAccuracy(undefined);
    setGpsNotice(null);
  }, []);

  const handleOpenCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Live camera preview unavailable here — use Take / Choose Photo instead.'
      );
      return;
    }
    try {
      stopCameraStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: {ideal: 'environment'},
          width: {ideal: 1280},
          height: {ideal: 720},
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch {
      setCameraError(
        'Camera permission denied or unavailable. Use Take / Choose Photo to attach an image.'
      );
    }
  }, [stopCameraStream]);

  const handleCaptureMoment = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera is warming up — wait one moment and tap Capture.');
      return;
    }
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    setCapturedPhoto(dataUrl);
    setCameraError(null);
    stopCameraStream();
  }, [stopCameraStream]);

  const handlePhotoFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setCameraError('Please select a valid photo file.');
        return;
      }
      setCameraError(null);
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, width, height);
          setCapturedPhoto(canvas.toDataURL('image/jpeg', 0.72));
          stopCameraStream();
        };
        img.onerror = () => {
          setCameraError('Could not process selected photo.');
        };
        if (typeof reader.result === 'string') {
          img.src = reader.result;
        }
      };
      reader.readAsDataURL(file);
    },
    [stopCameraStream]
  );

  const handleVerifyDeviceOnce = async () => {
    if (!onVerifyDeviceOnce) return;
    const cleanRoll = rollNumber.trim().replace(/\s+/g, '').toUpperCase();
    const cleanPhoneDigits = reporterPhone.replace(/\D/g, '').slice(-10);
    if (cleanRoll.length < 2) {
      setSubmitError('Enter your enrolled GIST Roll No. or Employee ID.');
      return;
    }
    if (cleanPhoneDigits.length < 10) {
      setSubmitError('Enter your registered 10-digit mobile number.');
      return;
    }
    setVerifyingDevice(true);
    setSubmitError(null);
    setVerifyMessage(null);
    try {
      const matched = await onVerifyDeviceOnce(cleanRoll, reporterPhone.trim());
      setRollNumber('');
      setReporterPhone('');
      setVerifyMessage(
        `Verified ${matched.fullName} (${matched.rollNumber}). Future emergencies on this device will auto-detect you without re-entering details.`
      );
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to verify GIST membership.'
      );
    } finally {
      setVerifyingDevice(false);
    }
  };

  const handleUnlinkDevice = async () => {
    if (!onUnlinkCurrentDevice) return;
    await onUnlinkCurrentDevice();
    setVerifyMessage(null);
    setSubmitError(null);
  };

  const handleTriggerSos = async () => {
    if (!targetLocation) {
      setSubmitError(
        'Waiting for Geethanjali Institute campus coordinates to load.'
      );
      return;
    }
    if (enrolledCount === 0) {
      setSubmitError(
        'No students or staff have been enrolled yet. GIST Admin must enroll authorized members before SOS alerts can be submitted.'
      );
      return;
    }

    let cleanRoll: string | undefined;
    let cleanPhone: string | undefined;
    if (!detectedMember) {
      const candidateRoll = rollNumber.trim().replace(/\s+/g, '').toUpperCase();
      const candidatePhoneDigits = reporterPhone.replace(/\D/g, '').slice(-10);
      if (candidateRoll.length < 2 || candidatePhoneDigits.length < 10) {
        setSubmitError(
          'Unrecognized device: verify once with your enrolled GIST Roll No. and registered 10-digit mobile number (unknown outsiders are blocked).'
        );
        return;
      }
      cleanRoll = candidateRoll;
      cleanPhone = reporterPhone.trim();
    }

    setSubmitting(true);
    setSubmitError(null);
    setVerifyMessage(null);
    try {
      await onCreateIncident({
        category,
        premiseId: selectedPremise.id,
        premiseName: selectedPremise.name,
        floorRoom,
        location: targetLocation,
        locationSource,
        gpsAccuracyMeters: gpsAccuracy,
        ...(cleanRoll ? {rollNumber: cleanRoll} : {}),
        ...(cleanPhone ? {reporterPhone: cleanPhone} : {}),
        deviceId: campusDeviceId,
        notes,
        capturedPhotoDataUrl: capturedPhoto ?? undefined,
      });
      setRollNumber('');
      setReporterPhone('');
      stopCameraStream();
      setCapturedPhoto(null);
      setNotes('');
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to send emergency alert.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const categoryMeta = EMERGENCY_CATEGORY_META[category];

  const activeTrackerIndex = activeUserIncident
    ? activeUserIncident.status === 'resolved' ||
      activeUserIncident.status === 'false_alarm' ||
      activeUserIncident.status === 'cancelled'
      ? 3
      : TRACKER_STEPS.findIndex((s) => s.key === activeUserIncident.status)
    : 0;

  const canCancelActiveIncident = Boolean(
    activeUserIncident &&
      onCancelIncident &&
      (activeUserIncident.status === 'alerted' ||
        activeUserIncident.status === 'dispatched' ||
        activeUserIncident.status === 'en_route')
  );

  const handleConfirmCancel = async () => {
    if (!activeUserIncident || !onCancelIncident) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await onCancelIncident(activeUserIncident.id, {
        deviceId: campusDeviceId,
        reason: cancelReason,
      });
      setShowCancelPanel(false);
    } catch (err: unknown) {
      setCancelError(
        err instanceof Error ? err.message : 'Unable to cancel request.'
      );
    } finally {
      setCancelling(false);
    }
  };

  const showGoogleSatellite =
    mapsApiAvailable && mapMode === 'satellite' && Boolean(campusPlace);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      <div className="lg:col-span-5 flex flex-col gap-5">
        {activeUserIncident ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col gap-5 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-red-700 font-mono tabular-nums">
                  Alert {activeUserIncident.id} · Sent{' '}
                  {formatTime(activeUserIncident.createdAt)}
                </p>
                <h2 className="text-xl font-bold text-slate-900 mt-1">
                  {activeUserIncident.status === 'cancelled'
                    ? 'Emergency Request Cancelled'
                    : activeUserIncident.status === 'false_alarm'
                      ? 'Flagged as False Alarm / Misuse'
                      : activeUserIncident.status === 'on_scene'
                        ? 'Help Has Arrived On Scene'
                        : activeUserIncident.status === 'en_route'
                          ? 'Responder En Route to You'
                          : 'Admin Department Notified'}
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  {activeUserIncident.status === 'cancelled'
                    ? `You cancelled this SOS request before caretakers arrived (${activeUserIncident.cancelReason ?? 'Issue resolved'}). Admin Dispatch has been notified and the alert siren is stopped.`
                    : activeUserIncident.status === 'false_alarm'
                      ? `Admin Control Room closed this alert (${activeUserIncident.misuseFlag?.reason ?? 'False Alarm'}). Misuse of campus SOS is logged for Chief Proctor review.`
                      : activeUserIncident.status === 'on_scene'
                        ? 'The campus response team has reached your exact campus location.'
                        : activeUserIncident.status === 'en_route'
                          ? 'Watch the blue responder pin on the map moving along the campus path to you.'
                          : 'Your exact campus location has been routed to the GIST Medical & Admin Control Room.'}
                </p>
              </div>
              {activeUserIncident.status === 'false_alarm' ? (
                <AlertTriangle className="w-7 h-7 text-amber-600 shrink-0" />
              ) : activeUserIncident.status === 'cancelled' ? (
                <X className="w-7 h-7 text-slate-500 shrink-0" />
              ) : (
                <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0" />
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {TRACKER_STEPS.map((step, idx) => {
                const done = idx <= activeTrackerIndex;
                const current = idx === activeTrackerIndex;
                return (
                  <div key={step.key} className="flex flex-col gap-1">
                    <div
                      className={`h-1.5 rounded-full transition-colors ${
                        current
                          ? step.key === 'on_scene'
                            ? 'bg-emerald-600'
                            : 'bg-blue-600'
                          : done
                            ? 'bg-slate-800'
                            : 'bg-slate-200'
                      }`}
                    />
                    <span
                      className={`text-[11px] font-medium truncate ${
                        current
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

            {canCancelActiveIncident ? (
              <div className="border-t border-slate-200 pt-4">
                {!showCancelPanel ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/75 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">
                        Problem solved before caretakers arrived?
                      </p>
                      <p className="text-[11px] text-slate-600">
                        You can cancel this SOS request now to stop the Admin
                        siren and stand down dispatch.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCancelPanel(true);
                        setCancelError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-300 bg-white hover:bg-red-100 text-red-700 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <X className="w-3.5 h-3.5 text-red-600" />
                      Cancel SOS Request
                    </button>
                  </div>
                ) : (
                  <div className="rounded-lg border border-red-300 bg-red-50/60 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        Cancel Emergency Request Before Arrival
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowCancelPanel(false)}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Keep Active
                      </button>
                    </div>
                    <div>
                      <label
                        htmlFor="cancel-reason"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Reason for cancelling
                      </label>
                      <select
                        id="cancel-reason"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        {CANCEL_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                    {cancelError ? (
                      <p className="text-xs text-red-700 font-medium">
                        {cancelError}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      disabled={cancelling}
                      onClick={handleConfirmCancel}
                      className="w-full py-2 px-3 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {cancelling
                        ? 'Cancelling Request...'
                        : 'Confirm Cancel Emergency Request'}
                    </button>
                  </div>
                )}
              </div>
            ) : activeUserIncident.status === 'on_scene' ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
                <span className="font-bold">Responders On Scene:</span>{' '}
                Caretakers have already reached your spot, so self-cancellation
                is closed—please update the response team directly.
              </div>
            ) : null}

            <div className="border-t border-slate-200 pt-4 flex flex-col gap-2.5 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">Current Status</span>
                <span className="font-semibold text-slate-900">
                  {STATUS_META[activeUserIncident.status].label}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">Assigned Team</span>
                <span className="font-semibold text-slate-900 text-right">
                  {activeUserIncident.assignedUnit}
                </span>
              </div>
              {typeof activeUserIncident.distanceRemainingMeters === 'number' &&
              activeUserIncident.status !== 'resolved' &&
              activeUserIncident.status !== 'cancelled' &&
              activeUserIncident.status !== 'false_alarm' ? (
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-500">Responder Distance</span>
                  <span className="font-mono text-xs font-bold text-blue-700 tabular-nums">
                    {activeUserIncident.distanceRemainingMeters} m away
                    {activeUserIncident.etaMinutes
                      ? ` · ~${activeUserIncident.etaMinutes} min ETA`
                      : ''}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">Enrolled Reporter</span>
                <span className="font-semibold text-slate-900 text-right">
                  {activeUserIncident.reporterName}
                  {activeUserIncident.rollNumber
                    ? ` · ${activeUserIncident.rollNumber}`
                    : ''}
                  {activeUserIncident.department
                    ? ` (${activeUserIncident.department})`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">Campus Premise</span>
                <span className="font-medium text-slate-900 text-right">
                  {activeUserIncident.premiseName}
                  {activeUserIncident.floorRoom
                    ? ` · ${activeUserIncident.floorRoom}`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">Exact Pin</span>
                <span className="font-mono text-xs text-slate-700 tabular-nums">
                  {activeUserIncident.location.lat.toFixed(5)},{' '}
                  {activeUserIncident.location.lng.toFixed(5)}
                </span>
              </div>
              {activeUserIncident.responderNote ? (
                <div className="mt-1 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">
                    Admin Update:{' '}
                  </span>
                  {activeUserIncident.responderNote}
                </div>
              ) : null}
              {activeUserIncident.photoUrl ? (
                <div className="mt-1 border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <div className="relative">
                    <SecureIncidentImage
                      src={activeUserIncident.photoUrl}
                      deviceId={campusDeviceId}
                      alt="Captured emergency moment sent to Admin"
                      className="w-full h-36 object-cover cursor-pointer"
                      onClick={() =>
                        setPreviewPhoto({
                          url: activeUserIncident.photoUrl!,
                          caption: `Sent Scene Photo · ${activeUserIncident.id}`,
                        })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewPhoto({
                          url: activeUserIncident.photoUrl!,
                          caption: `Sent Scene Photo · ${activeUserIncident.id}`,
                        })
                      }
                      className="absolute bottom-2 right-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900/85 hover:bg-slate-900 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Preview
                    </button>
                  </div>
                  <p className="px-3 py-1.5 text-[11px] font-medium text-slate-600">
                    Scene photo sent to Admin Control Room
                  </p>
                </div>
              ) : null}
            </div>

            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Immediate Care While Help Arrives
              </h3>
              <ul className="space-y-2 text-sm text-slate-600">
                {EMERGENCY_CATEGORY_META[
                  activeUserIncident.category
                ].firstAidSteps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="font-mono text-xs font-semibold text-slate-500 mt-0.5 tabular-nums">
                      0{idx + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-slate-200 pt-4 flex flex-wrap items-center gap-3">
              <a
                href="tel:108"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
              >
                <PhoneCall className="w-4 h-4" />
                Call 108 Ambulance
              </a>
              <a
                href="tel:112"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Call 112 Emergency
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(
                  `[GIST SOS ${activeUserIncident.id}] ${EMERGENCY_CATEGORY_META[activeUserIncident.category].label} at ${activeUserIncident.premiseName}`
                )}&body=${encodeURIComponent(
                  `GIST Emergency Alert Details\n\nAlert ID: ${activeUserIncident.id}\nType: ${EMERGENCY_CATEGORY_META[activeUserIncident.category].label}\nLocation: ${activeUserIncident.premiseName}${activeUserIncident.floorRoom ? ` (${activeUserIncident.floorRoom})` : ''}\nGPS Coordinates: ${activeUserIncident.location.lat.toFixed(6)}, ${activeUserIncident.location.lng.toFixed(6)}\nReporter: ${activeUserIncident.reporterName}${activeUserIncident.reporterPhone ? ` (${activeUserIncident.reporterPhone})` : ''}\nDetails: ${activeUserIncident.notes || 'None provided'}\n`
                )}`}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-sm font-semibold hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Mail className="w-4 h-4 text-slate-600" />
                Email Copy
              </a>
              <button
                type="button"
                onClick={onClearActiveIncident}
                className="ml-auto text-sm font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                {activeUserIncident.status === 'cancelled'
                  ? 'Submit New SOS Alert'
                  : 'Report Another Incident'}
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col gap-5">
            {openDeviceIncident && onResumeActiveIncident ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-amber-950">
                    Active SOS {openDeviceIncident.id} is still open (
                    {STATUS_META[openDeviceIncident.status].label})
                  </p>
                  <p className="text-amber-900">
                    Return to track responders or cancel the request before they
                    arrive.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onResumeActiveIncident(openDeviceIncident.id)}
                  className="px-3 py-1.5 rounded-md bg-amber-900 hover:bg-amber-950 text-white font-bold whitespace-nowrap cursor-pointer"
                >
                  View / Cancel SOS
                </button>
              </div>
            ) : null}
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                1. Select Emergency Type
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Choose the situation so Admin dispatches the matching response
                department immediately.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
                {CATEGORY_ORDER.map((cat) => {
                  const meta = EMERGENCY_CATEGORY_META[cat];
                  const active = category === cat;
                  const Icon =
                    cat === 'medical'
                      ? HeartPulse
                      : cat === 'ambulance'
                        ? Ambulance
                        : cat === 'accident'
                          ? AlertTriangle
                          : ShieldAlert;

                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`text-left p-3.5 rounded-lg border transition-colors flex items-start gap-3 ${
                        active
                          ? 'border-red-600 bg-red-50/70 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Icon
                        className={`w-5 h-5 shrink-0 mt-0.5 ${
                          active ? 'text-red-600' : 'text-slate-500'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">
                          {meta.label}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 leading-snug">
                          {meta.description}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <h2 className="text-lg font-bold text-slate-900">
                  2. Pinpoint Campus Location
                </h2>
                <button
                  type="button"
                  onClick={handleDetectGps}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <Crosshair className="w-3.5 h-3.5 text-red-600" />
                  {gpsLoading ? 'Locating...' : 'Use Live GPS'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="campus-premise"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    GIST Campus Premise / Block
                  </label>
                  <select
                    id="campus-premise"
                    value={selectedPremiseId}
                    onChange={(e) => handleSelectPremise(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {CAMPUS_PREMISES.map((premise) => (
                      <option key={premise.id} value={premise.id}>
                        {premise.name} ({premise.zone})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="floor-room"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    Floor / Room (Guides Admin Inside)
                  </label>
                  <input
                    id="floor-room"
                    type="text"
                    value={floorRoom}
                    onChange={(e) => setFloorRoom(e.target.value)}
                    placeholder="e.g. 1st Floor, Room 108"
                    maxLength={100}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                {QUICK_FLOOR_OPTIONS.map((fl) => (
                  <button
                    key={fl}
                    type="button"
                    onClick={() => setFloorRoom(fl)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                      floorRoom === fl
                        ? 'border-red-600 bg-red-50 text-red-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {fl}
                  </button>
                ))}
              </div>

              {selectedPremise.landmarkImage ? (
                <div className="mt-3 border border-slate-200 rounded-lg overflow-hidden bg-slate-50 flex items-center gap-3">
                  <img
                    src={selectedPremise.landmarkImage}
                    alt={selectedPremise.landmarkCaption ?? selectedPremise.name}
                    className="w-24 h-16 object-cover shrink-0"
                  />
                  <div className="pr-3 py-1.5 min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {selectedPremise.name}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {selectedPremise.landmarkCaption}
                    </div>
                  </div>
                </div>
              ) : null}

              {gpsNotice ? (
                <p className="text-xs text-slate-600 mt-2">{gpsNotice}</p>
              ) : null}

              <p className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  {locationSource === 'gps'
                    ? 'Live GPS lock active. Tap anywhere on the map to adjust manually.'
                    : 'Auto-calculated GIST GPS coordinates locked to your selected block (tap map to adjust).'}
                </span>
              </p>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  3. GIST Enrolled Member Detection &amp; Optional Photo
                </h2>
                {detectedMember && onUnlinkCurrentDevice ? (
                  <button
                    type="button"
                    onClick={handleUnlinkDevice}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 underline underline-offset-2 cursor-pointer"
                  >
                    Switch / Unlink Device
                  </button>
                ) : null}
              </div>

              {detectLoading ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                  Checking GIST Enrolled Roster for this device...
                </div>
              ) : detectedMember ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-3 flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Enrolled GIST{' '}
                        {detectedMember.role === 'staff' ? 'Staff' : 'Student'}{' '}
                        Auto-Detected (No Login Needed)
                      </span>
                    </div>
                    <p className="text-sm font-extrabold text-slate-900">
                      {detectedMember.fullName}{' '}
                      <span className="font-mono text-xs font-bold text-indigo-700">
                        · {detectedMember.rollNumber}
                      </span>
                      <span className="text-xs font-medium text-slate-600">
                        {' '}
                        ({detectedMember.department}
                        {detectedMember.batchOrDesignation
                          ? ` · ${detectedMember.batchOrDesignation}`
                          : ''}
                        )
                      </span>
                    </p>
                    <p className="text-[11px] text-emerald-800">
                      Your identity is recognized from the GIST enrolled
                      records — just press the SOS button below directly.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-2.5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-slate-900">
                      Unrecognized Device — First-Time Enrolled GIST Check
                    </p>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Enrolled students &amp; staff never log in. Verify your
                      enrolled Roll No. &amp; mobile once (or use your Admin
                      1-Tap Pass Link) so this device auto-detects you on all
                      future emergencies. Outsiders are blocked.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="sos-roll-number"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Enrolled Roll No. / Employee ID
                      </label>
                      <input
                        id="sos-roll-number"
                        type="text"
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value)}
                        placeholder="e.g. 22491A0501"
                        maxLength={32}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 uppercase placeholder:normal-case placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="sos-registered-phone"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Registered 10-Digit Mobile
                      </label>
                      <input
                        id="sos-registered-phone"
                        type="tel"
                        value={reporterPhone}
                        onChange={(e) => setReporterPhone(e.target.value)}
                        placeholder="Mobile enrolled in GIST"
                        maxLength={20}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>
                  </div>
                  {onVerifyDeviceOnce ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        You will not have to enter these details again after
                        linking once.
                      </span>
                      <button
                        type="button"
                        disabled={verifyingDevice}
                        onClick={handleVerifyDeviceOnce}
                        className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        {verifyingDevice
                          ? 'Checking Roster...'
                          : 'Verify & Auto-Detect Device'}
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              {passRedeemError ? (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-2 font-medium">
                  {passRedeemError}
                </p>
              ) : null}

              {verifyMessage ? (
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mt-2 font-medium">
                  {verifyMessage}
                </p>
              ) : null}

              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Brief details (optional — e.g. student fainted near stairs, need stretcher)"
                maxLength={400}
                className="w-full mt-2.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 resize-none"
              />

              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Camera className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      Scene Photo{' '}
                      <span className="font-normal text-slate-500">
                        (Optional — Not Mandatory)
                      </span>
                    </span>
                  </div>
                  {!cameraOpen && !capturedPhoto ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleOpenCamera}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Open Camera
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Take / Upload Photo
                      </button>
                    </div>
                  ) : null}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoFileChange}
                  className="hidden"
                />

                {!cameraOpen && !capturedPhoto ? (
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    The SOS alert button works immediately without taking a
                    photo. Attach a photo only if helpful for Admin responders.
                  </p>
                ) : null}

                {cameraOpen ? (
                  <div className="space-y-2">
                    <div className="relative rounded-lg overflow-hidden bg-slate-950 aspect-video">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={stopCameraStream}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleCaptureMoment}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Capture Moment
                      </button>
                    </div>
                  </div>
                ) : null}

                {capturedPhoto ? (
                  <div className="space-y-2">
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={capturedPhoto}
                        alt="Captured emergency moment preview"
                        className="w-full h-44 object-cover cursor-pointer"
                        onClick={() =>
                          setPreviewPhoto({
                            url: capturedPhoto,
                            caption: 'Captured Scene Photo Preview (Ready to Send)',
                            isDraft: true,
                          })
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewPhoto({
                            url: capturedPhoto,
                            caption: 'Captured Scene Photo Preview (Ready to Send)',
                            isDraft: true,
                          })
                        }
                        className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900/85 hover:bg-slate-900 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview Full Photo
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-emerald-700">
                        Photo captured — will attach automatically to SOS alert
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              url: capturedPhoto,
                              caption: 'Captured Scene Photo Preview (Ready to Send)',
                              isDraft: true,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-100 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenCamera}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Retake
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                        >
                          <Upload className="w-3 h-3" />
                          Replace File
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCapturedPhoto(null);
                            setCameraError(null);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 bg-red-50 text-red-700 font-semibold hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}

                {cameraError ? (
                  <p className="text-xs text-amber-800">{cameraError}</p>
                ) : null}
              </div>
            </div>

            {activeRestriction ? (
              <div className="text-xs text-amber-950 bg-amber-50 border border-amber-300 rounded-lg px-3.5 py-3 space-y-1">
                <p className="font-bold">
                  SOS Temporarily Restricted for This Device
                </p>
                <p>
                  Reason: {activeRestriction.reason} · Restricted until{' '}
                  <span className="font-mono tabular-nums">
                    {new Date(activeRestriction.restrictedUntil).toLocaleString()}
                  </span>
                  . Contact the GIST Chief Proctor Office if lifted early, or call
                  108/112 below for a real emergency.
                </p>
              </div>
            ) : null}

            {submitError ? (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                {submitError}
              </div>
            ) : null}

            {enrolledCount === 0 ? (
              <div className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 space-y-1">
                <p className="font-bold">
                  Campus Roster Setup Pending
                </p>
                <p>
                  No GIST students or staff are enrolled yet. Admin must open{' '}
                  <span className="font-semibold">
                    Admin Dispatch → Enrolled Students &amp; Staff
                  </span>{' '}
                  to enroll active college members first. Unknown requests are
                  blocked.
                </p>
              </div>
            ) : (
              <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <span className="font-semibold text-slate-800">
                  Authorized GIST Roster Verification
                  {typeof enrolledCount === 'number'
                    ? ` (${enrolledCount} active enrolled ${enrolledCount === 1 ? 'member' : 'members'})`
                    : ''}
                  :
                </span>{' '}
                Requests from enrolled students and staff are accepted without
                login; unknown outsiders and graduated/removed IDs are blocked
                automatically. Device ID:{' '}
                <span className="font-mono">{campusDeviceId}</span>.
              </div>
            )}

            <button
              type="button"
              onClick={handleTriggerSos}
              disabled={
                submitting ||
                !targetLocation ||
                Boolean(activeRestriction) ||
                enrolledCount === 0
              }
              className="w-full py-3.5 px-6 rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-display font-bold text-base transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer"
            >
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span className="whitespace-nowrap">
                {activeRestriction
                  ? 'SOS Restricted (Call 108 / 112 for Help)'
                  : enrolledCount === 0
                    ? 'Awaiting Admin Student Enrollment'
                    : submitting
                      ? 'Verifying & Sending Alert...'
                      : `Send ${categoryMeta.shortLabel} Alert to Admin`}
              </span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-500">
              <span>Direct National Helplines:</span>
              <div className="flex items-center gap-4 font-semibold text-slate-800">
                <a href="tel:108" className="hover:text-red-600 underline">
                  108 Ambulance
                </a>
                <a href="tel:112" className="hover:text-red-600 underline">
                  112 Emergency
                </a>
                <a href="tel:100" className="hover:text-red-600 underline">
                  100 Police
                </a>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="lg:col-span-7 flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 truncate">
              {campusPlace
                ? campusPlace.displayName
                : 'Geethanjali Institute of Science and Technology'}
            </h3>
            <p className="text-xs text-slate-500 truncate">
              {campusPlace
                ? campusPlace.formattedAddress
                : 'Kovur, Nellore, Andhra Pradesh, India'}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {mapsApiAvailable ? (
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setMapMode('satellite')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap ${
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
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap ${
                    mapMode === 'campus_plan'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Campus Map
                </button>
              </div>
            ) : null}

            {targetLocation ? (
              <div className="flex items-center gap-1.5 text-xs text-slate-600 font-mono tabular-nums">
                <Navigation className="w-3.5 h-3.5 text-red-600 shrink-0" />
                <span>
                  {(activeUserIncident?.location ?? targetLocation).lat.toFixed(
                    5
                  )}
                  ,{' '}
                  {(activeUserIncident?.location ?? targetLocation).lng.toFixed(
                    5
                  )}
                </span>
                {gpsAccuracy !== undefined && !activeUserIncident ? (
                  <span className="text-slate-400">±{gpsAccuracy}m</span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="relative w-full h-[420px] sm:h-[480px] lg:flex-1 lg:min-h-[560px] bg-slate-100">
          {campusLoading ? (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-600">
              Locating Geethanjali Institute of Science and Technology, Kovur...
            </div>
          ) : campusError || !campusPlace ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
              <p className="text-sm font-semibold text-slate-800">
                {campusError ?? 'Unable to resolve GIST campus location.'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Verify server connection or check campus coordinate grounding.
              </p>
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
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              onClick={handleMapClick}
              style={{width: '100%', height: '100%'}}
            >
              <MapCameraSync
                center={activeUserIncident ? null : targetLocation}
              />

              {CAMPUS_PREMISES.map((premise) => {
                const pos = offsetLatLngByMeters(
                  campusPlace.center,
                  premise.northMeters,
                  premise.eastMeters
                );
                const isMedical = Boolean(premise.isMedicalBase);
                return (
                  <AdvancedMarker
                    key={premise.id}
                    position={pos}
                    title={premise.name}
                    onClick={() => handleSelectPremise(premise.id)}
                  >
                    <Pin
                      background={isMedical ? '#0f766e' : '#475569'}
                      borderColor="#ffffff"
                      glyphColor="#ffffff"
                      scale={isMedical ? 1.0 : 0.8}
                    />
                  </AdvancedMarker>
                );
              })}

              {(activeUserIncident?.location ?? targetLocation) ? (
                <AdvancedMarker
                  position={(activeUserIncident?.location ?? targetLocation)!}
                  title="Emergency Pin Location"
                >
                  <Pin
                    background="#dc2626"
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    scale={1.25}
                  />
                </AdvancedMarker>
              ) : null}

              {activeUserIncident?.responderLocation &&
              activeUserIncident.status !== 'resolved' &&
              activeUserIncident.status !== 'cancelled' &&
              activeUserIncident.status !== 'false_alarm' ? (
                <AdvancedMarker
                  position={activeUserIncident.responderLocation}
                  title={`Responder (${activeUserIncident.assignedUnit})`}
                >
                  <Pin
                    background="#0284c7"
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    scale={1.2}
                  />
                </AdvancedMarker>
              ) : null}

              {activeUserIncident && dispatchOriginForActive ? (
                <CampusRouteDisplay
                  campusCenter={campusPlace.center}
                  originBaseId={
                    activeUserIncident.dispatchOriginId ?? 'medical-bay'
                  }
                  origin={dispatchOriginForActive}
                  destination={activeUserIncident.location}
                  premiseId={activeUserIncident.premiseId}
                  originName="GIST Medical & Ambulance Base"
                  destinationName={activeUserIncident.premiseName}
                  floorRoom={activeUserIncident.floorRoom}
                  travelMode="WALKING"
                  responderLocation={
                    activeUserIncident.status !== 'resolved' &&
                    activeUserIncident.status !== 'cancelled' &&
                    activeUserIncident.status !== 'false_alarm'
                      ? activeUserIncident.responderLocation
                      : undefined
                  }
                  routeProgressPct={activeUserIncident.routeProgressPct ?? 0}
                  showWaypoints={false}
                />
              ) : null}
            </GoogleMap>
          ) : (
            <CampusFallbackMap
              campusCenter={campusPlace.center}
              selectedPremiseId={
                activeUserIncident?.premiseId ?? selectedPremiseId
              }
              targetLocation={activeUserIncident?.location ?? targetLocation}
              dispatchOrigin={dispatchOriginForActive}
              responderLocation={
                activeUserIncident?.status !== 'resolved' &&
                activeUserIncident?.status !== 'cancelled' &&
                activeUserIncident?.status !== 'false_alarm'
                  ? activeUserIncident?.responderLocation
                  : null
              }
              responderLabel={activeUserIncident?.assignedUnit}
              routePath={activeFallbackRoute?.path}
              routeProgressPct={activeUserIncident?.routeProgressPct ?? 0}
              interactive={!activeUserIncident}
              onSelectPremise={!activeUserIncident ? handleSelectPremise : undefined}
              onSelectLocation={
                !activeUserIncident ? handleFallbackMapPin : undefined
              }
            />
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            Red Pin: Exact Emergency Spot · Blue Pin: Incoming Responder · Teal
            Pin: Medical Base
          </span>
          <span className="font-medium text-slate-800">
            Selected:{' '}
            {activeUserIncident
              ? `${activeUserIncident.premiseName}${
                  activeUserIncident.floorRoom
                    ? ` (${activeUserIncident.floorRoom})`
                    : ''
                }`
              : `${selectedPremise.name}${floorRoom ? ` (${floorRoom})` : ''}`}
          </span>
        </div>
      </div>

      {previewPhoto ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="bg-white rounded-xl max-w-3xl w-full overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-slate-900 truncate">
                {previewPhoto.caption}
              </p>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                aria-label="Close photo preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-hidden">
              <SecureIncidentImage
                src={previewPhoto.url}
                deviceId={campusDeviceId}
                alt={previewPhoto.caption}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
            <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              {previewPhoto.isDraft ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewPhoto(null);
                      void handleOpenCamera();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retake Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCapturedPhoto(null);
                      setCameraError(null);
                      setPreviewPhoto(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Photo
                  </button>
                </div>
              ) : (
                <span className="text-xs text-slate-500">
                  Sent to Admin Control Room
                </span>
              )}
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="ml-auto px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
