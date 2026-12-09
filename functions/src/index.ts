import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { availableSlots, bookAppointment, changeStatus, checkRateLimit, finishAppointment, requireStaff } from "./core";
import {
  buildTemplateParameters,
  getWhatsAppConfigStatus,
  loadWhatsAppConfig,
  processWebhookPayload,
  runDailyReminders,
  safeEqualStrings,
  saveWhatsAppConfig,
  sendMetaTemplateMessage,
  tomorrowDates,
  verifyMetaSignature
} from "./whatsapp";

initializeApp();
const db = getFirestore();
const options = {
  region: "southamerica-east1",
  maxInstances: 10,
  timeoutSeconds: 15,
  cors: [
    "https://espaco-val-brombini.web.app",
    "https://studio-nails-josafa.web.app",
    "http://localhost:5173"
  ],
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true"
};

export const getAvailableSlots = onCall(options, async request => {
  const ip = request.rawRequest?.ip || "unknown";
  await checkRateLimit(db, `slots_${ip}`, 60, 60_000);
  return availableSlots(db, request.data || {});
});

export const createBooking = onCall(options, async request => {
  if (!request.auth?.uid) {
    const ip = request.rawRequest?.ip || "unknown";
    await checkRateLimit(db, `book_${ip}`, 5, 60_000);
  }
  return bookAppointment(db, request.data || {}, request.auth?.uid);
});
export const setBookingStatus = onCall(options, request => changeStatus(db, request.data || {}, request.auth?.uid));
export const completeBooking = onCall(options, request => finishAppointment(db, request.data || {}, request.auth?.uid));
export const createStaff = onCall(options, async request => {
  await requireStaff(db, request.auth?.uid, true);
  const { email, password, name } = request.data || {};
  if (typeof email !== "string" || typeof password !== "string" || password.length < 10 ||
      !/[A-Za-z]/.test(password) || !/\d/.test(password) ||
      typeof name !== "string" || !name.trim() || name.length > 120) {
    throw new HttpsError("invalid-argument", "Informe nome, e-mail e senha forte (mínimo 10 caracteres com letras e números).");
  }
  const user = await getAuth().createUser({ email: email.trim(), password, displayName: name.trim() });
  try {
    await db.doc(`staff/${user.uid}`).create({ role: "staff", active: true });
  } catch (error) {
    await getAuth().deleteUser(user.uid);
    throw error;
  }
  return { uid: user.uid };
});

// ==========================================
// META WHATSAPP CLOUD API (D+1 & WEBHOOK)
// ==========================================
export const whatsappWebhook = onRequest({ region: "southamerica-east1", maxInstances: 10, timeoutSeconds: 15 }, async (req, res) => {
  const config = await loadWhatsAppConfig(db);

  if (req.method === "GET") {
    const mode = String(req.query["hub.mode"] || "");
    const token = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    if (mode === "subscribe" && config?.verifyToken && safeEqualStrings(token, config.verifyToken)) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
    return;
  }

  if (req.method === "POST") {
    const signature = req.get("x-hub-signature-256");
    if (!verifyMetaSignature(req.rawBody, signature, config?.appSecret)) {
      res.sendStatus(401);
      return;
    }
    try {
      await processWebhookPayload(db, (req.body || {}) as Record<string, unknown>, new Date(), config?.phoneNumberId);
      res.sendStatus(200);
    } catch (error) {
      console.error("Erro no webhook WhatsApp:", error);
      res.sendStatus(500);
    }
    return;
  }

  res.sendStatus(405);
});

export const dailyWhatsAppReminders = onSchedule(
  {
    region: "southamerica-east1",
    schedule: "0 9 * * *",
    timeZone: "America/Sao_Paulo",
    maxInstances: 1
  },
  async () => {
    const config = await loadWhatsAppConfig(db);
    if (!config?.accessToken || !config?.phoneNumberId) {
      console.info("Lembretes D+1 ignorados: Meta Cloud API ainda não configurada.");
      return;
    }
    const summary = await runDailyReminders(db);
    console.info("Resumo lembretes D+1:", JSON.stringify(summary));
  }
);

export const getWhatsAppStatus = onCall(options, request => getWhatsAppConfigStatus(db, request.auth?.uid));

export const saveWhatsAppSettings = onCall(options, async request => {
  await saveWhatsAppConfig(db, request.data || {}, request.auth?.uid);
  return { ok: true };
});

export const triggerTomorrowReminders = onCall(options, async request => {
  await requireStaff(db, request.auth?.uid);
  return runDailyReminders(db);
});

export const sendTestWhatsAppReminder = onCall(options, async request => {
  await requireStaff(db, request.auth?.uid, true);
  const phone = typeof request.data?.phone === "string" ? request.data.phone : "";
  const config = await loadWhatsAppConfig(db);
  if (!config) {
    throw new HttpsError("failed-precondition", "Configure a Meta Cloud API antes de testar.");
  }
  const settingsSnap = await db.doc("settings/business").get();
  const address = String(settingsSnap.data()?.address || "Endereço do Estúdio").trim();
  const res = await sendMetaTemplateMessage(
    config,
    phone,
    buildTemplateParameters(
      config.templateName,
      {
        clientName: "Cliente Teste",
        dateFormatted: tomorrowDates().formatted,
        startTime: "14:00",
        serviceTitle: "Teste de Lembrete",
        address,
        confirmationCode: "TESTE001"
      },
      config.templateVariables
    )
  );
  if (!res.accepted) {
    const detail = res.errorMessage ? ` — ${res.errorMessage}` : "";
    throw new HttpsError("failed-precondition", `Meta rejeitou o envio (código ${res.errorCode}${detail}).`);
  }
  return { messageId: res.messageId };
});
