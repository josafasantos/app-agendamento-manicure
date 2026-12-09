import { createHmac } from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildTemplateParameters,
  isReminderEligible,
  normalizeBrazilianPhone,
  phoneCandidates,
  sendMetaTemplateMessage,
  tomorrowDates,
  verifyMetaSignature
} from "../src/whatsapp";
import type { Appointment } from "../../src/types";

describe("WhatsApp Cloud API helpers", () => {
  it("normalizes Brazilian phones with or without country code", () => {
    expect(normalizeBrazilianPhone("(11) 99999-8888")).toBe("5511999998888");
    expect(normalizeBrazilianPhone("5511999998888")).toBe("5511999998888");
    expect(() => normalizeBrazilianPhone("12345")).toThrow();
  });

  it("generates phone candidates handling the 9th digit", () => {
    expect(phoneCandidates("5511999998888")).toEqual(["11999998888", "1199998888"]);
    expect(phoneCandidates("551199998888")).toEqual(["1199998888", "11999998888"]);
  });

  it("computes tomorrow dates in America/Sao_Paulo", () => {
    const res = tomorrowDates(new Date("2026-12-07T23:30:00-03:00"));
    expect(res).toEqual({ iso: "2026-12-08", formatted: "08/12/2026" });
  });

  it("verifies Meta X-Hub-Signature-256 securely (fail-closed)", () => {
    const secret = "my-app-secret";
    const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account" }), "utf8");
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyMetaSignature(body, sig, secret)).toBe(true);
    expect(verifyMetaSignature(body, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyMetaSignature(body, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(body, undefined, undefined)).toBe(false);
    expect(verifyMetaSignature(body, sig, "")).toBe(false);
  });

  it("checks reminder eligibility accurately", () => {
    const base: Appointment = {
      id: "1",
      clientName: "Maria",
      clientPhone: "11999998888",
      serviceId: "serv-1",
      serviceTitle: "Alongamento",
      totalPrice: 160,
      totalDurationMinutes: 120,
      date: "2026-12-08",
      startTime: "10:00",
      endTime: "12:00",
      status: "confirmed",
      createdAt: "2026-12-07T10:00:00Z"
    };
    expect(isReminderEligible(base)).toBe(true);
    expect(isReminderEligible({ ...base, status: "cancelled" })).toBe(false);
    expect(isReminderEligible({ ...base, serviceId: "bloqueio" })).toBe(false);
    expect(isReminderEligible({ ...base, reminderSent: true })).toBe(false);
    expect(isReminderEligible({ ...base, reminderState: "processing" })).toBe(false);
  });

  it("sends template message and parses Meta acceptance or rejection", async () => {
    const config = {
      accessToken: "token",
      phoneNumberId: "123456789",
      apiVersion: "v22.0",
      templateName: "lembrete_agendamento",
      templateLanguage: "pt_BR",
      verifyToken: "verify"
    };
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: "wamid.123" }] })
    }) as unknown as typeof fetch;

    const ok = await sendMetaTemplateMessage(
      config,
      "11999998888",
      ["Maria", "08/12/2026", "10:00", "Alongamento", "Rua das Flores, 123"],
      okFetch
    );
    expect(ok).toEqual({ accepted: true, messageId: "wamid.123" });

    const rejectFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 132001, message: "Template not found" } })
    }) as unknown as typeof fetch;

    const rejected = await sendMetaTemplateMessage(
      config,
      "11999998888",
      ["Maria", "08/12/2026", "10:00", "Alongamento", "Rua das Flores, 123"],
      rejectFetch
    );
    expect(rejected).toEqual({ accepted: false, errorCode: 132001, errorMessage: "Template not found" });
  });

  it("supports custom variable mapping and zero-variable templates", () => {
    const sample = {
      clientName: "Maria",
      dateFormatted: "08/12/2026",
      startTime: "14:00",
      serviceTitle: "Alongamento",
      address: "Rua das Flores, 123",
      confirmationCode: "ABCD1234"
    };
    expect(buildTemplateParameters("hello_world", sample)).toEqual([]);
    expect(buildTemplateParameters("meu_modelo", sample, ["clientName", "dateTime", "address"])).toEqual([
      "Maria",
      "08/12/2026 às 14:00",
      "Rua das Flores, 123"
    ]);
  });

  it("builds 4 parameters for appointment_confirmed and 5 for lembrete_agendamento", () => {
    const sample = {
      clientName: "Maria",
      dateFormatted: "08/12/2026",
      startTime: "14:00",
      serviceTitle: "Alongamento",
      address: "Rua das Flores, 123",
      confirmationCode: "ABCD1234"
    };
    expect(buildTemplateParameters("appointment_confirmed", sample)).toEqual([
      "Maria",
      "08/12/2026 às 14:00",
      "Alongamento",
      "ABCD1234"
    ]);
    expect(buildTemplateParameters("lembrete_agendamento", sample)).toEqual([
      "Maria",
      "08/12/2026",
      "14:00",
      "Alongamento",
      "Rua das Flores, 123"
    ]);
  });
});
