import React from 'react';
import { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  subtitleMono?: boolean;
  icon: LucideIcon;
  trend?: {
    value: string;
    isPositive?: boolean;
  };
  variant?: 'default' | 'danger' | 'warning' | 'success';
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  subtitleMono = false,
  icon: Icon,
  trend,
  variant = 'default',
}) => {
  const getIconColor = () => {
    switch (variant) {
      case 'danger':
        return 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30';
      case 'warning':
        return 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30';
      case 'success':
        return 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30';
      default:
        return 'text-fintech-accent dark:text-blue-400 bg-slate-50 dark:bg-blue-500/10 border-slate-200 dark:border-blue-500/25';
    }
  };

  return (
    <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm transition-colors hover:border-slate-300 dark:hover:border-slate-700">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fintech-muted">{title}</p>
          <h3 className="font-mono text-2xl font-bold text-fintech-text mt-1.5 tracking-tight tabular-nums">{value}</h3>
          {subtitle && (
            <p className={`text-xs text-fintech-muted mt-1.5 truncate ${subtitleMono ? 'font-mono tabular-nums text-[11px]' : ''}`} title={subtitle}>
              {subtitle}
            </p>
          )}
          {trend && (
            <div className="flex items-center gap-1.5 mt-2">
              <span className={`font-mono text-xs font-semibold ${trend.isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {trend.value}
              </span>
              <span className="text-[11px] text-fintech-muted">vs last period</span>
            </div>
          )}
        </div>
        <div className={`p-2.5 rounded-xl border shrink-0 ${getIconColor()}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
};
