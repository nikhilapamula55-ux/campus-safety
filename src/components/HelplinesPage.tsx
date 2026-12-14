import {ArrowRight, MapPin, PhoneCall, ShieldCheck} from 'lucide-react';

interface HelplinesPageProps {
  onNavigateSos: () => void;
}

const PUBLIC_HELPLINES = [
  {
    title: 'Emergency Ambulance (EMRI)',
    number: '108',
    availability: '24x7 Free Government Ambulance',
    whenToCall:
      'Critical illness, unconsciousness, chest pain, severe trauma, or urgent Nellore hospital transfer.',
    primary: true,
  },
  {
    title: 'National Emergency Response',
    number: '112',
    availability: '24x7 Unified Police, Fire & Medical',
    whenToCall:
      'Any life-threatening emergency, serious campus accident, fire hazard, or external emergency.',
    primary: false,
  },
  {
    title: 'Police Control Room',
    number: '100',
    availability: '24x7 Kovur / Nellore Police',
    whenToCall:
      'External security threat, road accident near campus highway gate, or urgent law enforcement help.',
    primary: false,
  },
  {
    title: 'Women Safety & Support Helpline',
    number: '181',
    availability: '24x7 Confidential Assistance',
    whenToCall:
      'Harassment, stalking, intimidation, or personal safety distress requiring immediate support.',
    primary: false,
  },
  {
    title: 'UGC Anti-Ragging Helpline',
    number: '1800-180-5522',
    availability: '24x7 Toll-Free Student Protection',
    whenToCall:
      'Any ragging, coercion, or non-violent/verbal intimidation inside hostels or campus blocks.',
    primary: false,
  },
  {
    title: 'Mental Health & Tele-MANAS',
    number: '14416',
    availability: '24x7 Free Counseling Support',
    whenToCall:
      'Acute panic attack, severe emotional distress, or personal crisis needing immediate calm support.',
    primary: false,
  },
];

const CAMPUS_RESPONSE_UNITS = [
  {
    unit: 'GIST Medical Dispensary & First-Aid Room',
    location: 'Admin Block Ground Floor · Front Entrance Roundabout',
    coverage: 'First aid, stretcher support, oxygen & vitals stabilization',
  },
  {
    unit: 'Main Gate Ambulance & Transport Bay',
    location: 'Main Gate Entrance · Kovur Campus Road',
    coverage: 'Immediate campus vehicle dispatch & 108 ambulance gate escort',
  },
  {
    unit: 'Campus Chief Proctor & Anti-Ragging Desk',
    location: 'Admin Wing · Student Welfare & Security Office',
    coverage: 'Non-violent de-escalation, hostel warden coordination & safety escort',
  },
];

export function HelplinesPage({onNavigateSos}: HelplinesPageProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Geethanjali Institute of Science and Technology · Kovur, Nellore, AP
            524137
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1 text-balance">
            Emergency Helplines &amp; Campus Support Desks
          </h1>
          <p className="text-sm sm:text-base text-slate-600 mt-1.5">
            Direct 1-tap dialing for ambulance, police, women safety, and student
            protection alongside on-campus medical &amp; security units.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateSos}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-colors self-start md:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Alert Campus Admin on Map</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {PUBLIC_HELPLINES.map((item) => (
          <div
            key={item.number}
            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
          >
            <div>
              <div className="text-xs font-medium text-slate-500">
                {item.availability}
              </div>
              <h2 className="text-base font-bold text-slate-900 mt-1">
                {item.title}
              </h2>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                {item.whenToCall}
              </p>
            </div>

            <a
              href={`tel:${item.number.replace(/[^0-9+]/g, '')}`}
              className={`w-full py-2.5 px-4 rounded-lg text-sm font-bold font-mono tabular-nums flex items-center justify-center gap-2 transition-colors ${
                item.primary
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900'
              }`}
            >
              <PhoneCall className="w-4 h-4 shrink-0" />
              <span>Call {item.number}</span>
            </a>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck className="w-5 h-5 text-red-600 shrink-0" />
          <h2 className="text-lg font-bold text-slate-900">
            On-Campus Response Units (GIST Kovur)
          </h2>
        </div>

        <div className="divide-y divide-slate-200">
          {CAMPUS_RESPONSE_UNITS.map((desk) => (
            <div
              key={desk.unit}
              className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <h3 className="text-sm font-bold text-slate-900">{desk.unit}</h3>
                <p className="text-xs text-slate-600 mt-0.5">{desk.coverage}</p>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 shrink-0">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{desk.location}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
