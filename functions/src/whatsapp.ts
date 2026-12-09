import { createHmac, timingSafeEqual } from "crypto";
import { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { studioDate } from "../../src/lib/scheduling";
import { DEFAULT_SETTINGS } from "../../src/lib/defaults";
import { requireStaff } from "./core";
import type { Appointment, StudioSettings } from "../../src/types";

export type TemplateVariableKey =
  | "clientName"
  | "dateFormatted"
  | "startTime"
  | "dateTime"
  | "serviceTitle"
  | "address"
  | "confirmationCode";

export const VALID_TEMPLATE_VARIABLE_KEYS: TemplateVariableKey[] = [
  "clientName",
  "dateFormatted",
  "startTime",
  "dateTime",
  "serviceTitle",
  "address",
  "confirmationCode"
];

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string;
  templateLanguage: string;
  templateVariables?: TemplateVariableKey[];
  verifyToken: string;
  appSecret?: string;
}

export function normalizeBrazilianPhone(phone: string): string {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  if (!/^55[1-9]\d\d{8,9}$/.test(digits)) {
    throw new HttpsError("invalid-argument", "WhatsApp inválido: informe DDD e número brasileiro.");
  }
  return digits;
}

export function phoneCandidates(waIdOrFrom: string): string[] {
  const digits = String(waIdOrFrom || "").replace(/\D/g, "");
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  const candidates = new Set<string>([local]);
  // Lida com variação histórica do 9º dígito em números brasileiros no WhatsApp
  if (local.length === 10) {
    candidates.add(`${local.slice(0, 2)}9${local.slice(2)}`);
  } else if (local.length === 11 && local[2] === "9") {
    candidates.add(`${local.slice(0, 2)}${local.slice(3)}`);
  }
  return Array.from(candidates);
}

export function tomorrowDates(now = new Date()): { iso: string; formatted: string } {
  const todayIso = studioDate(now);
  const target = new Date(`${todayIso}T12:00:00Z`);
  target.setUTCDate(target.getUTCDate() + 1);
  const iso = target.toISOString().slice(0, 10);
  const [y, m, d] = iso.split("-");
  return { iso, formatted: `${d}/${m}/${y}` };
}

export function verifyMetaSignature(rawBody: Buffer | string | undefined, signatureHeader: string | undefined, appSecret: string | undefined): boolean {
  if (!appSecret || !rawBody || !signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function loadWhatsAppConfig(db: Firestore): Promise<WhatsAppConfig | null> {
  const docSnap = await db.doc("settings/whatsapp").get();
  const data = (docSnap.data() || {}) as Partial<WhatsAppConfig>;
  const accessToken = (process.env.META_ACCESS_TOKEN || data.accessToken || "").trim();
  const phoneNumberId = (process.env.META_PHONE_NUMBER_ID || data.phoneNumberId || "").trim();
  const apiVersion = (process.env.META_API_VERSION || data.apiVersion || "v22.0").trim();
  const templateName = (process.env.META_TEMPLATE_NAME || data.templateName || "lembrete_agendamento").trim();
  const templateLanguage = (process.env.META_TEMPLATE_LANGUAGE || data.templateLanguage || "pt_BR").trim();
  const templateVariables = Array.isArray(data.templateVariables)
    ? data.templateVariables.filter((k): k is TemplateVariableKey => VALID_TEMPLATE_VARIABLE_KEYS.includes(k as TemplateVariableKey))
    : undefined;
  const verifyToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || data.verifyToken || "").trim();
  const appSecret = (process.env.META_APP_SECRET || data.appSecret || "").trim() || undefined;

  if (!verifyToken && !accessToken && !phoneNumberId) return null;
  return { accessToken, phoneNumberId, apiVersion, templateName, templateLanguage, templateVariables, verifyToken, appSecret };
}

export function validateSendConfig(config: WhatsAppConfig | null): asserts config is WhatsAppConfig {
  if (!config || !config.accessToken || !/^\d+$/.test(config.phoneNumberId) ||
      !/^v\d+\.\d+$/.test(config.apiVersion) || !/^[a-z0-9_]+$/.test(config.templateName) ||
      !/^[a-z]{2}(_[A-Z]{2})?$/.test(config.templateLanguage)) {
    throw new HttpsError(
      "failed-precondition",
      "Configure o Token de Acesso, Phone Number ID, Versão da API, Idioma e Nome do Template da Meta antes de enviar."
    );
  }
}

export function buildTemplateParameters(
  templateName: string,
  data: {
    clientName: string;
    dateFormatted: string;
    startTime: string;
    serviceTitle: string;
    address: string;
    confirmationCode: string;
  },
  templateVariables?: TemplateVariableKey[]
): string[] {
  if (Array.isArray(templateVariables)) {
    const map: Record<TemplateVariableKey, string> = {
      clientName: data.clientName,
      dateFormatted: data.dateFormatted,
      startTime: data.startTime,
      dateTime: `${data.dateFormatted} às ${data.startTime}`,
      serviceTitle: data.serviceTitle,
      address: data.address,
      confirmationCode: data.confirmationCode
    };
    return templateVariables.map((key) => map[key]);
  }
  if (templateName === "hello_world") return [];
  if (templateName === "appointment_confirmed") {
    return [
      data.clientName,
      `${data.dateFormatted} às ${data.startTime}`,
      data.serviceTitle,
      data.confirmationCode
    ];
  }
  return [data.clientName, data.dateFormatted, data.startTime, data.serviceTitle, data.address];
}

export async function sendMetaTemplateMessage(
  config: WhatsAppConfig,
  phoneWithDDD: string,
  parameters: string[],
  fetchFn: typeof fetch = fetch
): Promise<{ accepted: true; messageId: string } | { accepted: false; errorCode: string | number; errorMessage?: string }> {
  validateSendConfig(config);
  const to = normalizeBrazilianPhone(phoneWithDDD);
  if (parameters.length > 10 || parameters.some((v) => typeof v !== "string" || !v.trim())) {
    throw new HttpsError("invalid-argument", "As variáveis do template precisam ser textos válidos.");
  }

  const templatePayload: Record<string, unknown> = {
    name: config.templateName,
    language: { code: config.templateLanguage || "pt_BR" }
  };
  if (parameters.length > 0) {
    templatePayload.components = [
      {
        type: "body",
        parameters: parameters.map((text) => ({ type: "text", text }))
      }
    ];
  }

  const response = await fetchFn(
    `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: templatePayload
      })
    }
  );

  const body = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { code?: number; message?: string };
  };

  if (response.ok && body.messages?.[0]?.id) {
    return { accepted: true, messageId: body.messages[0].id };
  }
  if (response.status >= 400 && response.status < 500 && body.error) {
    return {
      accepted: false,
      errorCode: body.error.code || response.status,
      errorMessage: body.error.message
    };
  }
  throw new Error(`Resposta inesperada da Meta (HTTP ${response.status}).`);
}

export function isReminderEligible(appointment: Appointment): boolean {
  const reminderState = appointment.reminderState || "";
  return (
    appointment.status === "confirmed" &&
    appointment.serviceId !== "bloqueio" &&
    !appointment.reminderSent &&
    !["processing", "accepted", "review"].includes(reminderState)
  );
}

export async function runDailyReminders(
  db: Firestore,
  now = new Date(),
  fetchFn: typeof fetch = fetch
): Promise<{ date: string; accepted: number; skipped: number; errors: number }> {
  const config = await loadWhatsAppConfig(db);
  validateSendConfig(config);

  const dates = tomorrowDates(now);
  const settingsSnap = await db.doc("settings/business").get();
  const settings = { ...DEFAULT_SETTINGS, ...settingsSnap.data() } as StudioSettings;
  const address = (settings.address || "").trim();
  if (!address) {
    throw new HttpsError("failed-precondition", "Preencha o endereço do estúdio nas configurações.");
  }

  const daySnap = await db.collection("appointments").where("date", "==", dates.iso).get();
  const summary = { date: dates.iso, accepted: 0, skipped: 0, errors: 0 };

  for (const docSnap of daySnap.docs) {
    const item = { id: docSnap.id, ...docSnap.data() } as Appointment;
    if (!isReminderEligible(item)) {
      summary.skipped++;
      continue;
    }

    let phone: string;
    try {
      phone = normalizeBrazilianPhone(item.clientPhone);
    } catch {
      summary.errors++;
      continue;
    }

    const params = buildTemplateParameters(
      config.templateName,
      {
        clientName: item.clientName,
        dateFormatted: dates.formatted,
        startTime: item.startTime,
        serviceTitle: item.serviceTitle,
        address,
        confirmationCode: item.id.slice(0, 8).toUpperCase()
      },
      config.templateVariables
    );
    if (params.some((v) => typeof v !== "string" || !v.trim())) {
      summary.errors++;
      continue;
    }

    // Reserva atomicamente em transação para evitar envio duplicado por execuções concorrentes
    const claimed = await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(docSnap.ref);
      if (!freshSnap.exists) return false;
      const fresh = { id: freshSnap.id, ...freshSnap.data() } as Appointment;
      if (!isReminderEligible(fresh)) return false;
      tx.update(docSnap.ref, {
        reminderState: "processing",
        reminderAttemptAt: now.toISOString()
      });
      return true;
    });

    if (!claimed) {
      summary.skipped++;
      continue;
    }

    try {
      const res = await sendMetaTemplateMessage(config, phone, params, fetchFn);
      if (res.accepted) {
        summary.accepted++;
        await docSnap.ref.update({
          reminderSent: true,
          reminderState: "accepted",
          reminderMessageId: res.messageId,
          reminderSentAt: new Date().toISOString()
        });
      } else {
        summary.errors++;
        await docSnap.ref.update({
          reminderState: "failed",
          reminderErrorCode: String(res.errorCode)
        });
        if ([130497, 131031, 190, 200].includes(Number(res.errorCode))) {
          break;
        }
      }
    } catch {
      summary.errors++;
    }
  }

  return summary;
}

export async function processWebhookPayload(
  db: Firestore,
  payload: Record<string, unknown>,
  now = new Date(),
  expectedPhoneNumberId?: string
) {
  const entries = (Array.isArray(payload.entry) ? payload.entry : []).slice(0, 10);
  for (const entry of entries) {
    const changes = (Array.isArray((entry as { changes?: unknown[] }).changes)
      ? (entry as { changes: Array<{ value?: Record<string, unknown> }> }).changes
      : []
    ).slice(0, 10);
    for (const change of changes) {
      const value = change.value;
      if (!value) continue;

      const metadataPhoneId = (value.metadata as { phone_number_id?: string } | undefined)?.phone_number_id;
      if (expectedPhoneNumberId && metadataPhoneId && metadataPhoneId !== expectedPhoneNumberId) {
        continue;
      }

      // 1. Atualização de status de entrega (sent, delivered, read, failed)
      const statuses = (Array.isArray(value.statuses) ? value.statuses : []).slice(0, 50);
      for (const st of statuses as Array<{ id?: string; status?: string }>) {
        if (!st.id || !["sent", "delivered", "read", "failed"].includes(String(st.status))) continue;
        const snap = await db.collection("appointments").where("reminderMessageId", "==", st.id).limit(1).get();
        if (!snap.empty) {
          await snap.docs[0].ref.update({
            reminderDeliveryStatus: st.status,
            reminderStatusUpdatedAt: now.toISOString()
          });
        }
      }

      // 2. Resposta recebida da cliente (ex.: "Confirmar", "Sim", "Ok", ou botão interativo)
      const messages = (Array.isArray(value.messages) ? value.messages : []).slice(0, 20);
      for (const msg of messages as Array<{
        id?: string;
        from?: string;
        type?: string;
        text?: { body?: string };
        button?: { text?: string; payload?: string };
        interactive?: { button_reply?: { title?: string; id?: string } };
      }>) {
        if (!msg.from) continue;
        const rawReply =
          msg.text?.body ||
          msg.button?.text ||
          msg.interactive?.button_reply?.title ||
          "";
        const normalized = rawReply.trim().toLowerCase();
        if (!normalized) continue;

        const isPositive = /^(sim|ok|confirm|confirmo|confirmado|confirmar|vou|1\b|👍)/.test(normalized);
        const isNegative = /^(nao|não|cancel|remarcar|reagendar|2\b)/.test(normalized);
        if (!isPositive && !isNegative) continue;

        const candidates = phoneCandidates(msg.from);
        const todayIso = studioDate(now);
        // Consulta single-field por clientPhone para evitar dependência de índice composto; filtra data em memória.
        const appointmentsSnap = await db
          .collection("appointments")
          .where("clientPhone", "in", candidates)
          .get();

        const targetDoc = appointmentsSnap.docs
          .map((d) => ({ ref: d.ref, data: d.data() as Appointment & { lastWebhookMessageId?: string } }))
          .filter((a) => a.data.status === "confirmed" && a.data.date >= todayIso)
          .sort((a, b) => `${a.data.date}T${a.data.startTime}`.localeCompare(`${b.data.date}T${b.data.startTime}`))[0];

        if (targetDoc) {
          if (msg.id && targetDoc.data.lastWebhookMessageId === msg.id) {
            continue;
          }
          await targetDoc.ref.update(
            isPositive
              ? {
                  clientConfirmed: true,
                  clientConfirmedAt: now.toISOString(),
                  clientConfirmationNote: rawReply.trim().slice(0, 200),
                  ...(msg.id ? { lastWebhookMessageId: msg.id } : {})
                }
              : {
                  clientConfirmed: false,
                  clientConfirmationNote: `Cliente respondeu: ${rawReply.trim().slice(0, 180)}`,
                  ...(msg.id ? { lastWebhookMessageId: msg.id } : {})
                }
          );
        }
      }
    }
  }
}

export async function getWhatsAppConfigStatus(db: Firestore, uid?: string) {
  await requireStaff(db, uid, true);
  const config = await loadWhatsAppConfig(db);
  return {
    configured: Boolean(config?.accessToken && config?.phoneNumberId),
    phoneNumberId: config?.phoneNumberId || "",
    apiVersion: config?.apiVersion || "v22.0",
    templateName: config?.templateName || "lembrete_agendamento",
    templateLanguage: config?.templateLanguage || "pt_BR",
    templateVariables: config?.templateVariables ?? ["clientName", "dateFormatted", "startTime", "serviceTitle", "address"],
    hasVerifyToken: Boolean(config?.verifyToken),
    hasAccessToken: Boolean(config?.accessToken),
    hasAppSecret: Boolean(config?.appSecret)
  };
}

export async function saveWhatsAppConfig(db: Firestore, input: Record<string, unknown>, uid?: string) {
  await requireStaff(db, uid, true);
  const existing = await loadWhatsAppConfig(db);
  const phoneNumberId = typeof input.phoneNumberId === "string" ? input.phoneNumberId.trim() : existing?.phoneNumberId || "";
  const apiVersion = typeof input.apiVersion === "string" && input.apiVersion.trim()
    ? input.apiVersion.trim()
    : existing?.apiVersion || "v22.0";
  const templateName = typeof input.templateName === "string" && input.templateName.trim()
    ? input.templateName.trim()
    : existing?.templateName || "lembrete_agendamento";
  const templateLanguage = typeof input.templateLanguage === "string" && input.templateLanguage.trim()
    ? input.templateLanguage.trim()
    : existing?.templateLanguage || "pt_BR";
  const templateVariables = Array.isArray(input.templateVariables)
    ? input.templateVariables.filter((k): k is TemplateVariableKey => VALID_TEMPLATE_VARIABLE_KEYS.includes(k as TemplateVariableKey))
    : existing?.templateVariables;
  const verifyToken = typeof input.verifyToken === "string" && input.verifyToken.trim()
    ? input.verifyToken.trim()
    : existing?.verifyToken || "";
  const accessToken = typeof input.accessToken === "string" && input.accessToken.trim()
    ? input.accessToken.trim()
    : existing?.accessToken || "";
  const appSecret = typeof input.appSecret === "string" && input.appSecret.trim()
    ? input.appSecret.trim()
    : existing?.appSecret || "";

  if (!verifyToken) {
    throw new HttpsError("invalid-argument", "Informe o Verify Token do Webhook.");
  }
  if (phoneNumberId && !/^\d+$/.test(phoneNumberId)) {
    throw new HttpsError("invalid-argument", "Phone Number ID inválido (use apenas números).");
  }
  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new HttpsError("invalid-argument", "Versão da API inválida (ex: v22.0).");
  }
  if (!/^[a-z0-9_]+$/.test(templateName)) {
    throw new HttpsError("invalid-argument", "Nome do template inválido (use apenas letras minúsculas, números e _).");
  }
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(templateLanguage)) {
    throw new HttpsError("invalid-argument", "Idioma do template inválido (ex: pt_BR, pt_PT ou en_US).");
  }

  await db.doc("settings/whatsapp").set(
    {
      phoneNumberId,
      apiVersion,
      templateName,
      templateLanguage,
      ...(templateVariables ? { templateVariables } : {}),
      verifyToken,
      accessToken,
      ...(appSecret ? { appSecret } : {}),
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );
}
