import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, AlertCircle, CheckCircle2, Info, Inbox } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#253449]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[#718096]">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2.5 shrink-0">{action}</div>}
    </div>
  );
}

export function SurfaceCard({
  children,
  className = '',
  padding = 'p-5',
}: {
  children: React.ReactNode;
  className?: string;
  padding?: string;
}) {
  return (
    <div
      className={`bg-white rounded-xl border border-[#E7EDF2] shadow-[0_1px_3px_rgba(37,52,73,0.04)] ${padding} ${className}`}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'neutral' | 'mint' | 'blue' | 'warning' | 'critical';
  onClick?: () => void;
}) {
  const accentMap: Record<string, string> = {
    neutral: 'bg-[#F7F9FC] text-[#253449]',
    mint: 'bg-[#EAF7F1] text-[#1E6B57]',
    blue: 'bg-[#EDF5FC] text-[#1D557A]',
    warning: 'bg-[#FFF1D6] text-[#92400E]',
    critical: 'bg-[#FCE5E5] text-[#991B1B]',
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      onClick={onClick}
      onKeyDown={handleKeyDown}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`bg-white rounded-xl border border-[#E7EDF2] p-4 shadow-[0_1px_2px_rgba(37,52,73,0.03)] transition-all duration-150 ${
        onClick ? 'cursor-pointer hover:border-[#A8DCCB] hover:-translate-y-0.5' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#718096]">{label}</span>
        {tone !== 'neutral' && (
          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${accentMap[tone]}`}>
            {tone === 'critical'
              ? 'Attention'
              : tone === 'warning'
              ? 'Monitor'
              : tone === 'mint'
              ? 'Healthy'
              : 'Active'}
          </span>
        )}
      </div>
      <div className="mt-2 text-2xl font-bold text-[#253449] tabular-nums">{value}</div>
      {hint && <p className="mt-1 text-xs text-[#718096] truncate">{hint}</p>}
    </div>
  );
}

export function StatusTag({ status }: { status: string }) {
  const s = status.toLowerCase();
  let cls = 'bg-[#F1F5F9] text-[#475569]';
  if (
    ['verified', 'adequate', 'surplus', 'delivered', 'accepted', 'active', 'low risk', 'approved'].includes(s)
  ) {
    cls = 'bg-[#DDF3E6] text-[#166534]';
  } else if (
    ['low stock', 'pending', 'under review', 'medium risk', 'partially accepted', 'additional docs required', 'preparing', 'ready for dispatch', 'advisory'].includes(s)
  ) {
    cls = 'bg-[#FFF1D6] text-[#92400E]';
  } else if (['dispatched', 'in transit', 'submitted', 'info'].includes(s)) {
    cls = 'bg-[#EDF5FC] text-[#1D557A]';
  } else if (
    ['critical', 'critical risk', 'high risk', 'expired', 'rejected', 'cancelled', 'suspended', 'deactivated', 'flagged', 'missing', 'urgent'].includes(s)
  ) {
    cls = 'bg-[#FCE5E5] text-[#991B1B]';
  }

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium whitespace-nowrap ${cls}`}>
      {status}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const titleId = React.useId();
  const descId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-[#253449]/30 backdrop-blur-[2px]"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={subtitle ? descId : undefined}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 w-full ${maxWidth} max-h-[90vh] flex flex-col bg-white rounded-2xl border border-[#E7EDF2] shadow-xl overflow-hidden`}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E7EDF2]">
              <div>
                <h2 id={titleId} className="text-lg font-semibold text-[#253449]">{title}</h2>
                {subtitle && <p id={descId} className="text-xs text-[#718096] mt-0.5">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[#718096] hover:text-[#253449] hover:bg-[#F7F9FC] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-4 bg-[#F7F9FC]/60 rounded-xl border border-dashed border-[#D7E2EC]">
      <div className="w-11 h-11 rounded-xl bg-[#EDF5FC] text-[#1D557A] flex items-center justify-center mb-3">
        <Inbox className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-semibold text-[#253449]">{title}</h3>
      <p className="mt-1 text-xs text-[#718096] max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-11 bg-[#EDF5FC]/70 rounded-lg border border-[#E7EDF2]" />
      ))}
    </div>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: { id: string; title: string; tone: 'success' | 'error' | 'info' }[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div
      role="region"
      aria-label="Status notifications"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none"
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl border shadow-md bg-white ${
              t.tone === 'error'
                ? 'border-[#F5C2C2]'
                : t.tone === 'info'
                ? 'border-[#C9E5F5]'
                : 'border-[#A8DCCB]'
            }`}
          >
            {t.tone === 'error' ? (
              <AlertCircle aria-hidden="true" className="w-4 h-4 text-[#991B1B] shrink-0" />
            ) : t.tone === 'info' ? (
              <Info aria-hidden="true" className="w-4 h-4 text-[#1D557A] shrink-0" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="w-4 h-4 text-[#1E6B57] shrink-0" />
            )}
            <span className="text-sm text-[#253449] font-medium flex-1">{t.title}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-[#718096] hover:text-[#253449]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function Avatar({
  name,
  url,
  size = 'md',
}: {
  name: string;
  url?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failed, setFailed] = React.useState(false);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  const sizeClass =
    size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-16 h-16 text-lg' : 'w-9 h-9 text-xs';

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-[#E7EDF2] shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-full bg-[#EAF7F1] text-[#1E6B57] border border-[#A8DCCB]/70 font-semibold flex items-center justify-center shrink-0`}
    >
      {initials || 'MT'}
    </div>
  );
}

export const primaryBtnClass =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-[#1E6B57] text-white hover:bg-[#175746] active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0';

export const secondaryBtnClass =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-white text-[#253449] border border-[#E7EDF2] hover:bg-[#F7F9FC] hover:border-[#C9E5F5] active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0';

export const softMintBtnClass =
  'inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-[#EAF7F1] text-[#1E6B57] border border-[#A8DCCB]/60 hover:bg-[#DDF3E6] transition-all disabled:opacity-50 whitespace-nowrap shrink-0';

export const inputClass =
  'w-full px-3.5 py-2 rounded-lg text-sm bg-white text-[#253449] border border-[#E7EDF2] focus:outline-none focus:ring-2 focus:ring-[#A8DCCB] focus:border-[#1E6B57] transition-all placeholder:text-[#94A3B8]';
