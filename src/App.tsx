import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  APILoadingStatus,
  APIProvider,
  useApiLoadingStatus,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {PhoneCall} from 'lucide-react';
import {useCampusPlace} from './hooks/useCampusPlace';
import {
  getOrCreateCampusDeviceId,
  playEmergencyAlertChime,
  useIncidentsStream,
} from './hooks/useIncidentsStream';
import type {CreateIncidentPayload} from './hooks/useIncidentsStream';
import {SosPortal} from './components/SosPortal';
import {AdminConsole} from './components/AdminConsole';
import {HistoryPage} from './components/HistoryPage';
import {FirstAidPage} from './components/FirstAidPage';
import {HelplinesPage} from './components/HelplinesPage';
import type {
  AlertSignalSummary,
  CampusPlaceInfo,
  EmergencyIncident,
} from './types/emergency';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) ?? '';

const GIST_TEXT_QUERY =
  'Geethanjali Institute of Science and Technology, Kovur, Nellore, Andhra Pradesh, India';

type AppPage = 'sos' | 'admin' | 'history' | 'first-aid' | 'helplines';

const PAGE_BACKGROUNDS: Record<AppPage, string> = {
  sos: 'bg-page-sos',
  admin: 'bg-page-admin',
  history: 'bg-page-history',
  'first-aid': 'bg-page-first-aid',
  helplines: 'bg-page-helplines',
};

function GoogleMapsBridge({
  onMapsFailure,
  onUpgradeCampusPlace,
}: {
  onMapsFailure: () => void;
  onUpgradeCampusPlace: (info: CampusPlaceInfo) => void;
}) {
  const status = useApiLoadingStatus();
  const placesLib = useMapsLibrary('places');
  const upgradedRef = useRef(false);

  useEffect(() => {
    if (
      status === APILoadingStatus.FAILED ||
      status === APILoadingStatus.AUTH_FAILURE
    ) {
      onMapsFailure();
    }
  }, [status, onMapsFailure]);

  useEffect(() => {
    if (!placesLib || upgradedRef.current) return;
    upgradedRef.current = true;

    placesLib.Place.searchByText({
      textQuery: GIST_TEXT_QUERY,
      fields: ['id', 'displayName', 'formattedAddress', 'location'],
      region: 'IN',
      language: 'en',
      maxResultCount: 1,
    })
      .then(({places}) => {
        const match = places?.[0];
        if (!match || !match.location) return;
        onUpgradeCampusPlace({
          placeId: match.id ?? '',
          displayName:
            match.displayName ??
            'Geethanjali Institute of Science and Technology',
          formattedAddress:
            match.formattedAddress ?? 'Kovur, Nellore, Andhra Pradesh, India',
          center: {
            lat: match.location.lat(),
            lng: match.location.lng(),
          },
          resolutionSource: 'google_places',
        });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '';
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      });
  }, [placesLib, onUpgradeCampusPlace]);

  return null;
}

function CampusEmergencyWorkspace({
  mapsApiAvailable,
  upgradeRegistrar,
}: {
  mapsApiAvailable: boolean;
  upgradeRegistrar?: (fn: (info: CampusPlaceInfo) => void) => void;
}) {
  const [page, setPage] = useState<AppPage>('sos');
  const [soundMuted, setSoundMuted] = useState<boolean>(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [inspectDispatchId, setInspectDispatchId] = useState<string | null>(
    null
  );
  const [activeUserIncidentId, setActiveUserIncidentId] = useState<
    string | null
  >(() => {
    try {
      return localStorage.getItem('gist_active_incident_id');
    } catch {
      return null;
    }
  });
  const [dismissedIncidentId, setDismissedIncidentId] = useState<string | null>(
    () => {
      try {
        return localStorage.getItem('gist_dismissed_incident_id');
      } catch {
        return null;
      }
    }
  );

  useEffect(() => {
    if (window.location.pathname !== '/') {
      const cleanUrl = `/${window.location.search}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  const navigateTo = useCallback((target: AppPage) => {
    setPage(target);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  const {
    campusPlace,
    loading: campusLoading,
    error: campusError,
    upgradeCampusPlace,
  } = useCampusPlace();

  useEffect(() => {
    upgradeRegistrar?.(upgradeCampusPlace);
  }, [upgradeRegistrar, upgradeCampusPlace]);

  const handleIncomingAlert = useCallback(
    (signal: AlertSignalSummary) => {
      if (
        signal.status === 'alerted' &&
        !soundMuted &&
        (page === 'admin' || Boolean(adminToken))
      ) {
        playEmergencyAlertChime();
      }
    },
    [soundMuted, page, adminToken]
  );

  const {
    incidents,
    alertSignals,
    restrictions,
    enrolledMembers,
    enrolledCount,
    detectedMember,
    detectLoading,
    passRedeemError,
    loading: incidentsLoading,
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
  } = useIncidentsStream(adminToken, handleIncomingAlert);

  const campusDeviceId = useMemo(() => getOrCreateCampusDeviceId(), []);

  const openDeviceIncident = useMemo(() => {
    return (
      incidents.find(
        (i) =>
          i.deviceId === campusDeviceId &&
          (i.status === 'alerted' ||
            i.status === 'dispatched' ||
            i.status === 'en_route' ||
            i.status === 'on_scene')
      ) ?? null
    );
  }, [incidents, campusDeviceId]);

  const activeUserIncident = useMemo(() => {
    if (activeUserIncidentId) {
      const explicitMatch = incidents.find((i) => i.id === activeUserIncidentId);
      if (explicitMatch) return explicitMatch;
    }
    if (openDeviceIncident && openDeviceIncident.id !== dismissedIncidentId) {
      return openDeviceIncident;
    }
    return null;
  }, [incidents, activeUserIncidentId, openDeviceIncident, dismissedIncidentId]);

  const activeAlertCount = useMemo(
    () =>
      incidents.filter(
        (i) =>
          i.status !== 'resolved' &&
          i.status !== 'false_alarm' &&
          i.status !== 'cancelled'
      ).length,
    [incidents]
  );

  const archivedCount = useMemo(
    () =>
      incidents.filter(
        (i) =>
          i.status === 'resolved' ||
          i.status === 'false_alarm' ||
          i.status === 'cancelled'
      ).length,
    [incidents]
  );

  const unacknowledgedCount = useMemo(
    () => alertSignals.length,
    [alertSignals]
  );

  const handleCreateIncident = useCallback(
    async (payload: CreateIncidentPayload) => {
      const created = await createIncident(payload);
      setActiveUserIncidentId(created.id);
      setDismissedIncidentId(null);
      try {
        localStorage.setItem('gist_active_incident_id', created.id);
        localStorage.removeItem('gist_dismissed_incident_id');
      } catch {
        // Ignore storage errors
      }
      return created;
    },
    [createIncident]
  );

  const handleClearActiveIncident = useCallback(() => {
    const idToDismiss = activeUserIncident?.id ?? activeUserIncidentId;
    setActiveUserIncidentId(null);
    if (idToDismiss) {
      setDismissedIncidentId(idToDismiss);
    }
    try {
      localStorage.removeItem('gist_active_incident_id');
      if (idToDismiss) {
        localStorage.setItem('gist_dismissed_incident_id', idToDismiss);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeUserIncident?.id, activeUserIncidentId]);

  const handleResumeActiveIncident = useCallback((incidentId: string) => {
    setActiveUserIncidentId(incidentId);
    setDismissedIncidentId(null);
    try {
      localStorage.setItem('gist_active_incident_id', incidentId);
      localStorage.removeItem('gist_dismissed_incident_id');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleInspectInDispatch = useCallback(
    (incidentId: string) => {
      setInspectDispatchId(incidentId);
      navigateTo('admin');
    },
    [navigateTo]
  );

  const navItems: Array<{key: AppPage; label: string}> = [
    {key: 'sos', label: 'Emergency SOS'},
    {
      key: 'admin',
      label:
        Boolean(adminToken) && activeAlertCount > 0
          ? `Admin Dispatch (${activeAlertCount})`
          : 'Admin Dispatch',
    },
    {
      key: 'history',
      label:
        Boolean(adminToken) && archivedCount > 0
          ? `History (${archivedCount})`
          : 'History',
    },
    {key: 'first-aid', label: 'First Aid'},
    {key: 'helplines', label: 'Helplines'},
  ];

  return (
    <div
      className={`min-h-screen flex flex-col text-slate-900 transition-colors duration-300 ${PAGE_BACKGROUNDS[page]}`}
    >
      <header className="bg-white/90 backdrop-blur-sm border-b border-slate-200/80 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6 lg:gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('sos');
            }}
            className="flex items-center gap-2.5 font-display text-base sm:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/assets/aistudio/download_50ad4dee.jpg"
              alt="Geethanjali Institute of Science and Technology Logo"
              className="h-11 w-11 rounded-md object-contain bg-white border border-slate-200/80 p-0.5 shrink-0"
            />
            <span>GIST Care &amp; Response</span>
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = page === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigateTo(item.key)}
                  className={`transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                    active
                      ? 'text-red-700 font-semibold border-red-600'
                      : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="tel:108"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <PhoneCall className="w-4 h-4 shrink-0" />
              <span>Call 108</span>
            </a>
          </div>
        </div>

        <nav
          aria-label="Mobile Navigation"
          className="md:hidden border-t border-slate-200 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium bg-slate-50"
        >
          {navItems.map((item) => {
            const active = page === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigateTo(item.key)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                  active
                    ? 'text-red-700 font-bold border-red-600'
                    : 'text-slate-600 border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {page !== 'admin' && Boolean(adminToken) && unacknowledgedCount > 0 ? (
            <div className="mb-6 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-amber-950 font-medium">
                {unacknowledgedCount} pending emergency{' '}
                {unacknowledgedCount === 1 ? 'intimation' : 'intimations'} active
                in Admin Dispatch.
              </span>
              <button
                type="button"
                onClick={() => navigateTo('admin')}
                className="text-xs font-bold text-amber-950 underline underline-offset-4 hover:text-amber-800 whitespace-nowrap cursor-pointer"
              >
                Open Admin Dispatch Page
              </button>
            </div>
          ) : null}

          {page === 'sos' ? (
            <div className="flex flex-col gap-6">
              <div className="pb-5 border-b border-slate-200 max-w-2xl">
                <p className="text-xs font-medium text-slate-500">
                  Geethanjali Institute of Science and Technology · Kovur,
                  Nellore, Andhra Pradesh
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1 text-balance">
                  Emergency SOS Alert Portal
                </h1>
                <p className="text-sm sm:text-base text-slate-600 mt-1.5">
                  Send an immediate medical, ambulance, accident, or safety alert
                  to notify the Admin Department with your exact block, floor,
                  and campus pin.
                </p>
              </div>

              <SosPortal
                campusPlace={campusPlace}
                campusLoading={campusLoading}
                campusError={campusError}
                mapsApiAvailable={mapsApiAvailable}
                enrolledCount={enrolledCount}
                detectedMember={detectedMember}
                detectLoading={detectLoading}
                passRedeemError={passRedeemError}
                restrictions={restrictions}
                activeUserIncident={activeUserIncident}
                openDeviceIncident={openDeviceIncident}
                onCreateIncident={handleCreateIncident}
                onVerifyDeviceOnce={verifyDeviceOnce}
                onUnlinkCurrentDevice={unlinkCurrentDevice}
                onCancelIncident={cancelIncidentByVictim}
                onClearActiveIncident={handleClearActiveIncident}
                onResumeActiveIncident={handleResumeActiveIncident}
              />
            </div>
          ) : null}

          {page === 'admin' ? (
            <div className="flex flex-col gap-6">
              <div className="pb-5 border-b border-slate-200 max-w-2xl">
                <p className="text-xs font-medium text-slate-500">
                  Geethanjali Institute of Science and Technology · Control Room
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1 text-balance">
                  Admin Dispatch &amp; Campus Navigation
                </h1>
                <p className="text-sm sm:text-base text-slate-600 mt-1.5">
                  Monitor incoming campus emergencies, sound alerts, assign
                  specialized teams, and follow exact campus directions to the
                  victim.
                </p>
              </div>

              <AdminConsole
                campusPlace={campusPlace}
                campusLoading={campusLoading}
                campusError={campusError}
                mapsApiAvailable={mapsApiAvailable}
                incidents={incidents}
                alertSignals={alertSignals}
                restrictions={restrictions}
                enrolledMembers={enrolledMembers}
                loading={incidentsLoading}
                sseConnected={sseConnected}
                soundMuted={soundMuted}
                adminToken={adminToken}
                onSetAdminToken={setAdminToken}
                onNavigateSos={() => navigateTo('sos')}
                initialSelectedId={inspectDispatchId}
                onToggleSound={() => setSoundMuted((prev) => !prev)}
                onOpenHistory={() => navigateTo('history')}
                onUpdateIncident={updateIncident}
                onLiftRestriction={liftRestriction}
                onEnrollMember={enrollMemberByAdmin}
                onBulkEnrollMembers={bulkEnrollMembersByAdmin}
                onDeleteEnrolledMember={deleteEnrolledMemberByAdmin}
                onDeleteGraduatedBatch={deleteGraduatedBatchByAdmin}
                onPairDevice={pairDeviceByAdmin}
                onUnlinkMemberDevices={unlinkMemberDevicesByAdmin}
              />
            </div>
          ) : null}

          {page === 'history' ? (
            <HistoryPage
              incidents={incidents}
              restrictions={restrictions}
              loading={incidentsLoading}
              adminToken={adminToken}
              onSetAdminToken={setAdminToken}
              onNavigateSos={() => navigateTo('sos')}
              onInspectIncident={handleInspectInDispatch}
              onLiftRestriction={liftRestriction}
              onDeleteIncident={deleteIncidentByAdmin}
              onClearHistory={clearHistoryByAdmin}
            />
          ) : null}

          {page === 'first-aid' ? (
            <FirstAidPage onNavigateSos={() => navigateTo('sos')} />
          ) : null}

          {page === 'helplines' ? (
            <HelplinesPage onNavigateSos={() => navigateTo('sos')} />
          ) : null}
        </div>
      </main>

      <footer className="border-t border-slate-200/80 bg-white/85 backdrop-blur-sm mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
          <p>
            Campus coordination tool for Geethanjali Institute of Science and
            Technology, Kovur, Nellore, AP. Does not replace public 108/112
            emergency services.
          </p>
          <p className="shrink-0">
            {mapsApiAvailable
              ? 'Maps & routing powered by Google Maps Platform'
              : 'Internal GIST Campus Coordinate & Waypoint System'}
          </p>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [mapsFailed, setMapsFailed] = useState(false);
  const upgradeFnRef = useRef<((info: CampusPlaceInfo) => void) | null>(null);

  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  const handleMapsFailure = useCallback(() => {
    setMapsFailed(true);
  }, []);

  const handleUpgradeCampusPlace = useCallback((info: CampusPlaceInfo) => {
    upgradeFnRef.current?.(info);
  }, []);

  const registerUpgradeFn = useCallback(
    (fn: (info: CampusPlaceInfo) => void) => {
      upgradeFnRef.current = fn;
    },
    []
  );

  const mapsApiAvailable =
    Boolean(MAPS_API_KEY) && !quotaExceeded && !mapsFailed;

  return (
    <>
      {quotaExceeded ? (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached — using GIST Campus Navigation Map.
            If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      ) : null}

      {MAPS_API_KEY ? (
        <APIProvider apiKey={MAPS_API_KEY} region="IN" language="en">
          <GoogleMapsBridge
            onMapsFailure={handleMapsFailure}
            onUpgradeCampusPlace={handleUpgradeCampusPlace}
          />
          <CampusEmergencyWorkspace
            mapsApiAvailable={mapsApiAvailable}
            upgradeRegistrar={registerUpgradeFn}
          />
        </APIProvider>
      ) : (
        <CampusEmergencyWorkspace mapsApiAvailable={false} />
      )}
    </>
  );
}
