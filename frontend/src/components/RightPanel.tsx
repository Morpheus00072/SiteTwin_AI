import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Megaphone,
  Package,
  Send,
  UserX,
  Users,
} from 'lucide-react';
import { AlertItem, TelegramRules, WorldSnapshot } from '../types/contract';
import { calcPaybackDays, formatKgs } from '../utils/format';

interface RightPanelProps {
  snapshot: WorldSnapshot;
  onSelectWorker: (id: string) => void;
  onFocusAlert: (alert: AlertItem) => void;
  onResolveAlert: (alertId: string) => void;
  onDispatchForeman: (alertId: string) => void;
  onSendAlertTelegram: (alertId: string) => void;
  onUpdateTgRules: (next: TelegramRules) => void;
}

const DropdownSection: React.FC<{
  title: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, icon, badge, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="cmd-card rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-2 flex items-center justify-between gap-1.5 hover:bg-slate-800/60 transition-colors text-left"
      >
        <span className="text-[10.5px] font-semibold text-slate-200 flex items-center gap-1.5 min-w-0 truncate">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {badge}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
      {open && <div className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-800/80 space-y-1.5">{children}</div>}
    </section>
  );
};

export const RightPanel: React.FC<RightPanelProps> = ({
  snapshot,
  onSelectWorker,
  onFocusAlert,
  onResolveAlert,
  onDispatchForeman,
  onSendAlertTelegram,
  onUpdateTgRules,
}) => {
  const { finance, inventory, attendance, alerts, tg_rules, doors } = snapshot;
  const palletDiff = inventory.pallets.invoice - inventory.pallets.actual;
  const totalLoss = finance.downtime_loss_kgs + finance.theft_risk_kgs;
  const openAlerts = alerts.filter((a) => !a.resolved);
  const hasCritical = openAlerts.some((a) => a.severity === 'critical' || a.severity === 'high');
  const activeRuleCount = Object.values(tg_rules).filter(Boolean).length;

  const statusBadge = hasCritical
    ? { text: 'ТРЕВОГА', cls: 'bg-rose-500/20 border-rose-500 text-rose-200', dot: 'bg-rose-500 animate-pulse' }
    : openAlerts.length > 0
    ? { text: 'ВНИМАНИЕ', cls: 'bg-amber-500/20 border-amber-400 text-amber-200', dot: 'bg-amber-400' }
    : { text: 'НОРМА', cls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200', dot: 'bg-emerald-400' };

  const toggleRule = (key: keyof TelegramRules) => {
    onUpdateTgRules({ ...tg_rules, [key]: !tg_rules[key] });
  };

  return (
    <aside className="w-[270px] xl:w-[290px] shrink-0 cmd-panel border-y-0 border-r-0 flex flex-col h-full overflow-hidden z-10">
      <div className="flex-1 overflow-y-auto sc-scroll p-2 space-y-2">
        {/* Always Visible: Ultra-clean Status + 2 Money Cards */}
        <section className="cmd-card rounded-lg p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadge.cls}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dot}`} />
              {statusBadge.text}
            </span>
            <span className="text-[10.5px] font-mono font-bold text-slate-200">
              КПД <span className="text-emerald-300">{finance.shift_efficiency_pct}%</span>
            </span>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                finance.shift_efficiency_pct >= 70
                  ? 'bg-emerald-400'
                  : finance.shift_efficiency_pct >= 45
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
              }`}
              style={{ width: `${finance.shift_efficiency_pct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div
              className="rounded-md p-2 bg-slate-950/70 border border-rose-500/30"
              title={`Простой: ${formatKgs(finance.downtime_loss_kgs)} + недостача: ${formatKgs(finance.theft_risk_kgs)}`}
            >
              <div className="text-[9px] text-slate-400">Потери смены</div>
              <div className="text-[13px] font-bold font-mono text-rose-300 tabular-nums mt-0.5">
                {formatKgs(totalLoss)}
              </div>
            </div>
            <div className="rounded-md p-2 bg-emerald-500/10 border border-emerald-500/40">
              <div className="text-[9px] text-emerald-300/90">Экономия AI</div>
              <div className="text-[13px] font-bold font-mono text-emerald-200 tabular-nums mt-0.5">
                {formatKgs(finance.saved_today_kgs)}
              </div>
              <div className="text-[8.5px] text-emerald-300/75 font-mono">
                ROI ≈ {calcPaybackDays(finance.saved_today_kgs)} дн
              </div>
            </div>
          </div>
        </section>

        {/* OPEN by default: Incidents */}
        <DropdownSection
          title="Инциденты"
          icon={<AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
          defaultOpen={true}
          badge={
            <span
              className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                openAlerts.length > 0
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                  : 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
              }`}
            >
              {openAlerts.length}
            </span>
          }
        >
          <div className="space-y-1.5 max-h-[42vh] overflow-y-auto sc-scroll">
            {alerts.map((a) => {
              const border = a.resolved
                ? 'border-emerald-500/35 bg-emerald-950/15'
                : a.severity === 'critical'
                ? 'border-rose-500 bg-rose-950/30'
                : a.severity === 'high'
                ? 'border-rose-500/55 bg-slate-950/75'
                : 'border-amber-500/45 bg-slate-950/70';
              return (
                <div
                  key={a.id}
                  onClick={() => onFocusAlert(a)}
                  className={`rounded-md p-2 border text-[10px] space-y-1 cursor-pointer hover:brightness-110 transition ${border}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-semibold leading-tight truncate ${
                        a.resolved
                          ? 'text-emerald-300 line-through'
                          : a.severity === 'critical' || a.severity === 'high'
                          ? 'text-rose-200'
                          : 'text-amber-200'
                      }`}
                    >
                      {a.title}
                    </span>
                    <span className="text-[8.5px] font-mono px-1 rounded bg-slate-900 text-emerald-300 border border-slate-700 shrink-0">
                      {a.camera_id.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[9.5px] text-slate-300 leading-snug">{a.ai_summary}</p>
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    <span className="text-[8.5px] font-mono text-slate-500">{a.time}</span>
                    {a.resolved ? (
                      <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-400 font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Закрыто
                      </span>
                    ) : (
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => onDispatchForeman(a.id)}
                          className="p-1 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200"
                          title="Выслать Азамата"
                        >
                          <Megaphone className="w-2.5 h-2.5" />
                        </button>
                        <button
                          onClick={() => onSendAlertTelegram(a.id)}
                          className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 text-[9px] font-mono inline-flex items-center gap-0.5"
                          title="Фото с камеры в Telegram"
                        >
                          <Send className="w-2.5 h-2.5" />
                          TG
                        </button>
                        <button
                          onClick={() => onResolveAlert(a.id)}
                          className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-200 text-[9px]"
                          title="Отметить устраненным"
                        >
                          ✅
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </DropdownSection>

        {/* COLLAPSED by default: Warehouse Stock (summary right in header!) */}
        <DropdownSection
          title="Склад"
          icon={<Package className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
          defaultOpen={false}
          badge={
            <span className={`text-[9.5px] font-mono ${palletDiff > 0 ? 'text-rose-300' : 'text-emerald-400'}`}>
              {inventory.pallets.actual}/{inventory.pallets.invoice}
              {!doors.warehouse_door_open ? ' 🔒' : ''}
            </span>
          }
        >
          <div className="space-y-1.5 text-[10.5px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Газоблок (паллеты)</span>
              <span className="font-mono font-bold text-white tabular-nums">
                {inventory.pallets.actual}/{inventory.pallets.invoice}
                {palletDiff > 0 && (
                  <span className="ml-1 text-[9px] text-rose-300 bg-rose-500/20 px-1 rounded">−{palletDiff}</span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-800 pt-1">
              <span className="text-slate-300">Арматура (связки)</span>
              <span className="font-mono font-bold text-white tabular-nums">
                {inventory.rebar_bundles.actual}/{inventory.rebar_bundles.invoice}
              </span>
            </div>
            {(snapshot.custom_objects?.length ?? 0) > 0 && (
              <div className="border-t border-slate-800 pt-1 text-[9.5px] text-sky-300 font-mono">
                + {snapshot.custom_objects?.length} объект(ов) из AI-сканера
              </div>
            )}
          </div>
        </DropdownSection>

        {/* COLLAPSED by default: Attendance Table */}
        <DropdownSection
          title="Табель КПП"
          icon={<Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
          defaultOpen={false}
          badge={
            <span className="text-[9.5px] font-mono text-amber-300">
              {attendance.camera_count}/{attendance.payroll_count}
            </span>
          }
        >
          <table className="w-full text-left border-collapse text-[10px]">
            <tbody>
              {attendance.records.map((r) => {
                const isGhost = !r.present && r.id === 'nurlan';
                return (
                  <tr
                    key={r.id}
                    onClick={() => r.present && onSelectWorker(r.id)}
                    className={`border-b border-slate-800/70 last:border-0 ${
                      r.present ? 'hover:bg-slate-800/60 cursor-pointer' : 'bg-rose-950/25'
                    }`}
                  >
                    <td className="py-1 font-medium text-slate-100 flex items-center gap-1">
                      {isGhost && <UserX className="w-3 h-3 text-rose-400 shrink-0" />}
                      {r.name}
                    </td>
                    <td className="py-1 text-center font-mono text-[9.5px] text-slate-400">{r.actual}</td>
                    <td className="py-1 text-right font-mono text-[9px]">
                      {isGhost ? (
                        <span className="text-rose-300">Нет</span>
                      ) : r.late_min > 0 ? (
                        <span className={r.late_min >= 15 ? 'text-rose-300' : 'text-amber-300'}>+{r.late_min}м</span>
                      ) : (
                        <span className="text-emerald-400">OK</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DropdownSection>

        {/* COLLAPSED by default: Telegram Rules */}
        <DropdownSection
          title="Фильтры Telegram"
          icon={<Bell className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
          defaultOpen={false}
          badge={<span className="text-[9px] font-mono text-sky-300">{activeRuleCount}/4</span>}
        >
          <div className="grid grid-cols-2 gap-1 text-[9.5px]">
            {(
              [
                ['helmets', '🪖 Без каски'],
                ['theft', '🚨 Хищения'],
                ['idle_phone', '📱 Телефон'],
                ['cv_events', '🎥 CV-видео'],
              ] as Array<[keyof TelegramRules, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => toggleRule(key)}
                className={`px-1.5 py-1 rounded border text-left transition-colors font-medium ${
                  tg_rules[key]
                    ? 'bg-sky-500/20 border-sky-400/65 text-sky-100'
                    : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                }`}
              >
                {tg_rules[key] ? '✓ ' : '○ '}
                {label}
              </button>
            ))}
          </div>
          {!snapshot.sitetwin_enabled && (
            <div className="text-[9px] text-rose-300 font-mono">
              Авто-пуши на паузе (SiteTwin ВЫКЛ)
            </div>
          )}
        </DropdownSection>
      </div>
    </aside>
  );
};
