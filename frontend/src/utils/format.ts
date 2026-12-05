import { ActionType } from '../types/contract';

export function formatKgs(val: number): string {
  return `${Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} сом`;
}

export function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export const ACTION_LABELS: Record<ActionType, string> = {
  WORK_SITE: 'Работа на участке',
  UNLOAD_TRUCK: 'Разгрузка / КПП',
  SMOKE_BREAK: 'Курилка (простой)',
  USE_PHONE: 'В телефоне',
  SCOLD_WORKER: 'Выговор нарушителю',
  STEAL_PALLET: 'ХИЩЕНИЕ ПАЛЛЕТЫ',
};

export const ZONE_LABELS: Record<string, string> = {
  site_work: 'Зона кладки',
  warehouse_1: 'Склад №1 (газоблоки)',
  warehouse_2: 'Склад №2 (арматура)',
  gate_kpp: 'КПП / Выезд',
  gate_outside: 'За периметром КПП',
  unload_pad: 'Площадка разгрузки',
  smoke_zone: 'Курилка за бытовкой',
  crane_base: 'Башенный кран',
  bytovka: 'Бытовка',
  patrol_center: 'Центр площадки',
};

export function calcPaybackDays(savedTodayKgs: number): string {
  const subKgs = 35000; // ~$400/mo
  const daily = Math.max(12000, savedTodayKgs);
  const days = Math.max(0.7, subKgs / daily);
  return days.toFixed(1).replace('.', ',');
}
