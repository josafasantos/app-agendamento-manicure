import { Firestore, FieldValue, Transaction as FirestoreTransaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { calculateAvailableSlots, endTimeFor, hasAppointmentConflict, studioDate, timeMinutes, validDate } from "../../src/lib/scheduling";
import { DEFAULT_SETTINGS } from "../../src/lib/defaults";
import type { Appointment, Service, StudioSettings } from "../../src/types";

function text(value: unknown, max: number, required = true): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new HttpsError("invalid-argument", "Dados inválidos.");
  }
  return value.trim();
}

function bookingDate(value: unknown): string {
  const date = text(value, 10);
  if (!validDate(date)) throw new HttpsError("invalid-argument", "Data inválida.");
  return date;
}

export async function requireStaff(db: Firestore, uid?: string, ownerOnly = false) {
  if (!uid) throw new HttpsError("unauthenticated", "Entre com seu acesso autorizado.");
  const access = (await db.doc(`staff/${uid}`).get()).data();
  if (access?.active !== true || !(ownerOnly ? ["owner"] : ["owner", "staff"]).includes(access.role)) {
    throw new HttpsError("permission-denied", "Acesso não autorizado.");
  }
}

export async function checkRateLimit(
  db: Firestore,
  key: string,
  maxRequests: number,
  windowMs: number,
  now = new Date()
) {
  const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120) || "unknown";
  const ref = db.doc(`rateLimits/${safeKey}`);
  const nowMs = now.getTime();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.data() as { count?: number; resetAt?: number } | undefined;
    if (!data || !Number.isFinite(data.resetAt) || nowMs > data.resetAt!) {
      tx.set(ref, { count: 1, resetAt: nowMs + windowMs });
      return;
    }
    const count = data.count || 0;
    if (count >= maxRequests) {
      throw new HttpsError("resource-exhausted", "Muitas solicitações. Aguarde alguns instantes e tente novamente.");
    }
    tx.update(ref, { count: count + 1 });
  });
}

async function catalog(db: Firestore, input: Record<string, unknown>, tx?: FirestoreTransaction) {
  const ids = text(input.serviceId, 1000).split(",");
  if (!ids.length || ids.length > 20 || new Set(ids).size !== ids.length || ids.some(id => !/^[\w-]+$/.test(id))) {
    throw new HttpsError("invalid-argument", "Selecione procedimentos válidos.");
  }
  const services: Service[] = [];
  for (const id of ids) {
    const ref = db.doc(`services/${id}`);
    const snapshot = tx ? await tx.get(ref) : await ref.get();
    const service = snapshot.data() as Service | undefined;
    if (!service?.active || !Number.isFinite(service.price) || service.price < 0 ||
        !Number.isInteger(service.durationMinutes) || service.durationMinutes <= 0) {
      throw new HttpsError("failed-precondition", "Procedimento indisponível. Atualize a página.");
    }
    services.push({ ...service, id });
  }
  return {
    serviceId: ids.join(","),
    serviceTitle: services.map(s => s.title).join(" + "),
    totalPrice: Math.round(services.reduce((sum, s) => sum + s.price, 0) * 100) / 100,
    totalDurationMinutes: services.reduce((sum, s) => sum + s.durationMinutes, 0)
  };
}

async function readSettings(db: Firestore, tx?: FirestoreTransaction): Promise<StudioSettings> {
  const ref = db.doc("settings/business");
  const snapshot = tx ? await tx.get(ref) : await ref.get();
  return { ...DEFAULT_SETTINGS, ...snapshot.data() };
}

export async function availableSlots(db: Firestore, input: Record<string, unknown>, now = new Date()) {
  const date = bookingDate(input.date);
  const selected = await catalog(db, input);
  const settings = await readSettings(db);
  const day = await db.collection("appointments").where("date", "==", date).get();
  // Deliberately return only start times, never private appointment documents.
  return calculateAvailableSlots({ clientDate: date, totalDuration: selected.totalDurationMinutes,
    settings, appointments: day.docs.map(d => d.data() as Appointment), now });
}

export async function bookAppointment(db: Firestore, input: Record<string, unknown>, uid?: string, now = new Date()) {
  const isBlock = input.serviceId === "bloqueio";
  if (isBlock) await requireStaff(db, uid);
  const date = bookingDate(input.date);
  const startTime = text(input.startTime, 5);
  if (!Number.isFinite(timeMinutes(startTime))) throw new HttpsError("invalid-argument", "Horário inválido.");
  const clientName = text(input.clientName, 120);
  const clientPhone = isBlock ? "00000000000" : text(input.clientPhone, 30).replace(/\D/g, "");
  if (!isBlock && !/^\d{10,11}$/.test(clientPhone)) throw new HttpsError("invalid-argument", "WhatsApp inválido.");
  const notes = text(input.notes ?? "", 2000, false);
  const ref = db.collection("appointments").doc();
  const lock = db.doc(`bookingDays/${date}`);
  await db.runTransaction(async tx => {
    // Every booking/status mutation reads and writes the same date lock, including empty days.
    await tx.get(lock);
    const settings = await readSettings(db, tx);
    const selected = isBlock ? null : await catalog(db, input, tx);
    if (selected && ((input.totalPrice !== undefined && input.totalPrice !== selected.totalPrice) ||
        (input.totalDurationMinutes !== undefined && input.totalDurationMinutes !== selected.totalDurationMinutes))) {
      throw new HttpsError("failed-precondition", "O catálogo foi atualizado. Confira o valor e a duração antes de reservar.");
    }
    const endTime = selected ? endTimeFor(startTime, selected.totalDurationMinutes) : text(input.endTime, 5);
    const duration = timeMinutes(endTime) - timeMinutes(startTime);
    const startAt = new Date(`${date}T${startTime}:00-03:00`);
    if (!Number.isFinite(duration) || duration <= 0 || startAt <= now) {
      throw new HttpsError("invalid-argument", "Intervalo inválido ou no passado.");
    }
    if (!isBlock && !uid) {
      const maxDate = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
      if (startAt > maxDate) {
        throw new HttpsError("invalid-argument", "Agendamentos são permitidos com até 60 dias de antecedência.");
      }
      const phoneSnap = await tx.get(db.collection("appointments").where("clientPhone", "==", clientPhone));
      const todayIso = studioDate(now);
      const activeForPhone = phoneSnap.docs.filter(d => {
        const data = d.data() as Appointment;
        return data.status === "confirmed" && data.date >= todayIso;
      }).length;
      if (activeForPhone >= 3) {
        throw new HttpsError("resource-exhausted", "Você já possui 3 agendamentos ativos. Entre em contato pelo WhatsApp para alterar.");
      }
    }
    const day = await tx.get(db.collection("appointments").where("date", "==", date));
    const appointments = day.docs.map(d => d.data() as Appointment);
    const clientRef = isBlock ? null : db.doc(`clients/${clientPhone}`);
    const client = clientRef ? await tx.get(clientRef) : null;
    if (selected) {
      const slots = calculateAvailableSlots({ clientDate: date, totalDuration: duration,
        settings, appointments, stepMinutes: 1, now });
      if (!slots.includes(startTime)) throw new HttpsError("already-exists", "Horário indisponível. Escolha outro horário.");
    } else if (hasAppointmentConflict(timeMinutes(startTime), timeMinutes(endTime), appointments, settings.bufferMinutes)) {
      throw new HttpsError("already-exists", "O bloqueio conflita com outro atendimento.");
    }
    const appointment: Appointment = {
      ...(selected || { serviceId: "bloqueio", serviceTitle: "Horário bloqueado", totalPrice: 0, totalDurationMinutes: duration }),
      id: ref.id, clientName, clientPhone, notes, date, startTime, endTime,
      status: "confirmed", createdAt: now.toISOString()
    };
    tx.create(ref, appointment);
    tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
    if (clientRef && !client?.exists) {
      // An anonymous booking must never change an existing customer's profile.
      tx.create(clientRef, { id: clientPhone, name: clientName, phone: clientPhone, totalVisits: 0 });
    }
  });
  return ref.id;
}

export async function changeStatus(db: Firestore, input: Record<string, unknown>, uid?: string, now = new Date()) {
  await requireStaff(db, uid);
  const id = text(input.id, 150);
  if (id.includes("/")) throw new HttpsError("invalid-argument", "Agendamento inválido.");
  const status = input.status;
  if (!["confirmed", "in_progress", "cancelled", "no_show"].includes(String(status))) {
    throw new HttpsError("invalid-argument", "Use a finalização para registrar recebimento.");
  }
  const ref = db.doc(`appointments/${id}`);
  await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Agendamento não encontrado.");
    const appointment = snapshot.data() as Appointment;
    if (appointment.status === "completed") {
      await requireStaff(db, uid, true);
      if (status !== "confirmed") {
        throw new HttpsError("failed-precondition", "Atendimentos concluídos não podem ser cancelados diretamente para preservar a integridade do caixa.");
      }
    }
    const lock = db.doc(`bookingDays/${appointment.date}`);
    await tx.get(lock);
    if (appointment.status === "cancelled" && status !== "cancelled") {
      const settings = await readSettings(db, tx);
      const day = await tx.get(db.collection("appointments").where("date", "==", appointment.date));
      const others = day.docs.filter(d => d.id !== id).map(d => d.data() as Appointment);
      if (new Date(`${appointment.date}T${appointment.startTime}:00-03:00`) <= now ||
          hasAppointmentConflict(timeMinutes(appointment.startTime), timeMinutes(appointment.endTime), others, settings.bufferMinutes)) {
        throw new HttpsError("already-exists", "O horário não está mais disponível.");
      }
    }
    tx.update(ref, { status });
    tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
  });
}

export async function finishAppointment(db: Firestore, input: Record<string, unknown>, uid?: string) {
  await requireStaff(db, uid);
  const id = text(input.id, 150);
  if (id.includes("/")) throw new HttpsError("invalid-argument", "Agendamento inválido.");
  const paymentMethod = input.paymentMethod;
  if (!["pix", "cartao", "dinheiro"].includes(String(paymentMethod))) throw new HttpsError("invalid-argument", "Pagamento inválido.");
  const ref = db.doc(`appointments/${id}`);
  await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Agendamento não encontrado.");
    const appointment = snapshot.data() as Appointment;
    if (appointment.status === "cancelled" || appointment.status === "no_show" || appointment.serviceId === "bloqueio") {
      throw new HttpsError("failed-precondition", "Este agendamento não pode ser concluído.");
    }
    // Includes legacy income with random IDs, so reopening does not charge twice.
    const income = await tx.get(db.collection("transactions").where("appointmentId", "==", id));
    const alreadyPaid = income.docs.some(d => d.data().type === "income");
    const phone = appointment.clientPhone.replace(/\D/g, "");
    const clientRef = db.doc(`clients/${phone}`);
    const client = await tx.get(clientRef);
    const settings = await readSettings(db, tx);
    if (!Number.isFinite(appointment.totalPrice) || appointment.totalPrice < 0) {
      throw new HttpsError("failed-precondition", "Valor inválido no agendamento.");
    }
    const firstVisit = !snapshot.data()?.visitRecorded && appointment.status !== "completed" && !alreadyPaid;
    const lock = db.doc(`bookingDays/${appointment.date}`);
    await tx.get(lock);
    // Repeated/concurrent requests keep the original payment and visit count.
    tx.update(ref, { status: "completed", visitRecorded: true,
      ...(!alreadyPaid ? { paymentMethod } : {}) });
    tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
    if (!alreadyPaid) {
      tx.create(db.doc(`transactions/income_${id}`), {
        id: `income_${id}`, appointmentId: id, date: appointment.date, type: "income",
        amount: appointment.totalPrice, category: "servico", paymentMethod,
        description: `${appointment.serviceTitle} - ${appointment.clientName}`
      });
    }
    if (firstVisit) {
      const lastVisit = [client.data()?.lastVisitDate || "", appointment.date].sort().pop()!;
      const next = new Date(`${lastVisit}T12:00:00-03:00`);
      next.setUTCDate(next.getUTCDate() + settings.maintenanceCycleDays);
      tx.set(clientRef, {
        id: phone, name: appointment.clientName, phone,
        totalVisits: (client.data()?.totalVisits || 0) + 1,
        lastVisitDate: lastVisit, nextRecommendedMaintenance: studioDate(next)
      }, { merge: true });
    }
  });
}
