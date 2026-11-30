import React, { useId } from 'react';

interface ProgressRingProps {
  value: number; // 0..100
  size?: number;
  strokeWidth?: number;
  label?: string;
  sublabel?: string;
}

export const ProgressRing: React.FC<ProgressRingProps> = ({
  value,
  size = 132,
  strokeWidth = 10,
  label,
  sublabel,
}) => {
  const gradientId = useId();
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#818CF8" />
            <stop offset="50%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800/90"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white leading-none">
          {label ?? `${clamped}`}
        </span>
        {sublabel && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
};

interface TaskFocusRingProps {
  percentage: number;
  focusedMinutes: number;
  targetMinutes: number;
  status: 'none' | 'in_progress' | 'complete';
  accentColor?: string;
  size?: number;
}

export const TaskFocusRing: React.FC<TaskFocusRingProps> = ({
  percentage,
  focusedMinutes,
  targetMinutes,
  status,
  accentColor = '#6366F1',
  size = 40,
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    status === 'complete' ? '#10B981' : status === 'in_progress' ? accentColor : 'transparent';

  const ariaSummary =
    focusedMinutes > 0
      ? `Focus session progress: ${clamped}% (${focusedMinutes} of ${targetMinutes} minutes logged)`
      : `Focus session progress: 0% (${targetMinutes} minutes planned)`;

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaSummary}
      title={ariaSummary}
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800"
        />
        {clamped > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        )}
      </svg>
      <span
        className={`absolute inset-0 flex items-center justify-center text-[10px] font-mono font-bold tabular-nums leading-none ${
          status === 'complete'
            ? 'text-emerald-600 dark:text-emerald-400'
            : status === 'in_progress'
              ? 'text-slate-900 dark:text-white'
              : 'text-slate-400 dark:text-slate-500'
        }`}
      >
        {clamped}%
      </span>
    </div>
  );
};
