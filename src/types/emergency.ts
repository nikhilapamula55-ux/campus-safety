export type EmergencyCategory =
  | 'medical'
  | 'ambulance'
  | 'accident'
  | 'safety';

export type IncidentStatus =
  | 'alerted'
  | 'dispatched'
  | 'en_route'
  | 'on_scene'
  | 'resolved'
  | 'false_alarm'
  | 'cancelled';

export const CANCEL_REASONS = [
  'Issue resolved before caretakers arrived',
  'Received medical / peer help nearby',
  'Situation is now safe & under control',
  'Triggered accidentally',
] as const;

export type MisuseReason =
  | 'Prank / Joke Trigger'
  | 'Repeated Button Pressing'
  | 'No Emergency Found On Scene'
  | 'Fake Call / Intentional Harassment';

export type MisuseAction =
  | 'warning_logged'
  | 'device_restricted_24h'
  | 'escalated_proctor';

export const MISUSE_REASONS: MisuseReason[] = [
  'Prank / Joke Trigger',
  'Repeated Button Pressing',
  'No Emergency Found On Scene',
  'Fake Call / Intentional Harassment',
];

export const MISUSE_ACTION_META: Record<
  MisuseAction,
  {label: string; description: string}
> = {
  warning_logged: {
    label: 'Log Warning Only',
    description: 'Closes alert as false alarm and records incident in Misuse Log.',
  },
  device_restricted_24h: {
    label: 'Restrict Device SOS (24h)',
    description: 'Blocks SOS triggers from this device for 24 hours.',
  },
  escalated_proctor: {
    label: 'Escalate to Chief Proctor + Restrict (24h)',
    description:
      'Locks device SOS for 24h and flags record for Chief Proctor disciplinary review.',
  },
};

export interface MisuseFlagInfo {
  reason: string;
  action: MisuseAction;
  flaggedAt: string;
  note?: string;
}

export interface MisuseRestrictionRecord {
  id: string;
  deviceId?: string;
  reporterPhone?: string;
  reason: string;
  action: MisuseAction;
  incidentId: string;
  restrictedUntil: string;
  createdAt: string;
  active: boolean;
}

export interface ResponseDepartment {
  id: string;
  name: string;
  group: 'Medical Care' | 'Security & Safety' | 'Campus Infrastructure & Hostels' | 'Support & Coordinated';
  focus: string;
}

export const RESPONSE_DEPARTMENTS: ResponseDepartment[] = [
  {
    id: 'nurse-dispensary',
    name: 'Emergency Nurse & Medical Dispensary',
    group: 'Medical Care',
    focus: 'Immediate first aid, vitals check, fever, fainting & stabilization',
  },
  {
    id: 'doctor-trauma',
    name: 'Doctor & Critical Trauma Team',
    group: 'Medical Care',
    focus: 'Severe illness, unconsciousness, breathing distress & critical care',
  },
  {
    id: 'campus-ambulance',
    name: 'Campus Ambulance & Paramedics',
    group: 'Medical Care',
    focus: 'Emergency stretcher extraction & rapid transfer / 108 handover',
  },
  {
    id: 'sports-physio',
    name: 'Sports & Physiotherapy Unit',
    group: 'Medical Care',
    focus: 'Sports ground injuries, fractures, sprains & heat exhaustion',
  },
  {
    id: 'security-proctor',
    name: 'Security & Chief Proctor Team',
    group: 'Security & Safety',
    focus: 'Violence prevention, harassment, ragging & non-violent de-escalation',
  },
  {
    id: 'women-safety',
    name: 'Women Safety & Anti-Ragging Cell',
    group: 'Security & Safety',
    focus: 'Personal safety protection, girls hostel escort & grievance response',
  },
  {
    id: 'lab-fire-safety',
    name: 'Lab, Electrical & Fire Safety Team',
    group: 'Campus Infrastructure & Hostels',
    focus: 'Chemical burns, electrical shock, workshop hazards & fire safety',
  },
  {
    id: 'hostel-warden',
    name: 'Hostel Warden & Night Response Team',
    group: 'Campus Infrastructure & Hostels',
    focus: 'Boys & Girls Hostel block access, floor guidance & night medical aid',
  },
  {
    id: 'counseling-wellness',
    name: 'Counseling & Mental Wellness Team',
    group: 'Support & Coordinated',
    focus: 'Panic attacks, acute emotional distress & confidential support',
  },
  {
    id: 'combined-medical-security',
    name: 'Combined Medical & Security',
    group: 'Support & Coordinated',
    focus: 'Coordinated trauma care, accident scene safety & crowd control',
  },
];

export type AssignedUnit = string;

export function getRecommendedUnit(
  category: EmergencyCategory,
  premiseId?: string
): AssignedUnit {
  if (category === 'ambulance') {
    return 'Campus Ambulance & Paramedics';
  }
  if (category === 'safety') {
    if (premiseId === 'girls-hostel') {
      return 'Women Safety & Anti-Ragging Cell';
    }
    return 'Security & Chief Proctor Team';
  }
  if (category === 'accident') {
    if (premiseId === 'labs-block' || premiseId === 'workshop') {
      return 'Lab, Electrical & Fire Safety Team';
    }
    if (premiseId === 'sports-canteen') {
      return 'Sports & Physiotherapy Unit';
    }
    return 'Combined Medical & Security';
  }
  if (premiseId === 'boys-hostel' || premiseId === 'girls-hostel') {
    return 'Hostel Warden & Night Response Team';
  }
  if (premiseId === 'sports-canteen') {
    return 'Sports & Physiotherapy Unit';
  }
  return 'Emergency Nurse & Medical Dispensary';
}

export type DispatchOriginId = 'medical-bay' | 'main-gate';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface AlertSignalSummary {
  id: string;
  category: EmergencyCategory;
  status: IncidentStatus;
  premiseName: string;
  floorRoom: string;
  createdAt: string;
}

export type EnrolledMemberRole = 'student' | 'staff';

export interface EnrolledMember {
  id: string;
  rollNumber: string;
  fullName: string;
  phone: string;
  role: EnrolledMemberRole;
  department: string;
  batchOrDesignation?: string;
  trustedDeviceIds?: string[];
  memberPassToken?: string;
  enrolledAt: string;
}

export interface DetectedEnrolledMember {
  id: string;
  rollNumber: string;
  fullName: string;
  role: EnrolledMemberRole;
  department: string;
  batchOrDesignation?: string;
}

export interface EmergencyIncident {
  id: string;
  category: EmergencyCategory;
  status: IncidentStatus;
  assignedUnit: AssignedUnit;
  dispatchOriginId?: DispatchOriginId;
  premiseId: string;
  premiseName: string;
  floorRoom: string;
  location: LatLngPoint;
  locationSource: 'gps' | 'map_pin' | 'campus_block';
  gpsAccuracyMeters?: number;
  responderLocation?: LatLngPoint;
  routeProgressPct?: number;
  distanceRemainingMeters?: number;
  etaMinutes?: number;
  rollNumber?: string;
  memberRole?: EnrolledMemberRole;
  department?: string;
  reporterName: string;
  reporterPhone: string;
  deviceId?: string;
  notes: string;
  responderNote: string;
  photoUrl?: string;
  photoCapturedAt?: string;
  misuseFlag?: MisuseFlagInfo;
  flaggedFalseAlarmAt?: string;
  cancelReason?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt?: string;
  dispatchedAt?: string;
  enRouteAt?: string;
  onSceneAt?: string;
  resolvedAt?: string;
}

export interface CampusPremise {
  id: string;
  name: string;
  zone: string;
  /** Relative meter offsets from the dynamically resolved campus center */
  northMeters: number;
  eastMeters: number;
  isMedicalBase?: boolean;
  landmarkImage?: string;
  landmarkCaption?: string;
}

export interface CampusPlaceInfo {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  center: LatLngPoint;
  resolutionSource?: 'google_places' | 'google_geocoding' | 'gemini_grounding';
}

export const CAMPUS_PREMISES: CampusPremise[] = [
  {
    id: 'medical-bay',
    name: 'Admin Block & Medical Dispensary',
    zone: 'Front Entrance Roundabout',
    northMeters: 0,
    eastMeters: 0,
    isMedicalBase: true,
    landmarkImage: '/assets/aistudio/web_img_1_17_3_2026_12_12_2_c6a30389.jpg',
    landmarkCaption: 'Main Entrance Plaza & Admin Block',
  },
  {
    id: 'main-gate',
    name: 'Main Gate & Ambulance Bay',
    zone: 'Campus Entrance',
    northMeters: -95,
    eastMeters: -40,
    isMedicalBase: true,
    landmarkImage: '/assets/aistudio/web_img_1_17_3_2026_12_12_2_c6a30389.jpg',
    landmarkCaption: 'Approach road to Main Entrance Roundabout',
  },
  {
    id: 'academic-block',
    name: 'Sarabhai Block (Main Academic Wing)',
    zone: 'Central Courtyard West',
    northMeters: 48,
    eastMeters: -25,
    landmarkImage: '/assets/aistudio/web_img_2_17_3_2026_12_12_2_f3309921.jpg',
    landmarkCaption: 'Central Academic Courtyard — Sarabhai & Nayudamma Wings',
  },
  {
    id: 'labs-block',
    name: 'Nayudamma Block & Engineering Labs',
    zone: 'Central Courtyard North-East',
    northMeters: 32,
    eastMeters: 68,
    landmarkImage: '/assets/aistudio/web_img_2_17_3_2026_12_12_2_f3309921.jpg',
    landmarkCaption: 'Central Academic Courtyard — Nayudamma Block Wing',
  },
  {
    id: 'workshop',
    name: 'Mechanical & Civil Workshops',
    zone: 'South-East Zone',
    northMeters: -38,
    eastMeters: 74,
  },
  {
    id: 'library-seminar',
    name: 'Central Library & Auditorium',
    zone: 'West Wing',
    northMeters: 24,
    eastMeters: -65,
  },
  {
    id: 'boys-hostel',
    name: 'Boys Hostel Premise',
    zone: 'North-East Residential',
    northMeters: 105,
    eastMeters: 85,
  },
  {
    id: 'girls-hostel',
    name: 'Girls Hostel Premise',
    zone: 'North-West Residential',
    northMeters: 98,
    eastMeters: -88,
  },
  {
    id: 'sports-canteen',
    name: 'Sports Ground & Canteen',
    zone: 'South-West Zone',
    northMeters: -62,
    eastMeters: -82,
  },
];

export const EMERGENCY_CATEGORY_META: Record<
  EmergencyCategory,
  {
    label: string;
    shortLabel: string;
    description: string;
    defaultUnit: AssignedUnit;
    firstAidSteps: string[];
  }
> = {
  medical: {
    label: 'Medical Emergency',
    shortLabel: 'Medical',
    description: 'Fainting, chest pain, breathing difficulty, fever, or sudden illness.',
    defaultUnit: 'Emergency Nurse & Medical Dispensary',
    firstAidSteps: [
      'Keep the person lying flat or in a comfortable seated position; loosen tight collars.',
      'Ensure fresh air circulation and keep crowds back so responders can reach quickly.',
      'If unconscious but breathing, place gently on their side in the recovery position.',
      'Do not give food or water if the person is drowsy, dizzy, or semi-conscious.',
    ],
  },
  ambulance: {
    label: 'Immediate Ambulance',
    shortLabel: 'Ambulance',
    description: 'Urgent hospital transfer needed for severe distress, trauma, or collapse.',
    defaultUnit: 'Campus Ambulance & Paramedics',
    firstAidSteps: [
      'Stay beside the person and keep airways clear while ambulance moves to your pin.',
      'If unresponsive and not breathing normally, begin chest compressions if trained.',
      'Assign one person near the block entrance to wave and guide the ambulance driver.',
      'Also dial 108 directly if external ICU transfer is immediately needed.',
    ],
  },
  accident: {
    label: 'Accident / Injury',
    shortLabel: 'Accident',
    description: 'Lab burn, electrical shock, sports fracture, fall, or road injury.',
    defaultUnit: 'Combined Medical & Security',
    firstAidSteps: [
      'Check surroundings for hazards (power switches, chemical spills, vehicles) before approaching.',
      'Apply firm, clean cloth pressure to active bleeding; do not remove embedded objects.',
      'For suspected neck, back, or bone fracture, keep the person still until medical staff arrive.',
      'For minor chemical or thermal burns, rinse gently with cool clean running water.',
    ],
  },
  safety: {
    label: 'Safety / Harassment Alert',
    shortLabel: 'Safety',
    description: 'Harassment, intimidation, ragging, or personal threat needing non-violent intervention.',
    defaultUnit: 'Security & Chief Proctor Team',
    firstAidSteps: [
      'Move immediately toward the nearest staffed classroom, faculty cabin, or security post.',
      'Stay in a well-lit public area with trusted peers or faculty until security arrives.',
      'Keep your phone accessible; Admin & Chief Proctor desk have received your exact location.',
      'Campus response follows strict de-escalation and student safety protection protocols.',
    ],
  },
};

export const STATUS_META: Record<
  IncidentStatus,
  {
    label: string;
    tone: 'red' | 'amber' | 'blue' | 'green' | 'slate';
  }
> = {
  alerted: {label: 'Alert Received by Admin', tone: 'red'},
  dispatched: {label: 'Responder Dispatched', tone: 'amber'},
  en_route: {label: 'En Route to Exact Location', tone: 'blue'},
  on_scene: {label: 'Team On Scene', tone: 'blue'},
  resolved: {label: 'Resolved', tone: 'green'},
  false_alarm: {label: 'Flagged Misuse / False Alarm', tone: 'amber'},
  cancelled: {label: 'Cancelled by Victim', tone: 'slate'},
};

/**
 * Offsets a LatLng point by relative meters inside the campus.
 * Used strictly relative to the dynamically fetched Google Maps Place center.
 */
export function offsetLatLngByMeters(
  origin: LatLngPoint,
  northMeters: number,
  eastMeters: number
): LatLngPoint {
  const earthRadius = 6378137;
  const dLat = (northMeters / earthRadius) * (180 / Math.PI);
  const dLng =
    (eastMeters / (earthRadius * Math.cos((Math.PI * origin.lat) / 180))) *
    (180 / Math.PI);
  return {
    lat: Number((origin.lat + dLat).toFixed(6)),
    lng: Number((origin.lng + dLng).toFixed(6)),
  };
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

export function getCompassBearing(from: LatLngPoint, to: LatLngPoint): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(to.lng - from.lng)) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) *
      Math.cos(toRad(to.lat)) *
      Math.cos(toRad(to.lng - from.lng));
  const brng = (toDeg(Math.atan2(y, x)) + 360) % 360;
  const dirs = [
    'North',
    'North-East',
    'East',
    'South-East',
    'South',
    'South-West',
    'West',
    'North-West',
  ];
  return dirs[Math.round(brng / 45) % 8];
}
