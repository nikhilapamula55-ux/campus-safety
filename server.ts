import crypto from 'crypto';
import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI} from '@google/genai';
import type {Request, Response} from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type EmergencyCategory = 'medical' | 'ambulance' | 'accident' | 'safety';
type IncidentStatus =
  | 'alerted'
  | 'dispatched'
  | 'en_route'
  | 'on_scene'
  | 'resolved'
  | 'false_alarm'
  | 'cancelled';

type MisuseAction =
  | 'warning_logged'
  | 'device_restricted_24h'
  | 'escalated_proctor';

interface LatLngPoint {
  lat: number;
  lng: number;
}

interface MisuseFlagInfo {
  reason: string;
  action: MisuseAction;
  flaggedAt: string;
  note?: string;
}

interface MisuseRestrictionRecord {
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

type EnrolledMemberRole = 'student' | 'staff';

interface EnrolledMemberRecord {
  id: string;
  rollNumber: string;
  fullName: string;
  phone: string;
  role: EnrolledMemberRole;
  department: string;
  batchOrDesignation?: string;
  trustedDeviceIds: string[];
  memberPassToken: string;
  enrolledAt: string;
}

interface EmergencyIncidentRecord {
  id: string;
  category: EmergencyCategory;
  status: IncidentStatus;
  assignedUnit: string;
  dispatchOriginId?: 'medical-bay' | 'main-gate';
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

const VALID_CATEGORIES = new Set<EmergencyCategory>([
  'medical',
  'ambulance',
  'accident',
  'safety',
]);

const VALID_STATUSES = new Set<IncidentStatus>([
  'alerted',
  'dispatched',
  'en_route',
  'on_scene',
  'resolved',
  'false_alarm',
  'cancelled',
]);

const VALID_MISUSE_ACTIONS = new Set<MisuseAction>([
  'warning_logged',
  'device_restricted_24h',
  'escalated_proctor',
]);

const DATA_DIR = path.resolve(__dirname, '.data');
const PHOTOS_DIR = path.resolve(DATA_DIR, 'photos');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const DATA_FILE = path.join(DATA_DIR, 'incidents.json');
const RESTRICTIONS_FILE = path.join(DATA_DIR, 'misuse-restrictions.json');
const ENROLLED_MEMBERS_FILE = path.join(DATA_DIR, 'enrolled-members.json');
const ROSTER_SEEDED_FLAG = path.join(DATA_DIR, 'roster-seeded.flag');
const CAMPUS_CACHE_FILE = path.join(DATA_DIR, 'campus-cache.json');
const CAMPUS_CACHE_TTL_MS = 29 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_PHOTO_BYTES = 650 * 1024;
const INCIDENT_ID_REGEX = /^GIST-[A-Z0-9-]+$/;
const PHOTO_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
const GIST_QUERY =
  'Geethanjali Institute of Science and Technology, Kovur, Nellore, Andhra Pradesh, India';

interface StoredAdminAuth {
  salt: string;
  hash: string;
  createdAt: string;
}

const adminSessions = new Map<string, number>();

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, {recursive: true});
  }
}

function getEnvAdminPasscode(): string {
  return (process.env.GIST_ADMIN_PASSCODE ?? '').trim();
}

function loadClaimedAdminAuth(): StoredAdminAuth | null {
  try {
    if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredAdminAuth;
    if (!parsed?.salt || !parsed?.hash) return null;
    return parsed;
  } catch {
    return null;
  }
}

function hashPasscode(passcode: string, saltHex?: string): {salt: string; hash: string} {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return {salt, hash: derived};
}

function constantTimeEqualsHex(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length || aBuf.length === 0) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function verifyAdminPasscode(passcode: string): boolean {
  const envPasscode = getEnvAdminPasscode();
  if (envPasscode) {
    const aDigest = crypto.createHash('sha256').update(passcode).digest();
    const bDigest = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(aDigest, bDigest);
  }
  const claimed = loadClaimedAdminAuth();
  if (!claimed) return false;
  const candidate = hashPasscode(passcode, claimed.salt);
  return constantTimeEqualsHex(candidate.hash, claimed.hash);
}

function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminPasscode()) || Boolean(loadClaimedAdminAuth());
}

function createAdminSessionToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return token;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+([A-Za-z0-9._-]+)$/i);
  return match ? match[1] : null;
}

function isTokenValid(token: string | null): boolean {
  if (!token) return false;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdminSession(
  req: Request,
  res: Response,
  message = 'Admin authorization required for this action.'
): boolean {
  const token = extractBearerToken(req);
  if (!isTokenValid(token)) {
    res.status(401).json({
      error: message,
    });
    return false;
  }
  return true;
}

function saveIncidentPhoto(
  incidentId: string,
  dataUrl: unknown
): {photoUrl: string; photoCapturedAt: string} | null {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return null;
  if (!INCIDENT_ID_REGEX.test(incidentId)) {
    throw new Error('Invalid incident ID for photo storage.');
  }
  const match = dataUrl.trim().match(PHOTO_DATA_URL_REGEX);
  if (!match) {
    throw new Error('Invalid scene photo format. Only JPEG, PNG, or WebP images are supported.');
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const base64Payload = match[2];
  const buffer = Buffer.from(base64Payload, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
    throw new Error('Scene photo exceeds maximum 650 KB limit.');
  }

  ensureDir(PHOTOS_DIR);
  const filePath = path.resolve(PHOTOS_DIR, `${incidentId}.${ext}`);
  if (!filePath.startsWith(PHOTOS_DIR + path.sep)) {
    throw new Error('Invalid photo storage path.');
  }
  fs.writeFileSync(filePath, buffer);
  return {
    photoUrl: `/api/incidents/${incidentId}/photo`,
    photoCapturedAt: new Date().toISOString(),
  };
}

function resolveIncidentPhotoFile(
  incidentId: string
): {filePath: string; contentType: string} | null {
  if (!INCIDENT_ID_REGEX.test(incidentId)) return null;
  const candidates: Array<{ext: string; contentType: string}> = [
    {ext: 'jpg', contentType: 'image/jpeg'},
    {ext: 'png', contentType: 'image/png'},
    {ext: 'webp', contentType: 'image/webp'},
  ];
  for (const item of candidates) {
    const resolved = path.resolve(PHOTOS_DIR, `${incidentId}.${item.ext}`);
    if (resolved.startsWith(PHOTOS_DIR + path.sep) && fs.existsSync(resolved)) {
      return {filePath: resolved, contentType: item.contentType};
    }
  }
  return null;
}

function deleteIncidentPhoto(incidentId: string): void {
  if (!INCIDENT_ID_REGEX.test(incidentId)) return;
  for (const ext of ['jpg', 'png', 'webp']) {
    const resolved = path.resolve(PHOTOS_DIR, `${incidentId}.${ext}`);
    if (resolved.startsWith(PHOTOS_DIR + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup error
      }
    }
  }
}

interface CachedCampusPlace {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  center: LatLngPoint;
  resolutionSource: 'google_places' | 'google_geocoding' | 'gemini_grounding';
  cachedAt: string;
}

function loadCampusCache(): CachedCampusPlace | null {
  try {
    if (!fs.existsSync(CAMPUS_CACHE_FILE)) return null;
    const raw = fs.readFileSync(CAMPUS_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as CachedCampusPlace;
    if (
      !parsed?.center ||
      !Number.isFinite(parsed.center.lat) ||
      !Number.isFinite(parsed.center.lng)
    ) {
      return null;
    }
    const age = Date.now() - new Date(parsed.cachedAt).getTime();
    if (!Number.isFinite(age) || age > CAMPUS_CACHE_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCampusCache(entry: CachedCampusPlace): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    fs.writeFileSync(CAMPUS_CACHE_FILE, JSON.stringify(entry, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to cache campus coordinates:', err);
  }
}

async function resolveCampusLocation(): Promise<CachedCampusPlace> {
  const cached = loadCampusCache();
  if (cached) return cached;

  const mapsKey =
    process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;

  if (mapsKey) {
    try {
      const placesRes = await fetch(
        'https://places.googleapis.com/v1/places:searchText',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': mapsKey,
            'X-Goog-FieldMask':
              'places.id,places.displayName,places.formattedAddress,places.location',
          },
          body: JSON.stringify({
            textQuery: GIST_QUERY,
            regionCode: 'IN',
            languageCode: 'en',
            maxResultCount: 1,
          }),
        }
      );

      if (placesRes.ok) {
        const data = (await placesRes.json()) as {
          places?: Array<{
            id?: string;
            displayName?: {text?: string};
            formattedAddress?: string;
            location?: {latitude?: number; longitude?: number};
          }>;
        };
        const match = data.places?.[0];
        if (
          match?.location &&
          typeof match.location.latitude === 'number' &&
          typeof match.location.longitude === 'number'
        ) {
          const result: CachedCampusPlace = {
            placeId: match.id ?? '',
            displayName:
              match.displayName?.text ??
              'Geethanjali Institute of Science and Technology',
            formattedAddress:
              match.formattedAddress ??
              '3rd Mile, Nellore-Bombay Highway, Gangavaram (V), Kovur (M), Nellore, Andhra Pradesh 524137',
            center: {
              lat: Number(match.location.latitude.toFixed(6)),
              lng: Number(match.location.longitude.toFixed(6)),
            },
            resolutionSource: 'google_places',
            cachedAt: new Date().toISOString(),
          };
          saveCampusCache(result);
          return result;
        }
      }
    } catch (err) {
      console.warn('Server Places text search unavailable, trying next:', err);
    }

    try {
      const geoUrl = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      geoUrl.searchParams.set('address', GIST_QUERY);
      geoUrl.searchParams.set('region', 'in');
      geoUrl.searchParams.set('key', mapsKey);

      const geoRes = await fetch(geoUrl.toString());
      if (geoRes.ok) {
        const geoData = (await geoRes.json()) as {
          status?: string;
          results?: Array<{
            place_id?: string;
            formatted_address?: string;
            geometry?: {location?: {lat?: number; lng?: number}};
          }>;
        };
        const first = geoData.results?.[0];
        const loc = first?.geometry?.location;
        if (
          geoData.status === 'OK' &&
          loc &&
          typeof loc.lat === 'number' &&
          typeof loc.lng === 'number'
        ) {
          const result: CachedCampusPlace = {
            placeId: first?.place_id ?? '',
            displayName: 'Geethanjali Institute of Science and Technology',
            formattedAddress:
              first?.formatted_address ??
              'Kovur, Nellore, Andhra Pradesh, India',
            center: {
              lat: Number(loc.lat.toFixed(6)),
              lng: Number(loc.lng.toFixed(6)),
            },
            resolutionSource: 'google_geocoding',
            cachedAt: new Date().toISOString(),
          };
          saveCampusCache(result);
          return result;
        }
      }
    } catch (err) {
      console.warn('Server Geocoding unavailable, trying Gemini grounding:', err);
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    throw new Error(
      'Unable to resolve campus coordinates: no Google Maps or Gemini grounding key configured.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const groundingResponse = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents:
      'Look up the verified geographic latitude and longitude coordinates and full campus address for Geethanjali Institute of Science and Technology (GIST), Gangavaram, Kovur Mandal, SPSR Nellore District, Andhra Pradesh, India. Reply strictly with JSON only: {"displayName":"Geethanjali Institute of Science and Technology","formattedAddress":"...","lat":number,"lng":number}',
    config: {
      tools: [{googleSearch: {}}],
    },
  });

  const rawText = groundingResponse.text ?? '';
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Could not parse campus coordinates from search grounding.');
  }

  const parsed = JSON.parse(jsonMatch[0]) as {
    displayName?: string;
    formattedAddress?: string;
    lat?: unknown;
    lng?: unknown;
  };

  const lat = Number(parsed.lat);
  const lng = Number(parsed.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    throw new Error('Invalid campus coordinate numbers returned by grounding.');
  }

  const result: CachedCampusPlace = {
    placeId: 'gist-kovur-grounded',
    displayName:
      sanitizeText(parsed.displayName, 120) ||
      'Geethanjali Institute of Science and Technology',
    formattedAddress:
      sanitizeText(parsed.formattedAddress, 220) ||
      'Gangavaram, Kovur, Nellore, Andhra Pradesh, India',
    center: {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    },
    resolutionSource: 'gemini_grounding',
    cachedAt: new Date().toISOString(),
  };
  saveCampusCache(result);
  return result;
}

function loadIncidents(): EmergencyIncidentRecord[] {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    if (!fs.existsSync(DATA_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Failed to read incidents store:', err);
    return [];
  }
}

function saveIncidents(items: EmergencyIncidentRecord[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(items, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist incidents store:', err);
  }
}

let incidents: EmergencyIncidentRecord[] = loadIncidents();

function loadRestrictions(): MisuseRestrictionRecord[] {
  try {
    if (!fs.existsSync(RESTRICTIONS_FILE)) return [];
    const raw = fs.readFileSync(RESTRICTIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Failed to read misuse restrictions store:', err);
    return [];
  }
}

function saveRestrictions(items: MisuseRestrictionRecord[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    fs.writeFileSync(RESTRICTIONS_FILE, JSON.stringify(items, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist misuse restrictions store:', err);
  }
}

let misuseRestrictions: MisuseRestrictionRecord[] = loadRestrictions();

const DEFAULT_INITIAL_ENROLLED_STUDENTS: Array<{
  rollNumber: string;
  fullName: string;
  phone: string;
  role: EnrolledMemberRole;
  department: string;
  batchOrDesignation: string;
}> = [
  {
    rollNumber: '22491A0501',
    fullName: 'Aarav Reddy',
    phone: '9849011001',
    role: 'student',
    department: 'CSE',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0502',
    fullName: 'Priya Sharma',
    phone: '9849011002',
    role: 'student',
    department: 'CSE',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0503',
    fullName: 'Karthik Varma',
    phone: '9849011003',
    role: 'student',
    department: 'ECE',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0504',
    fullName: 'Sneha Nair',
    phone: '9849011004',
    role: 'student',
    department: 'ECE',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0505',
    fullName: 'Rohan Naidu',
    phone: '9849011005',
    role: 'student',
    department: 'EEE',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0506',
    fullName: 'DivyaSri Chowdary',
    phone: '9849011006',
    role: 'student',
    department: 'AI&DS',
    batchOrDesignation: '2027',
  },
  {
    rollNumber: '22491A0507',
    fullName: 'Sai Kiran Goud',
    phone: '9849011007',
    role: 'student',
    department: 'MECH',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0508',
    fullName: 'Ananya Teja',
    phone: '9849011008',
    role: 'student',
    department: 'CIVIL',
    batchOrDesignation: '2027',
  },
  {
    rollNumber: '22491A0509',
    fullName: 'Vikram Aditya',
    phone: '9849011009',
    role: 'student',
    department: 'IT',
    batchOrDesignation: '2026',
  },
  {
    rollNumber: '22491A0510',
    fullName: 'Harika Devi',
    phone: '9849011010',
    role: 'student',
    department: 'CSM',
    batchOrDesignation: '2027',
  },
];

function createMemberPassToken(): string {
  return crypto.randomBytes(12).toString('hex');
}

function createInitialEnrolledSeed(): EnrolledMemberRecord[] {
  const nowIso = new Date().toISOString();
  return DEFAULT_INITIAL_ENROLLED_STUDENTS.map((item, idx) => ({
    id: `ENR-SEED-${String(idx + 1).padStart(2, '0')}`,
    rollNumber: item.rollNumber,
    fullName: item.fullName,
    phone: item.phone,
    role: item.role,
    department: item.department,
    batchOrDesignation: item.batchOrDesignation,
    trustedDeviceIds: [],
    memberPassToken: createMemberPassToken(),
    enrolledAt: nowIso,
  }));
}

function markRosterSeeded(): void {
  try {
    ensureDir(DATA_DIR);
    fs.writeFileSync(ROSTER_SEEDED_FLAG, new Date().toISOString(), 'utf8');
  } catch (err) {
    console.error('Failed to write roster seed marker:', err);
  }
}

function loadEnrolledMembers(): EnrolledMemberRecord[] {
  try {
    const fileExists = fs.existsSync(ENROLLED_MEMBERS_FILE);
    const alreadySeeded = fs.existsSync(ROSTER_SEEDED_FLAG);
    let normalized: EnrolledMemberRecord[] = [];
    let upgraded = false;

    if (fileExists) {
      const raw = fs.readFileSync(ENROLLED_MEMBERS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        normalized = parsed.map((m) => {
          const hasTokens =
            Array.isArray(m.trustedDeviceIds) &&
            typeof m.memberPassToken === 'string' &&
            m.memberPassToken.length > 0;
          if (!hasTokens) upgraded = true;
          return {
            ...m,
            trustedDeviceIds: Array.isArray(m.trustedDeviceIds)
              ? m.trustedDeviceIds
              : [],
            memberPassToken:
              typeof m.memberPassToken === 'string' && m.memberPassToken
                ? m.memberPassToken
                : createMemberPassToken(),
          };
        });
      }
    }

    if (!alreadySeeded) {
      const existingRolls = new Set(
        normalized.map((m) => String(m.rollNumber ?? '').trim().toUpperCase())
      );
      const initialSeeds = createInitialEnrolledSeed().filter(
        (seed) => !existingRolls.has(seed.rollNumber.toUpperCase())
      );
      if (initialSeeds.length > 0) {
        normalized = [...normalized, ...initialSeeds];
        upgraded = true;
      }
      markRosterSeeded();
    }

    if (upgraded || !fileExists) {
      saveEnrolledMembers(normalized);
    }
    return normalized;
  } catch (err) {
    console.error('Failed to read enrolled members store:', err);
    return [];
  }
}

function saveEnrolledMembers(items: EnrolledMemberRecord[]): void {
  try {
    ensureDir(DATA_DIR);
    fs.writeFileSync(
      ENROLLED_MEMBERS_FILE,
      JSON.stringify(items, null, 2),
      'utf8'
    );
  } catch (err) {
    console.error('Failed to persist enrolled members store:', err);
  }
}

let enrolledMembers: EnrolledMemberRecord[] = loadEnrolledMembers();

function normalizeRollNumber(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, '').toUpperCase().slice(0, 32);
}

function normalizePhoneDigits(value: unknown): string {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

function findEnrolledMember(
  rollNumber: string,
  phone: string
): EnrolledMemberRecord | undefined {
  const normRoll = normalizeRollNumber(rollNumber);
  const normPhone = normalizePhoneDigits(phone);
  if (!normRoll || normPhone.length < 10) return undefined;
  return enrolledMembers.find(
    (m) =>
      normalizeRollNumber(m.rollNumber) === normRoll &&
      normalizePhoneDigits(m.phone) === normPhone
  );
}

function findEnrolledMemberByDeviceId(
  deviceId?: string
): EnrolledMemberRecord | undefined {
  if (!deviceId) return undefined;
  const clean = deviceId.trim();
  if (!clean) return undefined;
  return enrolledMembers.find((m) => m.trustedDeviceIds.includes(clean));
}

function bindDeviceToEnrolledMember(
  memberId: string,
  deviceId: string
): EnrolledMemberRecord | undefined {
  const cleanDevice = deviceId.trim().slice(0, 64);
  if (!cleanDevice) return undefined;
  let changed = false;
  let targetRecord: EnrolledMemberRecord | undefined;

  enrolledMembers = enrolledMembers.map((m) => {
    const filteredOther = m.trustedDeviceIds.filter((d) => d !== cleanDevice);
    if (m.id === memberId) {
      if (!m.trustedDeviceIds.includes(cleanDevice)) {
        changed = true;
      }
      targetRecord = {
        ...m,
        trustedDeviceIds: [...filteredOther, cleanDevice].slice(-5),
      };
      return targetRecord;
    }
    if (filteredOther.length !== m.trustedDeviceIds.length) {
      changed = true;
      return {...m, trustedDeviceIds: filteredOther};
    }
    return m;
  });

  if (changed) {
    saveEnrolledMembers(enrolledMembers);
    broadcastEvent('enrollment_updated', {
      enrolledCount: enrolledMembers.length,
    });
  }
  return targetRecord;
}

function toPublicDetectedMember(record: EnrolledMemberRecord) {
  return {
    id: record.id,
    rollNumber: record.rollNumber,
    fullName: record.fullName,
    role: record.role,
    department: record.department,
    ...(record.batchOrDesignation
      ? {batchOrDesignation: record.batchOrDesignation}
      : {}),
  };
}

function findActiveRestriction(
  deviceId?: string,
  reporterPhone?: string
): MisuseRestrictionRecord | undefined {
  const now = Date.now();
  const normInputPhone = reporterPhone ? normalizePhoneDigits(reporterPhone) : '';
  return misuseRestrictions.find((r) => {
    if (!r.active) return false;
    const until = new Date(r.restrictedUntil).getTime();
    if (!Number.isFinite(until) || until <= now) return false;
    const matchesDevice =
      Boolean(deviceId) && Boolean(r.deviceId) && r.deviceId === deviceId;
    const normRestPhone = r.reporterPhone
      ? normalizePhoneDigits(r.reporterPhone)
      : '';
    const matchesPhone =
      Boolean(normInputPhone) &&
      Boolean(normRestPhone) &&
      normRestPhone === normInputPhone;
    return matchesDevice || matchesPhone;
  });
}

const sseClients = new Set<Response>();

function broadcastEvent(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function redactAlertSignal(record: EmergencyIncidentRecord) {
  return {
    id: record.id,
    category: record.category,
    status: record.status,
    premiseName: record.premiseName,
    floorRoom: record.floorRoom,
    createdAt: record.createdAt,
  };
}

function redactIncidentForSse(record: EmergencyIncidentRecord) {
  return {
    id: record.id,
    category: record.category,
    status: record.status,
    assignedUnit: record.assignedUnit,
    dispatchOriginId: record.dispatchOriginId,
    premiseId: record.premiseId,
    premiseName: record.premiseName,
    floorRoom: record.floorRoom,
    location: record.location,
    responderLocation: record.responderLocation,
    routeProgressPct: record.routeProgressPct,
    distanceRemainingMeters: record.distanceRemainingMeters,
    etaMinutes: record.etaMinutes,
    responderNote: record.responderNote,
    cancelReason: record.cancelReason,
    cancelledAt: record.cancelledAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    acknowledgedAt: record.acknowledgedAt,
    dispatchedAt: record.dispatchedAt,
    enRouteAt: record.enRouteAt,
    onSceneAt: record.onSceneAt,
    resolvedAt: record.resolvedAt,
  };
}

function redactRestrictionPublic(record: MisuseRestrictionRecord) {
  return {
    id: record.id,
    deviceId: record.deviceId,
    reason: record.reason,
    action: record.action,
    incidentId: record.incidentId,
    restrictedUntil: record.restrictedUntil,
    createdAt: record.createdAt,
    active: record.active,
  };
}

function parseLatLng(value: unknown): LatLngPoint | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const obj = value as {lat?: unknown; lng?: unknown};
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  return {lat, lng};
}

function generateIncidentId(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `GIST-${hh}${mm}-${rand}`;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({limit: '2mb'}));

  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    const configured = isAdminConfigured();
    res.json({
      configured,
      requiresSetup: !configured,
      authenticated: isTokenValid(token),
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    if (isAdminConfigured()) {
      res.status(409).json({
        error: 'Admin passcode is already configured. Please unlock using your passcode.',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({
        error: 'Admin passcode must be between 4 and 64 characters.',
      });
      return;
    }
    try {
      ensureDir(DATA_DIR);
      const {salt, hash} = hashPasscode(passcode);
      const record: StoredAdminAuth = {
        salt,
        hash,
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
      });
      const token = createAdminSessionToken();
      res.status(201).json({token, mode: 'claimed'});
    } catch {
      res.status(409).json({
        error: 'Admin passcode was already initialized. Please unlock with your passcode.',
      });
    }
  });

  app.post('/api/admin/login', (req, res) => {
    if (!isAdminConfigured()) {
      res.status(409).json({
        error: 'Admin passcode has not been set yet. Complete first-run setup.',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyAdminPasscode(passcode)) {
      res.status(401).json({error: 'Incorrect Admin passcode.'});
      return;
    }
    const token = createAdminSessionToken();
    res.json({token});
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      adminSessions.delete(token);
    }
    res.json({ok: true});
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      activeCount: incidents.filter(
        (i) =>
          i.status !== 'resolved' &&
          i.status !== 'false_alarm' &&
          i.status !== 'cancelled'
      ).length,
      mapsConfigured: Boolean(
        process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY
      ),
    });
  });

  app.get('/api/campus-location', async (_req, res) => {
    try {
      const campusPlace = await resolveCampusLocation();
      res.json({campusPlace});
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to resolve Geethanjali Institute campus coordinates.';
      res.status(502).json({error: message});
    }
  });

  app.get('/api/misuse-restrictions', (req, res) => {
    const isAdmin = isTokenValid(extractBearerToken(req));
    const sorted = [...misuseRestrictions].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (isAdmin) {
      res.json({restrictions: sorted});
      return;
    }
    const deviceId = sanitizeText(req.query.deviceId, 64);
    const own = deviceId
      ? sorted
          .filter((r) => r.deviceId === deviceId)
          .map(redactRestrictionPublic)
      : [];
    res.json({restrictions: own});
  });

  app.get('/api/device-status', (req, res) => {
    const deviceId = sanitizeText(req.query.deviceId, 64);
    const active = findActiveRestriction(deviceId || undefined);
    res.json({
      restricted: Boolean(active),
      restriction: active ? redactRestrictionPublic(active) : null,
    });
  });

  app.post('/api/misuse-restrictions/:id/lift', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to unblock restricted users.'
      )
    ) {
      return;
    }
    const {id} = req.params;
    const target = misuseRestrictions.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({error: 'Restriction record not found.'});
      return;
    }

    const liftedRecords: MisuseRestrictionRecord[] = [];
    misuseRestrictions = misuseRestrictions.map((r) => {
      const isTarget = r.id === id;
      const sameDevice =
        Boolean(target.deviceId) && r.deviceId === target.deviceId;
      const samePhone =
        Boolean(target.reporterPhone) &&
        r.reporterPhone === target.reporterPhone;
      if (isTarget || (r.active && (sameDevice || samePhone))) {
        const updatedRecord: MisuseRestrictionRecord = {
          ...r,
          active: false,
        };
        liftedRecords.push(updatedRecord);
        return updatedRecord;
      }
      return r;
    });

    saveRestrictions(misuseRestrictions);
    for (const rec of liftedRecords) {
      broadcastEvent('restriction_updated', redactRestrictionPublic(rec));
    }
    const primaryUpdated =
      liftedRecords.find((r) => r.id === id) ?? {...target, active: false};
    res.json({
      restriction: primaryUpdated,
      liftedIds: liftedRecords.map((r) => r.id),
    });
  });

  // Public count-only summary (zero PII exposed) so SOS portal knows if roster is populated
  app.get('/api/enrollment/summary', (_req, res) => {
    res.json({enrolledCount: enrolledMembers.length});
  });

  // Public automatic device recognition check: only returns member summary if deviceId is already bound to an enrolled GIST student/staff
  app.get('/api/enrollment/detect', (req, res) => {
    const deviceId = sanitizeText(req.query.deviceId, 64);
    const matched = findEnrolledMemberByDeviceId(deviceId);
    res.json({
      detected: Boolean(matched),
      enrolledCount: enrolledMembers.length,
      member: matched ? toPublicDetectedMember(matched) : null,
    });
  });

  // One-time student/staff device binding via Admin-enrolled Roll No. + Registered Mobile (so they never re-enter them again)
  app.post('/api/enrollment/verify-device', (req, res) => {
    const rollNumber = normalizeRollNumber(req.body?.rollNumber);
    const phoneInput = sanitizeText(req.body?.phone ?? req.body?.reporterPhone, 30);
    const deviceId = sanitizeText(req.body?.deviceId, 64);

    if (enrolledMembers.length === 0) {
      res.status(403).json({
        error:
          'No students or staff are enrolled in the GIST roster yet. Admin must enroll campus members first.',
      });
      return;
    }
    if (!deviceId) {
      res.status(400).json({error: 'Campus device identifier is required.'});
      return;
    }
    if (!rollNumber || normalizePhoneDigits(phoneInput).length < 10) {
      res.status(400).json({
        error:
          'Enter your enrolled Roll Number / Employee ID and 10-digit registered mobile number.',
      });
      return;
    }

    const matched = findEnrolledMember(rollNumber, phoneInput);
    if (!matched) {
      res.status(403).json({
        error:
          'Not found in GIST Enrolled Roster. Outsiders or graduated/removed IDs cannot access campus SOS.',
      });
      return;
    }

    const bound = bindDeviceToEnrolledMember(matched.id, deviceId) ?? matched;
    res.json({
      detected: true,
      enrolledCount: enrolledMembers.length,
      member: toPublicDetectedMember(bound),
    });
  });

  // One-tap device activation via Admin-issued Campus Enrollment Pass link (?gistPass=...)
  app.post('/api/enrollment/redeem-pass', (req, res) => {
    const passToken = sanitizeText(req.body?.passToken, 64);
    const deviceId = sanitizeText(req.body?.deviceId, 64);
    if (!passToken || !deviceId) {
      res.status(400).json({error: 'Valid enrollment pass and device ID are required.'});
      return;
    }
    const matched = enrolledMembers.find(
      (m) => m.memberPassToken === passToken
    );
    if (!matched) {
      res.status(403).json({
        error:
          'Enrollment pass is invalid or the student has graduated / been removed from the GIST roster.',
      });
      return;
    }
    const bound = bindDeviceToEnrolledMember(matched.id, deviceId) ?? matched;
    res.json({
      detected: true,
      enrolledCount: enrolledMembers.length,
      member: toPublicDetectedMember(bound),
    });
  });

  // Unlink the current browser/device from any previously detected enrolled member
  app.post('/api/enrollment/unlink-device', (req, res) => {
    const deviceId = sanitizeText(req.body?.deviceId, 64);
    if (!deviceId) {
      res.json({ok: true});
      return;
    }
    let changed = false;
    enrolledMembers = enrolledMembers.map((m) => {
      if (!m.trustedDeviceIds.includes(deviceId)) return m;
      changed = true;
      return {
        ...m,
        trustedDeviceIds: m.trustedDeviceIds.filter((d) => d !== deviceId),
      };
    });
    if (changed) {
      saveEnrolledMembers(enrolledMembers);
      broadcastEvent('enrollment_updated', {
        enrolledCount: enrolledMembers.length,
      });
    }
    res.json({ok: true});
  });

  // Admin-only full enrolled roster read
  app.get('/api/enrollment', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to view enrolled GIST students and staff.'
      )
    ) {
      return;
    }
    const sorted = [...enrolledMembers].sort(
      (a, b) =>
        new Date(b.enrolledAt).getTime() - new Date(a.enrolledAt).getTime()
    );
    res.json({members: sorted, enrolledCount: sorted.length});
  });

  // Admin-only enroll single member or bulk roster list
  app.post('/api/enrollment', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to enroll GIST students or staff.'
      )
    ) {
      return;
    }

    const body = req.body ?? {};
    const rawList: Array<Record<string, unknown>> = Array.isArray(body.members)
      ? body.members
      : [body];

    const isBulk = Array.isArray(body.members);
    if (rawList.length === 0) {
      res.status(400).json({error: 'No student or staff records provided.'});
      return;
    }
    if (rawList.length > 500) {
      res.status(400).json({error: 'Maximum 500 members per bulk import.'});
      return;
    }

    const added: EnrolledMemberRecord[] = [];
    const skipped: Array<{rollNumber: string; reason: string}> = [];
    const existingRolls = new Set(
      enrolledMembers.map((m) => normalizeRollNumber(m.rollNumber))
    );

    for (const raw of rawList) {
      const rollNumber = normalizeRollNumber(raw?.rollNumber);
      const fullName = sanitizeText(raw?.fullName, 80);
      const phone = normalizePhoneDigits(raw?.phone);
      const role: EnrolledMemberRole =
        raw?.role === 'staff' ? 'staff' : 'student';
      const department = sanitizeText(raw?.department, 60) || 'General';
      const batchOrDesignation = sanitizeText(raw?.batchOrDesignation, 50);

      if (rollNumber.length < 2) {
        if (!isBulk) {
          res.status(400).json({
            error: 'Enter a valid Roll Number / Employee ID (at least 2 characters).',
          });
          return;
        }
        skipped.push({
          rollNumber: rollNumber || '(blank)',
          reason: 'Invalid Roll Number / ID',
        });
        continue;
      }

      if (fullName.length < 2) {
        if (!isBulk) {
          res.status(400).json({
            error: 'Enter the full name of the student or staff member.',
          });
          return;
        }
        skipped.push({rollNumber, reason: 'Missing full name'});
        continue;
      }

      if (phone.length < 10) {
        if (!isBulk) {
          res.status(400).json({
            error: 'Enter a valid 10-digit registered mobile number.',
          });
          return;
        }
        skipped.push({rollNumber, reason: 'Invalid 10-digit mobile number'});
        continue;
      }

      if (existingRolls.has(rollNumber)) {
        if (!isBulk) {
          res.status(409).json({
            error: `Roll Number / ID ${rollNumber} is already enrolled.`,
          });
          return;
        }
        skipped.push({rollNumber, reason: 'Already enrolled'});
        continue;
      }

      existingRolls.add(rollNumber);
      const record: EnrolledMemberRecord = {
        id: `ENR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        rollNumber,
        fullName,
        phone,
        role,
        department,
        ...(batchOrDesignation ? {batchOrDesignation} : {}),
        trustedDeviceIds: [],
        memberPassToken: createMemberPassToken(),
        enrolledAt: new Date().toISOString(),
      };
      added.push(record);
    }

    if (added.length > 0) {
      enrolledMembers = [...added, ...enrolledMembers];
      saveEnrolledMembers(enrolledMembers);
      broadcastEvent('enrollment_updated', {
        enrolledCount: enrolledMembers.length,
      });
    }

    res.status(added.length > 0 ? 201 : 200).json({
      added,
      skipped,
      enrolledCount: enrolledMembers.length,
    });
  });

  // Admin-only bind or unbind a campus device to an enrolled student/staff
  app.post('/api/enrollment/:id/pair-device', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to pair or unlink student devices.'
      )
    ) {
      return;
    }
    const {id} = req.params;
    const action = req.body?.action === 'unlink_all' ? 'unlink_all' : 'pair';
    const target = enrolledMembers.find((m) => m.id === id);
    if (!target) {
      res.status(404).json({error: 'Enrolled member not found.'});
      return;
    }

    if (action === 'unlink_all') {
      enrolledMembers = enrolledMembers.map((m) =>
        m.id === id ? {...m, trustedDeviceIds: []} : m
      );
      saveEnrolledMembers(enrolledMembers);
      broadcastEvent('enrollment_updated', {
        enrolledCount: enrolledMembers.length,
      });
      res.json({
        member: {...target, trustedDeviceIds: []},
        enrolledCount: enrolledMembers.length,
      });
      return;
    }

    const deviceId = sanitizeText(req.body?.deviceId, 64);
    if (!deviceId) {
      res.status(400).json({error: 'Campus device ID is required to pair.'});
      return;
    }
    const bound = bindDeviceToEnrolledMember(id, deviceId) ?? target;
    res.json({member: bound, enrolledCount: enrolledMembers.length});
  });

  // Admin-only delete graduated student or departed staff member
  app.delete('/api/enrollment/:id', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to remove graduated students or former staff.'
      )
    ) {
      return;
    }
    const {id} = req.params;
    const exists = enrolledMembers.some((m) => m.id === id);
    if (!exists) {
      res.status(404).json({error: 'Enrolled member not found.'});
      return;
    }
    enrolledMembers = enrolledMembers.filter((m) => m.id !== id);
    saveEnrolledMembers(enrolledMembers);
    broadcastEvent('enrollment_updated', {
      enrolledCount: enrolledMembers.length,
    });
    res.json({deletedId: id, enrolledCount: enrolledMembers.length});
  });

  // Admin-only bulk delete (e.g., graduated batch)
  app.delete('/api/enrollment', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to remove enrolled members.'
      )
    ) {
      return;
    }
    const batch = sanitizeText(req.query.batch, 50).toLowerCase();
    const idsParam = sanitizeText(req.query.ids, 2000);
    const idSet = idsParam
      ? new Set(
          idsParam
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
        )
      : null;

    if (!batch && (!idSet || idSet.size === 0)) {
      res.status(400).json({error: 'Specify batch or member IDs to delete.'});
      return;
    }

    const deletedIds: string[] = [];
    enrolledMembers = enrolledMembers.filter((m) => {
      const matchBatch =
        Boolean(batch) &&
        (m.batchOrDesignation ?? '').toLowerCase() === batch;
      const matchIds = Boolean(idSet && idSet.has(m.id));
      if (matchBatch || matchIds) {
        deletedIds.push(m.id);
        return false;
      }
      return true;
    });

    if (deletedIds.length > 0) {
      saveEnrolledMembers(enrolledMembers);
      broadcastEvent('enrollment_updated', {
        enrolledCount: enrolledMembers.length,
      });
    }

    res.json({deletedIds, enrolledCount: enrolledMembers.length});
  });

  app.get('/api/incidents', (req, res) => {
    const isAdmin = isTokenValid(extractBearerToken(req));
    const sorted = [...incidents].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const alertSignals = sorted
      .filter((i) => i.status === 'alerted')
      .map(redactAlertSignal);

    if (isAdmin) {
      res.json({incidents: sorted, alertSignals});
      return;
    }

    const deviceId = sanitizeText(req.query.deviceId, 64);
    const ownIncidents = deviceId
      ? sorted.filter((item) => item.deviceId === deviceId)
      : [];
    res.json({incidents: ownIncidents, alertSignals});
  });

  app.get('/api/incidents/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ok: true})}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.post('/api/incidents', (req, res) => {
    const body = req.body ?? {};
    const category = body.category as EmergencyCategory;
    if (!VALID_CATEGORIES.has(category)) {
      res.status(400).json({error: 'Invalid emergency category.'});
      return;
    }

    const parsedLocation = parseLatLng(body.location);
    if (!parsedLocation) {
      res.status(400).json({error: 'Valid campus coordinates are required.'});
      return;
    }

    const premiseId = sanitizeText(body.premiseId, 64) || 'custom-pin';
    const premiseName =
      sanitizeText(body.premiseName, 120) || 'Geethanjali Institute Campus';
    const floorRoom = sanitizeText(body.floorRoom, 100);
    const rollNumberInput = normalizeRollNumber(body.rollNumber);
    const reporterPhoneInput = sanitizeText(body.reporterPhone, 30);
    const normalizedPhone = normalizePhoneDigits(reporterPhoneInput);
    const deviceId = sanitizeText(body.deviceId, 64) || undefined;
    const notes = sanitizeText(body.notes, 400);

    // Enforce GIST Enrollment Roster: auto-detect trusted enrolled device OR verify one-time Roll No. + Mobile
    if (enrolledMembers.length === 0) {
      res.status(403).json({
        error:
          'No students or staff are enrolled in the GIST roster yet. Admin must enroll campus members in Admin Dispatch before SOS requests are accepted.',
      });
      return;
    }

    let matchedMember = findEnrolledMemberByDeviceId(deviceId);

    if (!matchedMember) {
      if (!rollNumberInput || normalizedPhone.length < 10) {
        res.status(403).json({
          error:
            'This device is not yet recognized in the GIST Enrolled Roster. Verify once with your enrolled Roll Number and registered mobile number (outsiders are blocked).',
        });
        return;
      }

      matchedMember = findEnrolledMember(rollNumberInput, reporterPhoneInput);
      if (!matchedMember) {
        res.status(403).json({
          error:
            'SOS request rejected: You are not listed in the active GIST Enrolled Roster. Outsiders or graduated/removed students cannot trigger campus SOS (call 108/112 for public emergencies).',
        });
        return;
      }

      // Bind device permanently on first valid verification so they are auto-detected next time
      if (deviceId) {
        matchedMember =
          bindDeviceToEnrolledMember(matchedMember.id, deviceId) ??
          matchedMember;
      }
    }

    const reporterName = matchedMember.fullName;
    const reporterPhone = matchedMember.phone;

    // Check active Admin misuse restriction on device or enrolled phone
    const activeRestriction = findActiveRestriction(deviceId, reporterPhone);
    if (activeRestriction) {
      res.status(403).json({
        error:
          'SOS submission from this account or device is temporarily restricted due to prior prank or false-alarm misuse. Contact the GIST Chief Proctor Office, or call 108/112 directly for a real emergency.',
        restriction: activeRestriction,
      });
      return;
    }

    // Prevent rapid button-mashing spam from the same device (>= 2 open alerts in 3 minutes)
    if (deviceId) {
      const threeMinsAgo = Date.now() - 3 * 60 * 1000;
      const recentActiveSameDevice = incidents.filter(
        (item) =>
          item.deviceId === deviceId &&
          item.status !== 'resolved' &&
          item.status !== 'false_alarm' &&
          item.status !== 'cancelled' &&
          new Date(item.createdAt).getTime() >= threeMinsAgo
      );
      if (recentActiveSameDevice.length >= 2) {
        res.status(429).json({
          error:
            'Repeated SOS triggers detected from this device within 3 minutes. Your previous alert is already active with Admin Dispatch—please wait or call 108/112 directly.',
        });
        return;
      }
    }

    const sourceRaw = body.locationSource;
    const locationSource =
      sourceRaw === 'gps' || sourceRaw === 'map_pin' ? sourceRaw : 'campus_block';

    const gpsAccuracyMeters =
      typeof body.gpsAccuracyMeters === 'number' &&
      Number.isFinite(body.gpsAccuracyMeters)
        ? Math.round(body.gpsAccuracyMeters)
        : undefined;

    const newId = generateIncidentId();
    let photoMeta: {photoUrl: string; photoCapturedAt: string} | null = null;
    if (body.capturedPhotoDataUrl) {
      try {
        photoMeta = saveIncidentPhoto(newId, body.capturedPhotoDataUrl);
      } catch (err: unknown) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid captured photo.',
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const record: EmergencyIncidentRecord = {
      id: newId,
      category,
      status: 'alerted',
      assignedUnit: 'Unassigned',
      premiseId,
      premiseName,
      floorRoom,
      location: parsedLocation,
      locationSource,
      ...(gpsAccuracyMeters !== undefined ? {gpsAccuracyMeters} : {}),
      rollNumber: matchedMember.rollNumber,
      memberRole: matchedMember.role,
      department: matchedMember.department,
      reporterName,
      reporterPhone,
      ...(deviceId ? {deviceId} : {}),
      notes,
      responderNote: '',
      ...(photoMeta ?? {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextList = [record, ...incidents];
    const trimmed = nextList.slice(150);
    for (const oldItem of trimmed) {
      deleteIncidentPhoto(oldItem.id);
    }
    incidents = nextList.slice(0, 150);
    saveIncidents(incidents);
    broadcastEvent('incident_created', redactAlertSignal(record));

    res.status(201).json({incident: record});
  });

  app.get('/api/incidents/:id/photo', (req, res) => {
    const {id} = req.params;
    const isAdmin = isTokenValid(extractBearerToken(req));
    const callerDeviceId = sanitizeText(
      req.headers['x-device-id'] ?? req.query.deviceId,
      64
    );
    const targetIncident = incidents.find((item) => item.id === id);
    const matchesOwnerDevice =
      Boolean(targetIncident?.deviceId) &&
      Boolean(callerDeviceId) &&
      targetIncident?.deviceId === callerDeviceId;

    if (!isAdmin && !matchesOwnerDevice) {
      res.status(401).json({
        error: 'Admin sign-in or originating device verification required to view photo.',
      });
      return;
    }

    const found = resolveIncidentPhotoFile(id);
    if (!found) {
      res.status(404).json({error: 'Incident photo not found.'});
      return;
    }
    res.setHeader('Content-Type', found.contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(found.filePath);
  });

  app.delete('/api/incidents/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const {id} = req.params;
    if (!INCIDENT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'Invalid incident ID.'});
      return;
    }
    const exists = incidents.some((item) => item.id === id);
    if (!exists) {
      res.status(404).json({error: 'Incident record not found.'});
      return;
    }
    incidents = incidents.filter((item) => item.id !== id);
    saveIncidents(incidents);
    deleteIncidentPhoto(id);
    broadcastEvent('incident_deleted', {id});
    res.json({deletedId: id});
  });

  app.post('/api/incidents/:id/cancel', (req, res) => {
    const {id} = req.params;
    const index = incidents.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({error: 'Emergency incident not found.'});
      return;
    }

    const existing = incidents[index];
    if (existing.status === 'cancelled') {
      res.json({incident: existing});
      return;
    }
    if (
      existing.status === 'on_scene' ||
      existing.status === 'resolved' ||
      existing.status === 'false_alarm'
    ) {
      res.status(409).json({
        error:
          existing.status === 'on_scene'
            ? 'Responders have already arrived on scene. Please speak directly with the team.'
            : 'This emergency alert is already closed.',
      });
      return;
    }

    const body = req.body ?? {};
    const callerDeviceId = sanitizeText(body.deviceId, 64);
    if (existing.deviceId && callerDeviceId !== existing.deviceId) {
      res.status(403).json({
        error: 'Only the originating device can cancel this SOS request.',
      });
      return;
    }

    const reason =
      sanitizeText(body.reason, 160) ||
      'Issue resolved before caretakers arrived';
    const nowIso = new Date().toISOString();

    const updated: EmergencyIncidentRecord = {
      ...existing,
      status: 'cancelled',
      cancelReason: reason,
      cancelledAt: nowIso,
      responderNote: existing.responderNote
        ? `${existing.responderNote} | Cancelled by victim: ${reason}`
        : `Cancelled by victim: ${reason}`,
      updatedAt: nowIso,
    };

    incidents[index] = updated;
    saveIncidents(incidents);
    broadcastEvent('incident_updated', redactIncidentForSse(updated));
    res.json({incident: updated});
  });

  app.delete('/api/incidents', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const scopeRaw = typeof req.query.scope === 'string' ? req.query.scope : 'archived';
    const scope =
      scopeRaw === 'resolved' ||
      scopeRaw === 'false_alarm' ||
      scopeRaw === 'cancelled' ||
      scopeRaw === 'archived' ||
      scopeRaw === 'all'
        ? scopeRaw
        : 'archived';

    const toDelete = incidents.filter((item) => {
      if (scope === 'resolved') return item.status === 'resolved';
      if (scope === 'false_alarm') return item.status === 'false_alarm';
      if (scope === 'cancelled') return item.status === 'cancelled';
      if (scope === 'archived') {
        return (
          item.status === 'resolved' ||
          item.status === 'false_alarm' ||
          item.status === 'cancelled'
        );
      }
      return true;
    });

    const deletedIds = toDelete.map((item) => item.id);
    if (deletedIds.length > 0) {
      const deletedSet = new Set(deletedIds);
      incidents = incidents.filter((item) => !deletedSet.has(item.id));
      saveIncidents(incidents);
      for (const delId of deletedIds) {
        deleteIncidentPhoto(delId);
      }
      broadcastEvent('history_cleared', {deletedIds});
    }

    res.json({deletedIds, remainingCount: incidents.length});
  });

  app.patch('/api/incidents/:id', (req, res) => {
    if (
      !requireAdminSession(
        req,
        res,
        'Admin sign-in is required to dispatch units or change emergency status.'
      )
    ) {
      return;
    }
    const {id} = req.params;
    const index = incidents.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({error: 'Incident not found.'});
      return;
    }

    const existing = incidents[index];
    const body = req.body ?? {};
    const nextStatus = body.status as IncidentStatus | undefined;

    if (nextStatus !== undefined && !VALID_STATUSES.has(nextStatus)) {
      res.status(400).json({error: 'Invalid incident status.'});
      return;
    }

    const nowIso = new Date().toISOString();
    const parsedResponderLocation = parseLatLng(body.responderLocation);

    const dispatchOriginId =
      body.dispatchOriginId === 'medical-bay' ||
      body.dispatchOriginId === 'main-gate'
        ? body.dispatchOriginId
        : existing.dispatchOriginId;

    const routeProgressPct =
      typeof body.routeProgressPct === 'number' &&
      Number.isFinite(body.routeProgressPct)
        ? Math.max(0, Math.min(100, Math.round(body.routeProgressPct)))
        : existing.routeProgressPct;

    const distanceRemainingMeters =
      typeof body.distanceRemainingMeters === 'number' &&
      Number.isFinite(body.distanceRemainingMeters)
        ? Math.max(0, Math.round(body.distanceRemainingMeters))
        : existing.distanceRemainingMeters;

    const etaMinutes =
      typeof body.etaMinutes === 'number' && Number.isFinite(body.etaMinutes)
        ? Math.max(0, Math.round(body.etaMinutes))
        : existing.etaMinutes;

    const finalStatus = nextStatus ?? existing.status;

    const misuseActionRaw = body.misuseAction as MisuseAction | undefined;
    const misuseAction: MisuseAction =
      misuseActionRaw && VALID_MISUSE_ACTIONS.has(misuseActionRaw)
        ? misuseActionRaw
        : 'warning_logged';
    const misuseReason =
      sanitizeText(body.misuseReason, 120) || 'Prank / Joke Trigger';

    let nextMisuseFlag = existing.misuseFlag;
    if (finalStatus === 'false_alarm') {
      nextMisuseFlag = {
        reason: misuseReason,
        action: misuseAction,
        flaggedAt: nowIso,
        note: sanitizeText(body.responderNote, 400) || undefined,
      };
    }

    const updated: EmergencyIncidentRecord = {
      ...existing,
      status: finalStatus,
      assignedUnit:
        finalStatus === 'false_alarm' && existing.assignedUnit === 'Unassigned'
          ? 'Security & Chief Proctor Team'
          : body.assignedUnit !== undefined
            ? sanitizeText(body.assignedUnit, 80) || existing.assignedUnit
            : existing.assignedUnit,
      dispatchOriginId,
      responderLocation:
        finalStatus === 'on_scene'
          ? existing.location
          : parsedResponderLocation ?? existing.responderLocation,
      routeProgressPct:
        finalStatus === 'on_scene' || finalStatus === 'resolved'
          ? 100
          : routeProgressPct,
      distanceRemainingMeters:
        finalStatus === 'on_scene' || finalStatus === 'resolved'
          ? 0
          : distanceRemainingMeters,
      etaMinutes:
        finalStatus === 'on_scene' || finalStatus === 'resolved'
          ? 0
          : etaMinutes,
      responderNote:
        body.responderNote !== undefined
          ? sanitizeText(body.responderNote, 400)
          : existing.responderNote,
      misuseFlag: nextMisuseFlag,
      flaggedFalseAlarmAt:
        finalStatus === 'false_alarm'
          ? existing.flaggedFalseAlarmAt ?? nowIso
          : existing.flaggedFalseAlarmAt,
      updatedAt: nowIso,
      acknowledgedAt:
        existing.acknowledgedAt ??
        (nextStatus && nextStatus !== 'alerted' ? nowIso : undefined),
      dispatchedAt:
        existing.dispatchedAt ??
        (nextStatus === 'dispatched' ? nowIso : undefined),
      enRouteAt:
        existing.enRouteAt ?? (nextStatus === 'en_route' ? nowIso : undefined),
      onSceneAt:
        existing.onSceneAt ?? (nextStatus === 'on_scene' ? nowIso : undefined),
      resolvedAt:
        nextStatus === 'resolved' ? nowIso : existing.resolvedAt,
    };

    if (
      finalStatus === 'false_alarm' &&
      (misuseAction === 'device_restricted_24h' ||
        misuseAction === 'escalated_proctor') &&
      (existing.deviceId || existing.reporterPhone)
    ) {
      const restrictedUntil = new Date(
        Date.now() + 24 * 60 * 60 * 1000
      ).toISOString();
      const restrictionRecord: MisuseRestrictionRecord = {
        id: `RST-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        ...(existing.deviceId ? {deviceId: existing.deviceId} : {}),
        ...(existing.reporterPhone
          ? {reporterPhone: existing.reporterPhone}
          : {}),
        reason: misuseReason,
        action: misuseAction,
        incidentId: existing.id,
        restrictedUntil,
        createdAt: nowIso,
        active: true,
      };
      misuseRestrictions = [restrictionRecord, ...misuseRestrictions].slice(
        0,
        100
      );
      saveRestrictions(misuseRestrictions);
      broadcastEvent(
        'restriction_updated',
        redactRestrictionPublic(restrictionRecord)
      );
    }

    incidents[index] = updated;
    saveIncidents(incidents);
    broadcastEvent('incident_updated', redactIncidentForSse(updated));

    res.json({incident: updated});
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `GIST Care & Response server listening on http://localhost:${PORT}`
    );
  });
}

void startServer();
