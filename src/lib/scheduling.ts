import type { Appointment, StudioSettings } from "../types";

export function studioDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function timeMinutes(time: string): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function endTimeFor(start: string, duration: number): string {
  const minutes = timeMinutes(start) + duration;
  if (!Number.isInteger(duration) || duration <= 0 || !Number.isFinite(minutes) || minutes >= 1440) {
    throw new Error("Horário ou duração inválidos.");
  }
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function hasAppointmentConflict(start: number, end: number, appointments: Appointment[], buffer: number): boolean {
  return appointments.some(a => a.status !== "cancelled" &&
    start < timeMinutes(a.endTime) + buffer && end + buffer > timeMinutes(a.startTime));
}

export interface CalculateSlotsParams {
  clientDate: string;
  totalDuration: number;
  settings: StudioSettings;
  appointments: Appointment[];
  stepMinutes?: number;
  now?: Date;
}

export function calculateAvailableSlots({ clientDate, totalDuration, settings, appointments, stepMinutes = 30, now = new Date() }: CalculateSlotsParams): string[] {
  if (!validDate(clientDate) || !Number.isInteger(totalDuration) || totalDuration <= 0 ||
      !Number.isInteger(stepMinutes) || stepMinutes <= 0 || clientDate < studioDate(now)) return [];
  if (!settings.workDays.includes(new Date(`${clientDate}T12:00:00Z`).getUTCDay())) return [];
  const start = timeMinutes(settings.dayStartTime);
  const end = timeMinutes(settings.dayEndTime);
  const buffer = settings.bufferMinutes;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isInteger(buffer) || buffer < 0) return [];
  const lunchStart = timeMinutes(settings.lunchStart || "");
  const lunchEnd = timeMinutes(settings.lunchEnd || "");
  const dayAppointments = appointments.filter(a => a.date === clientDate);
  const slots: string[] = [];
  for (let cur = start; cur + totalDuration <= end; cur += stepMinutes) {
    const finish = cur + totalDuration;
    if (Number.isFinite(lunchStart) && Number.isFinite(lunchEnd) && cur < lunchEnd && finish + buffer > lunchStart) continue;
    if (hasAppointmentConflict(cur, finish, dayAppointments, buffer)) continue;
    const time = `${String(Math.floor(cur / 60)).padStart(2, "0")}:${String(cur % 60).padStart(2, "0")}`;
    if (new Date(`${clientDate}T${time}:00-03:00`).getTime() <= now.getTime()) continue;
    slots.push(time);
  }
  return slots;
}
