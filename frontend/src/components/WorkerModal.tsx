import React, { useState } from 'react';
import {
  ArrowDown,
  Bot,
  Gamepad2,
  HardHat,
  Mic,
  MicOff,
  Package,
  Send,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { WorkerState } from '../types/contract';
import { ACTION_LABELS, ZONE_LABELS } from '../utils/format';

interface WorkerModalProps {
  worker: WorkerState;
  onClose: () => void;
  onSendCommand: (workerId: string, message: string) => Promise<void>;
  onToggleManual: (workerId: string, enabled: boolean) => Promise<void>;
  onManualAction: (workerId: string, action: string, zone?: string) => Promise<void>;
}

const QUICK_CHIPS = [
  'Премия 5000 сом за работу без нарушений',
  'Надень каску и вернись на кладку!',
  'Иди на Склад №1 проверить паллеты',
];

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const WorkerModal: React.FC<WorkerModalProps> = ({
  worker,
  onClose,
  onSendCommand,
  onToggleManual,
  onManualAction,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);

  const send = async (msg: string) => {
    const clean = msg.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      await onSendCommand(worker.id, clean);
      setText('');
    } finally {
      setSending(false);
    }
  };

  const toggleVoice = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    if (listening) { setListening(false); return; }
    const rec = new SR();
    rec.lang = 'ru-RU';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const phrase = ev.results?.[0]?.[0]?.transcript || '';
      if (phrase) setText(phrase);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  };

  const hasSpeech =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

  const bar = (label: string, value: number, color: string) => (
    <div className="space-y-0.5">
      <div className="flex justify-between text-[9.5px]">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono text-slate-200 tabular-nums">{value}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full ${color} transition-all duration-300`} style={{ width: `${value}%` }} />
      </div>
    </div>
  );

  return (
    <div className="absolute left-3 bottom-14 w-[320px] sm:w-[348px] cmd-panel rounded-xl shadow-2xl border-sky-400/50 p-3 z-30 space-y-2.5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-bold text-white">{worker.name}</h3>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
              {worker.role}
            </span>
          </div>
          <div className="text-[9.5px] text-slate-400 mt-0.5 font-mono">
            {ZONE_LABELS[worker.target_zone] || worker.target_zone} • {ACTION_LABELS[worker.action]}
          </div>
        </div>
        <button onClick={onClose} className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switch: AI Agent vs Manual Player Control */}
      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
        <button
          onClick={() => onToggleManual(worker.id, false)}
          className={`flex items-center justify-center gap-1 py-1 rounded-md text-[10.5px] font-semibold transition-colors ${
            !worker.manual_control
              ? 'bg-emerald-500/20 border border-emerald-500/60 text-emerald-200'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Bot className="w-3.5 h-3.5" />
          ИИ-агент
        </button>
        <button
          onClick={() => onToggleManual(worker.id, true)}
          className={`flex items-center justify-center gap-1 py-1 rounded-md text-[10.5px] font-semibold transition-colors ${
            worker.manual_control
              ? 'bg-sky-500/25 border border-sky-400 text-sky-100'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Gamepad2 className="w-3.5 h-3.5" />
          Ручное управление
        </button>
      </div>

      {/* Status chips */}
      <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
            worker.helmet
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
              : 'bg-rose-500/20 border-rose-500 text-rose-200'
          }`}
        >
          {worker.helmet ? <HardHat className="w-3 h-3" /> : <ShieldAlert className="w-3 h-3" />}
          {worker.helmet ? 'В каске' : 'БЕЗ КАСКИ'}
        </span>
        {worker.carrying_pallet && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold bg-amber-500/20 border border-amber-400 text-amber-200">
            <Package className="w-3 h-3" />
            Несет паллету
          </span>
        )}
      </div>

      {worker.manual_control ? (
        /* MANUAL CONTROL SANDBOX PANEL */
        <div className="space-y-2">
          <div className="px-2 py-1.5 rounded-md bg-sky-500/10 border border-sky-400/40 text-[10px] text-sky-200 leading-snug">
            <b>Ходьба:</b> клавиши <kbd className="font-mono px-1 rounded bg-slate-900 border border-slate-700">WASD</kbd> / стрелки <b>или клик по полу/комнате</b> в 3D.
          </div>

          {/* Direct object / PPE actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onManualAction(worker.id, 'toggle_helmet')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[10.5px] font-semibold border transition-colors ${
                worker.helmet
                  ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/60 text-rose-200'
                  : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400 text-emerald-100'
              }`}
            >
              <HardHat className="w-3.5 h-3.5" />
              {worker.helmet ? 'Снять каску' : 'Надеть каску'}
            </button>

            {worker.carrying_pallet ? (
              <button
                onClick={() => onManualAction(worker.id, 'drop_pallet')}
                className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[10.5px] font-semibold bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400 text-amber-100"
              >
                <ArrowDown className="w-3.5 h-3.5" />
                Отпустить паллету
              </button>
            ) : (
              <button
                onClick={() => onManualAction(worker.id, 'pickup_pallet')}
                className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[10.5px] font-semibold bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/60 text-sky-100"
              >
                <Package className="w-3.5 h-3.5" />
                Взять паллету
              </button>
            )}

            <button
              onClick={() => onManualAction(worker.id, 'toggle_phone')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[10.5px] font-medium border ${
                worker.action === 'USE_PHONE'
                  ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              {worker.action === 'USE_PHONE' ? 'Убрать телефон' : 'Взять телефон'}
            </button>

            <button
              onClick={() => onManualAction(worker.id, 'work')}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[10.5px] font-medium bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200"
            >
              🔨 Работать
            </button>
          </div>

          {/* Quick Go-To Room Buttons */}
          <div>
            <div className="text-[9px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
              Быстро отправить в комнату / зону:
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['warehouse_1', '🏢 В склад №1'],
                  ['bytovka', '🏠 В бытовку'],
                  ['smoke_zone', '🚬 В курилку'],
                  ['site_work', '🧱 Кладка'],
                  ['gate_kpp', '🚧 КПП'],
                  ['gate_outside', '🚨 За КПП (кража)'],
                ] as Array<[string, string]>
              ).map(([zone, lbl]) => (
                <button
                  key={zone}
                  onClick={() => onManualAction(worker.id, 'goto_zone', zone)}
                  className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="text-[9px] text-slate-400 italic leading-snug">
            Совет: снимите каску или вынесите паллету за КПП — SiteTwin сам поймает вас и отправит фото в Telegram!
          </div>
        </div>
      ) : (
        /* AI AGENT VIEW + DIRECT CHAT */
        <div className="space-y-2">
          <div className="text-[11px] italic text-slate-200 bg-slate-900/90 border border-slate-700/80 rounded-lg px-2.5 py-1.5">
            «{worker.thought}»
          </div>

          <div className="grid grid-cols-3 gap-2">
            {bar('Энергия', worker.energy, worker.energy > 45 ? 'bg-emerald-400' : 'bg-amber-400')}
            {bar('Дисциплина', worker.discipline, worker.discipline >= 65 ? 'bg-sky-400' : 'bg-amber-400')}
            {bar('Стресс', worker.stress, worker.stress > 65 ? 'bg-rose-500' : 'bg-indigo-400')}
          </div>

          <ul className="space-y-0.5 text-[9.5px] text-slate-300 font-mono bg-slate-950/70 rounded-md p-1.5 border border-slate-800 max-h-16 overflow-y-auto sc-scroll">
            {worker.memory.length === 0 ? (
              <li className="text-slate-500">Событий пока нет</li>
            ) : (
              worker.memory.map((m, i) => <li key={i}>• {m}</li>)
            )}
          </ul>

          <div className="flex flex-wrap gap-1">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                onClick={() => send(chip)}
                className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800/90 hover:bg-emerald-500/20 border border-slate-700 text-slate-300 hover:text-emerald-200"
              >
                {chip.length > 26 ? chip.slice(0, 25) + '…' : chip}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Сказать ${worker.name}у…`}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-emerald-400"
            />
            {hasSpeech && (
              <button
                type="button"
                onClick={toggleVoice}
                className={`px-2 py-1.5 rounded-md border ${
                  listening
                    ? 'bg-rose-500/30 border-rose-400 text-rose-200 animate-pulse'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                }`}
                title="Голосовой ввод"
              >
                {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
