import React from 'react';
import { Check, Loader2, Printer, Send, X } from 'lucide-react';
import { ShiftReportResponse } from '../types/contract';
import { calcPaybackDays, formatKgs } from '../utils/format';

interface ReportModalProps {
  open: boolean;
  loading: boolean;
  report: ShiftReportResponse | null;
  sendingTg: boolean;
  tgSent: boolean;
  onClose: () => void;
  onSendTelegram: () => void;
}

/** Simple safe Markdown renderer for Executive Report headings, bullets, bold, inline code */
function renderMarkdownLines(md: string): React.ReactNode[] {
  const formatInline = (line: string) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((p, i) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return (
          <strong key={i} className="text-white font-semibold">
            {p.slice(2, -2)}
          </strong>
        );
      }
      if (p.startsWith('`') && p.endsWith('`')) {
        return (
          <code
            key={i}
            className="font-mono text-[11px] px-1 py-0.5 rounded bg-slate-800 text-emerald-300"
          >
            {p.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });
  };

  return md.split('\n').map((raw, idx) => {
    const line = raw.trim();
    if (!line) return <div key={idx} className="h-1.5" />;
    if (line.startsWith('## ')) {
      return (
        <h2 key={idx} className="text-base font-bold text-white mt-1 mb-1">
          {formatInline(line.slice(3))}
        </h2>
      );
    }
    if (line.startsWith('### ')) {
      return (
        <h3
          key={idx}
          className="text-xs font-bold uppercase tracking-wider text-emerald-300 mt-3 mb-1 border-b border-slate-800 pb-0.5"
        >
          {formatInline(line.slice(4))}
        </h3>
      );
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      return (
        <div key={idx} className="flex gap-2 text-xs text-slate-200 leading-relaxed pl-1">
          <span className="text-emerald-400">•</span>
          <span>{formatInline(line.slice(2))}</span>
        </div>
      );
    }
    if (/^\d+\.\s/.test(line)) {
      const m = line.match(/^(\d+\.)\s(.*)$/);
      return (
        <div key={idx} className="flex gap-2 text-xs text-slate-200 leading-relaxed pl-1">
          <span className="font-mono text-emerald-400 shrink-0">{m?.[1]}</span>
          <span>{formatInline(m?.[2] || line)}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="text-xs text-slate-300 leading-relaxed">
        {formatInline(line)}
      </p>
    );
  });
}

export const ReportModal: React.FC<ReportModalProps> = ({
  open,
  loading,
  report,
  sendingTg,
  tgSent,
  onClose,
  onSendTelegram,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div
        id="printable-report"
        className="w-full max-w-2xl cmd-panel rounded-xl border-emerald-500/40 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">
              Executive Shift Report — SiteTwin AI
            </h2>
            {report && (
              <div className="text-[10px] font-mono text-slate-400">
                {report.id} • {report.generated_at} • {report.provider} ({report.latency_ms}ms)
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            className="no-print p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto sc-scroll space-y-3 flex-1">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span>Генерация ИИ-отчета для владельца стройкомпании…</span>
            </div>
          ) : report ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                <div className="cmd-card rounded-lg p-2">
                  <div className="text-[9px] text-slate-400">КПД смены</div>
                  <div className="text-sm font-bold text-white">{report.kpi.efficiency_pct}%</div>
                </div>
                <div className="cmd-card rounded-lg p-2">
                  <div className="text-[9px] text-slate-400">Убыток простоя</div>
                  <div className="text-sm font-bold text-rose-300">
                    {formatKgs(report.kpi.downtime_loss_kgs)}
                  </div>
                </div>
                <div className="cmd-card rounded-lg p-2">
                  <div className="text-[9px] text-slate-400">Сэкономлено</div>
                  <div className="text-sm font-bold text-emerald-300">
                    {formatKgs(report.kpi.saved_today_kgs)}
                  </div>
                </div>
                <div className="cmd-card rounded-lg p-2">
                  <div className="text-[9px] text-slate-400">Окупаемость</div>
                  <div className="text-sm font-bold text-emerald-200">
                    ~{calcPaybackDays(report.kpi.saved_today_kgs)} дн
                  </div>
                </div>
              </div>

              <div className="cmd-card rounded-lg p-3.5 space-y-1">
                {renderMarkdownLines(report.summary_markdown)}
              </div>
            </>
          ) : (
            <div className="text-xs text-rose-300 py-8 text-center">
              Не удалось сформировать отчет.
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="no-print px-4 py-2.5 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            onClick={() => window.print()}
            disabled={!report || loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-100 disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" />
            Печать / PDF
          </button>
          <button
            onClick={onSendTelegram}
            disabled={!report || loading || sendingTg}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white disabled:opacity-40"
          >
            {tgSent ? <Check className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
            {sendingTg
              ? 'Отправка…'
              : tgSent
              ? 'Отправлено в Telegram'
              : 'В Telegram владельцу'}
          </button>
        </div>
      </div>
    </div>
  );
};
