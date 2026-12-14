import {useState} from 'react';
import {
  AlertTriangle,
  Ambulance,
  ArrowRight,
  HeartPulse,
  PhoneCall,
  ShieldAlert,
} from 'lucide-react';
import {EMERGENCY_CATEGORY_META} from '../types/emergency';
import type {EmergencyCategory} from '../types/emergency';

interface FirstAidPageProps {
  onNavigateSos: () => void;
}

const CATEGORIES: EmergencyCategory[] = [
  'medical',
  'ambulance',
  'accident',
  'safety',
];

const DO_NOT_LIST: Record<EmergencyCategory, string[]> = {
  medical: [
    'Do not crowd around the person; keep space clear for breathing and medical staff.',
    'Do not give water, tea, or tablets if the person is dizzy, vomiting, or unconscious.',
  ],
  ambulance: [
    'Do not move someone with suspected head, neck, or spinal injury unless in immediate danger.',
    'Do not delay calling 108 if the person is unresponsive or having severe chest pain.',
  ],
  accident: [
    'Do not touch an electrical accident victim until the main lab or corridor power switch is off.',
    'Do not apply toothpaste, ink, or ice directly to thermal or chemical burns.',
  ],
  safety: [
    'Do not confront an aggressive person alone; move immediately to a staffed faculty or security area.',
    'Do not leave the affected student isolated until Admin or Proctor staff arrive on scene.',
  ],
};

export function FirstAidPage({onNavigateSos}: FirstAidPageProps) {
  const [selectedCategory, setSelectedCategory] =
    useState<EmergencyCategory>('medical');

  const activeMeta = EMERGENCY_CATEGORY_META[selectedCategory];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Geethanjali Institute of Science and Technology · Kovur, Nellore
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mt-1 text-balance">
            Immediate First Aid &amp; Campus Care Protocols
          </h1>
          <p className="text-sm sm:text-base text-slate-600 mt-1.5">
            Step-by-step actions to stabilize a person safely while the campus
            medical team or ambulance is on the way.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateSos}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-colors self-start md:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Send Emergency SOS</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {CATEGORIES.map((key) => {
          const info = EMERGENCY_CATEGORY_META[key];
          const active = selectedCategory === key;
          const Icon =
            key === 'medical'
              ? HeartPulse
              : key === 'ambulance'
                ? Ambulance
                : key === 'accident'
                  ? AlertTriangle
                  : ShieldAlert;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedCategory(key)}
              className={`text-left p-4 rounded-xl border transition-colors flex items-start gap-3 ${
                active
                  ? 'border-red-600 bg-white shadow-sm'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Icon
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  active ? 'text-red-600' : 'text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">
                  {info.label}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 leading-snug">
                  {info.description}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <p className="text-xs font-medium text-slate-500">
                Recommended Immediate Steps
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                {activeMeta.label}
              </h2>
            </div>
            <span className="text-xs font-semibold text-slate-600">
              Default Unit: {activeMeta.defaultUnit}
            </span>
          </div>

          <ol className="divide-y divide-slate-100 mt-2">
            {activeMeta.firstAidSteps.map((step, idx) => (
              <li key={idx} className="py-4 flex items-start gap-4">
                <span className="font-mono text-sm font-bold text-red-700 tabular-nums shrink-0 mt-0.5">
                  0{idx + 1}.
                </span>
                <p className="text-sm sm:text-base text-slate-800 leading-relaxed">
                  {step}
                </p>
              </li>
            ))}
          </ol>
        </div>

        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-base font-bold text-slate-900">
              What to Avoid (Safety Precautions)
            </h3>
            <ul className="mt-3 space-y-3 text-sm text-slate-700">
              {DO_NOT_LIST[selectedCategory].map((item, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono text-xs font-bold text-amber-700 mt-0.5">
                    !
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-slate-900 text-white rounded-xl p-6 flex flex-col gap-4">
            <div>
              <h3 className="text-base font-bold">
                Need Urgent Hospital Transfer?
              </h3>
              <p className="text-sm text-slate-300 mt-1">
                If a person is unconscious, not breathing, or bleeding heavily,
                call 108 immediately in addition to alerting Campus Admin.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="tel:108"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-colors whitespace-nowrap"
              >
                <PhoneCall className="w-4 h-4" />
                Call 108 Ambulance
              </a>
              <button
                type="button"
                onClick={onNavigateSos}
                className="px-4 py-2.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 text-sm font-bold transition-colors whitespace-nowrap cursor-pointer"
              >
                Open SOS Location Alert
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
