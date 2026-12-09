import {
  collection,
  doc,
  setDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  deleteDoc,
  getDoc
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { functions } from "../lib/firebase";
import { db } from "../lib/firebase";
import type {
  Service,
  Appointment,
  ClientProfile,
  StudioSettings,
  Transaction
} from "../types";

export { DEFAULT_SETTINGS } from "../lib/defaults";
import { DEFAULT_SETTINGS } from "../lib/defaults";
// ==========================================
// 1. SERVIÇOS
// ==========================================
export function subscribeServices(callback: (services: Service[]) => void) {
  const colRef = collection(db, "services");
  return onSnapshot(
    colRef,
    (snapshot) => {
      callback(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Service)));
    },
    (err) => {
      console.warn("Erro ao carregar catálogo:", err);
      callback([]);
    }
  );
}

export async function saveService(service: Omit<Service, "id"> & { id?: string }) {
  const colRef = collection(db, "services");
  const docRef = service.id ? doc(colRef, service.id) : doc(colRef);
  await setDoc(docRef, { ...service, id: docRef.id }, { merge: true });
}

export async function deleteService(id: string) {
  await deleteDoc(doc(db, "services", id));
}

// ==========================================
// 2. CONFIGURAÇÕES
// ==========================================
export function subscribeSettings(callback: (settings: StudioSettings) => void) {
  const docRef = doc(db, "settings", "business");
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (snapshot.exists()) {
        callback(snapshot.data() as StudioSettings);
      } else {
        callback(DEFAULT_SETTINGS);
      }
    },
    () => callback(DEFAULT_SETTINGS)
  );
}

export async function updateSettings(settings: StudioSettings) {
  const docRef = doc(db, "settings", "business");
  await setDoc(docRef, settings, { merge: true });
}

// ==========================================
// 3. AGENDAMENTOS (APPOINTMENTS)
// ==========================================
export function subscribeAppointments(
  selectedDate: string | null,
  callback: (appointments: Appointment[]) => void,
  onError: (error: Error) => void
) {
  const colRef = collection(db, "appointments");
  // Filtra por data sem orderBy composto para não depender de índice composto manual; ordena em memória.
  const q = selectedDate
    ? query(colRef, where("date", "==", selectedDate))
    : query(colRef, orderBy("startTime", "asc"));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: Appointment[] = [];
      snapshot.forEach((d) => list.push({ id: d.id, ...d.data() } as Appointment));
      list.sort((a, b) => a.startTime.localeCompare(b.startTime));
      callback(list);
    },
    (err) => {
      onError(err);
    }
  );
}

export async function getStaffRole(uid: string): Promise<"owner" | "staff" | null> {
  const snapshot = await getDoc(doc(db, "staff", uid));
  const access = snapshot.data();
  return access?.active === true && ["owner", "staff"].includes(access.role) ? access.role : null;
}

export async function fetchAvailableSlots(date: string, serviceId: string): Promise<string[]> {
  const result = await httpsCallable<{ date: string; serviceId: string }, string[]>(functions, "getAvailableSlots")({ date, serviceId });
  return result.data;
}

export async function createAppointment(data: Omit<Appointment, "id" | "createdAt" | "status">): Promise<string> {
  const result = await httpsCallable<typeof data, string>(functions, "createBooking")(data);
  return result.data;
}

export async function updateAppointmentStatus(id: string, status: Appointment["status"]) {
  await httpsCallable(functions, "setBookingStatus")({ id, status });
}

export async function completeAppointmentWithPayment(appointment: Appointment, paymentMethod: "pix" | "cartao" | "dinheiro") {
  await httpsCallable(functions, "completeBooking")({ id: appointment.id, paymentMethod });
}

export async function createStaffAccess(email: string, password: string, name: string) {
  await httpsCallable(functions, "createStaff")({ email, password, name });
}

export type TemplateVariableKey =
  | "clientName"
  | "dateFormatted"
  | "startTime"
  | "dateTime"
  | "serviceTitle"
  | "address"
  | "confirmationCode";

export interface WhatsAppStatus {
  configured: boolean;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string;
  templateLanguage: string;
  templateVariables: TemplateVariableKey[];
  hasVerifyToken: boolean;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatus> {
  const result = await httpsCallable<undefined, WhatsAppStatus>(functions, "getWhatsAppStatus")();
  return result.data;
}

export async function saveWhatsAppSettings(data: {
  phoneNumberId: string;
  apiVersion: string;
  templateName: string;
  templateLanguage: string;
  templateVariables: TemplateVariableKey[];
  verifyToken?: string;
  accessToken?: string;
  appSecret?: string;
}) {
  await httpsCallable(functions, "saveWhatsAppSettings")(data);
}

export async function triggerTomorrowRemindersNow(): Promise<{
  date: string;
  accepted: number;
  skipped: number;
  errors: number;
}> {
  const result = await httpsCallable<undefined, { date: string; accepted: number; skipped: number; errors: number }>(
    functions,
    "triggerTomorrowReminders"
  )();
  return result.data;
}

export async function sendTestWhatsAppReminder(phone: string): Promise<{ messageId: string }> {
  const result = await httpsCallable<{ phone: string }, { messageId: string }>(
    functions,
    "sendTestWhatsAppReminder"
  )({ phone });
  return result.data;
}

// ==========================================
// 4. CLIENTES & CRM
// ==========================================
export function subscribeClients(callback: (clients: ClientProfile[]) => void) {
  const colRef = collection(db, "clients");
  return onSnapshot(
    colRef,
    (snapshot) => {
      const list: ClientProfile[] = [];
      snapshot.forEach((d) => list.push({ id: d.id, ...d.data() } as ClientProfile));
      callback(list);
    },
    (err) => {
      console.warn("Erro ao ouvir clientes:", err);
      callback([]);
    }
  );
}

export async function updateClientProfile(id: string, profile: Partial<ClientProfile>) {
  const docRef = doc(db, "clients", id);
  await setDoc(docRef, profile, { merge: true });
}

// ==========================================
// 5. TRANSAÇÕES / FINANCEIRO
// ==========================================
export function subscribeTransactions(
  callback: (transactions: Transaction[]) => void,
  sinceDate?: string
) {
  const colRef = collection(db, "transactions");
  const q = sinceDate
    ? query(colRef, where("date", ">=", sinceDate), orderBy("date", "desc"))
    : query(colRef, orderBy("date", "desc"));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: Transaction[] = [];
      snapshot.forEach((d) => list.push({ id: d.id, ...d.data() } as Transaction));
      callback(list);
    },
    (err) => {
      console.warn("Erro ao ouvir transações:", err);
      callback([]);
    }
  );
}

export async function addTransaction(transaction: Omit<Transaction, "id">) {
  const colRef = collection(db, "transactions");
  const docRef = doc(colRef);
  await setDoc(docRef, { ...transaction, id: docRef.id });
}
