import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { availableSlots, bookAppointment, changeStatus, finishAppointment, requireStaff } from "../src/core";
import { DEFAULT_SETTINGS } from "../../src/lib/defaults";

// Never allow these tests to resolve credentials or mutate a real project.
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080") throw new Error("Start the local Firestore emulator on 127.0.0.1:8080 first.");
const projectId = "demo-studio-security";
const app = initializeApp({ projectId }, "security-tests");
const db = getFirestore(app);
const now = new Date("2026-11-23T15:00:00Z");
const date = "2026-11-28";
const booking = { date, startTime: "14:00", serviceId: "gel", clientName: "Cliente", clientPhone: "11988887777", notes: "Privado", totalPrice: 90, endTime: "14:01" };
let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId, firestore: {
    host: "127.0.0.1", port: 8080, rules: readFileSync("firestore.rules", "utf8")
  } });
}, 30000);
beforeEach(async () => {
  await env.clearFirestore();
  await db.doc("staff/owner").set({ role: "owner", active: true });
  await db.doc("staff/member").set({ role: "staff", active: true });
  await db.doc("staff/revoked").set({ role: "owner", active: false });
  await db.doc("settings/business").set(DEFAULT_SETTINGS);
  await db.doc("services/gel").set({ title: "Gel", active: true, price: 90, durationMinutes: 60, category: "natural" });
  await db.doc("appointments/private").set({ ...booking, id: "private", date: "2026-11-27", endTime: "15:00", totalPrice: 90, status: "confirmed" });
  await db.doc("clients/11988887777").set({ name: "Cliente", allergies: "Privado", totalVisits: 2, lastVisitDate: "2026-11-01" });
});
afterAll(async () => { await env?.cleanup(); await db.terminate(); await deleteApp(app); });

describe("Firestore access rules", () => {
  it.each(["anonymous", "stranger", "revoked"])("rejects private access and writes for %s", async identity => {
    const client = identity === "anonymous" ? env.unauthenticatedContext().firestore() : env.authenticatedContext(identity).firestore();
    await assertFails(getDoc(doc(client, "appointments/private")));
    await assertFails(getDocs(collection(client, "appointments")));
    await assertFails(getDoc(doc(client, "clients/11988887777")));
    await assertFails(setDoc(doc(client, "clients/11988887777"), { name: "Intruso" }));
    await assertFails(setDoc(doc(client, "clients/new"), { name: "Intruso" }));
    await assertFails(setDoc(doc(client, "services/gel"), { price: 1 }));
    await assertFails(setDoc(doc(client, "settings/business"), { studioName: "Intruso" }));
    await assertFails(getDocs(collection(client, "transactions")));
    await assertFails(setDoc(doc(client, "staff/stranger"), { active: true, role: "owner" }));
    await assertFails(setDoc(doc(client, "appointments/fake"), booking));
  });
  it("keeps catalog public, restricts admin config to owner, and limits staff CRM updates", async () => {
    const publicDb = env.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(publicDb, "services/gel")));
    await assertSucceeds(getDoc(doc(publicDb, "settings/business")));
    const member = env.authenticatedContext("member").firestore();
    await assertSucceeds(getDocs(collection(member, "appointments")));
    await assertSucceeds(updateDoc(doc(member, "clients/11988887777"), { allergies: "Atualizado" }));
    await assertFails(updateDoc(doc(member, "clients/11988887777"), { totalVisits: 99 }));
    await assertFails(updateDoc(doc(member, "services/gel"), { price: 100 }));
    await assertFails(setDoc(doc(member, "settings/business"), { ...DEFAULT_SETTINGS, phone: "11911112222" }));
    await assertSucceeds(getDoc(doc(member, "staff/member")));
    await assertFails(getDoc(doc(member, "staff/owner")));

    const owner = env.authenticatedContext("owner").firestore();
    await assertSucceeds(updateDoc(doc(owner, "services/gel"), { price: 100 }));
    await assertFails(updateDoc(doc(owner, "services/gel"), { price: -5 }));
    await assertSucceeds(setDoc(doc(owner, "settings/business"), { ...DEFAULT_SETTINGS, studioName: "Atualizado" }));
    await assertFails(setDoc(doc(owner, "settings/business"), { ...DEFAULT_SETTINGS, phone: "invalido" }));
  });
  it("blocks direct appointment/income writes even for the owner", async () => {
    const owner = env.authenticatedContext("owner").firestore();
    await assertFails(updateDoc(doc(owner, "appointments/private"), { status: "completed" }));
    await assertFails(deleteDoc(doc(owner, "appointments/private")));
    await assertFails(setDoc(doc(owner, "transactions/fake"), { id: "fake", type: "income", amount: 999 }));
    await assertFails(setDoc(doc(owner, "staff/stranger"), { active: true, role: "owner" }));
  });
  it("accepts valid expenses and rejects negative values", async () => {
    const owner = env.authenticatedContext("owner").firestore();
    const expense = { id: "expense", date, type: "expense", amount: 10, category: "insumo", paymentMethod: "pix", description: "Lixas" };
    await assertSucceeds(setDoc(doc(owner, "transactions/expense"), expense));
    await assertFails(setDoc(doc(owner, "transactions/negative"), { ...expense, id: "negative", amount: -10 }));
    await assertFails(updateDoc(doc(owner, "transactions/expense"), { amount: 999 }));
  });
});

describe("Trusted booking and payments", () => {
  it("validates the Apps Script reminder claims against the real Firestore REST API", async () => {
    const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/appointments/private`;
    const original = await (await fetch(url, { headers: { Authorization: "Bearer owner" } })).json();
    const calls: Array<{ url: string; options: any }> = [];
    const context: any = {
      PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => key === "FIREBASE_PROJECT_ID" ? projectId : null }) },
      ScriptApp: { getOAuthToken: () => "owner" }, Logger: { log: () => {} },
      UrlFetchApp: { fetch: (requestUrl: string, options: any) => {
        calls.push({ url: requestUrl.replace("https://firestore.googleapis.com", "http://127.0.0.1:8080"), options });
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ writeResults: [{ updateTime: "mock-version" }] }) };
      } }
    };
    runInNewContext(readFileSync("apps-script/LembretesWhatsApp.js", "utf8"), context);
    context.reservarTentativaLembrete({ id: "private", docPath: original.name, updateTime: original.updateTime });
    const replay = async (call: typeof calls[number]) => fetch(call.url, {
      method: call.options.method.toUpperCase(), headers: { ...call.options.headers, "Content-Type": call.options.contentType }, body: call.options.payload
    });
    const claimed = await replay(calls[0]);
    expect(claimed.status, await claimed.clone().text()).toBe(200);
    const version = (await claimed.json()).writeResults[0].updateTime;
    // A second worker holding the same original version cannot send again.
    expect((await replay(calls[0])).status).toBe(400);
    context.marcarLembreteEnviadoNoFirestore(original.name, "wamid.test", version);
    expect((await replay(calls[1])).status).toBe(200);
    expect((await db.doc("appointments/private").get()).data()).toMatchObject({
      reminderSent: true, reminderState: "accepted", reminderMessageId: "wamid.test"
    });
  });
  it("returns only times and recomputes price, duration and end time", async () => {
    const slots = await availableSlots(db, { date, serviceId: "gel" }, now);
    expect(slots).toContain("14:00");
    expect(slots.every(s => /^\d{2}:\d{2}$/.test(s))).toBe(true);
    const id = await bookAppointment(db, { ...booking, clientName: "Nome enviado anonimamente" }, undefined, now);
    expect((await db.doc(`appointments/${id}`).get()).data()).toMatchObject({ totalPrice: 90, totalDurationMinutes: 60, endTime: "15:00", status: "confirmed" });
    expect((await db.doc("clients/11988887777").get()).data()).toMatchObject({ name: "Cliente", allergies: "Privado", totalVisits: 2, lastVisitDate: "2026-11-01" });
    expect(await availableSlots(db, { date, serviceId: "gel" }, now)).not.toContain("14:00");
  });
  it("commits only one of two overlapping concurrent bookings on an empty day", async () => {
    const result = await Promise.allSettled([
      bookAppointment(db, booking, undefined, now),
      bookAppointment(db, { ...booking, startTime: "14:30", clientPhone: "11977776666" }, undefined, now)
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await db.collection("appointments").where("date", "==", date).get()).size).toBe(1);
  }, 30000);
  it("allows adjacent bookings only after the cleaning interval", async () => {
    await bookAppointment(db, booking, undefined, now);
    await expect(bookAppointment(db, { ...booking, startTime: "15:00" }, undefined, now)).rejects.toMatchObject({ code: "already-exists" });
    await expect(bookAppointment(db, { ...booking, startTime: "15:10" }, undefined, now)).resolves.toBeTypeOf("string");
  });
  it("rejects past dates, closed days, lunch, inactive services and malformed data", async () => {
    for (const data of [
      { ...booking, date: "2026-11-22" }, { ...booking, date: "2026-11-29" },
      { ...booking, startTime: "12:00" }, { ...booking, startTime: "25:00" },
      { ...booking, date: "2026-02-30" }, { ...booking, clientPhone: "123" },
      { ...booking, serviceId: "gel,gel" }
    ]) await expect(bookAppointment(db, data, undefined, now)).rejects.toThrow();
    await db.doc("services/gel").update({ active: false });
    await expect(bookAppointment(db, booking, undefined, now)).rejects.toMatchObject({ code: "failed-precondition" });
  });
  it("rejects a stale or forged quote instead of showing a different confirmed price", async () => {
    await expect(bookAppointment(db, { ...booking, totalPrice: 1 }, undefined, now)).rejects.toMatchObject({ code: "failed-precondition" });
    expect((await db.collection("appointments").where("date", "==", date).get()).empty).toBe(true);
  });
  it("preserves staff blocks with the actual duration and no fake client profile", async () => {
    const id = await bookAppointment(db, { ...booking, serviceId: "bloqueio", endTime: "16:30" }, "member", now);
    expect((await db.doc(`appointments/${id}`).get()).data()).toMatchObject({ totalPrice: 0, totalDurationMinutes: 150 });
    expect((await db.doc("clients/00000000000").get()).exists).toBe(false);
    expect(await availableSlots(db, { date, serviceId: "gel" }, now)).not.toContain("15:00");
    await expect(finishAppointment(db, { id, paymentMethod: "pix" }, "owner")).rejects.toMatchObject({ code: "failed-precondition" });
  });
  it("restricts blocks, status, completion and staff provisioning authorization", async () => {
    await expect(bookAppointment(db, { ...booking, serviceId: "bloqueio", endTime: "16:00" }, "stranger", now)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(changeStatus(db, { id: "private", status: "cancelled" }, "stranger", now)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(finishAppointment(db, { id: "private", paymentMethod: "pix" }, "revoked")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(requireStaff(db, "member", true)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(requireStaff(db, "owner", true)).resolves.toBeUndefined();
    await expect(changeStatus(db, { id: "private", status: "completed" }, "owner", now)).rejects.toMatchObject({ code: "invalid-argument" });
  });
  it("preserves cancelled history and checks conflict before reactivation", async () => {
    const id = await bookAppointment(db, booking, undefined, now);
    await changeStatus(db, { id, status: "cancelled" }, "owner", now);
    const replacement = await bookAppointment(db, booking, undefined, now);
    expect(replacement).not.toBe(id);
    await expect(changeStatus(db, { id, status: "confirmed" }, "owner", now)).rejects.toMatchObject({ code: "already-exists" });
    expect((await db.doc(`appointments/${id}`).get()).data()?.status).toBe("cancelled");
  });
  it("records one income and one visit for concurrent completion and reopening", async () => {
    const id = await bookAppointment(db, booking, undefined, now);
    const data = { id, paymentMethod: "pix" };
    await Promise.all([finishAppointment(db, data, "owner"), finishAppointment(db, data, "owner")]);
    expect((await db.collection("transactions").where("appointmentId", "==", id).get()).size).toBe(1);
    expect((await db.doc("clients/11988887777").get()).data()).toMatchObject({ totalVisits: 3, lastVisitDate: date, nextRecommendedMaintenance: "2026-12-18" });
    await changeStatus(db, { id, status: "confirmed" }, "owner", now);
    await finishAppointment(db, { id, paymentMethod: "cartao" }, "owner");
    expect((await db.collection("transactions").where("appointmentId", "==", id).get()).size).toBe(1);
    expect((await db.doc(`appointments/${id}`).get()).data()?.paymentMethod).toBe("pix");
    expect((await db.doc("clients/11988887777").get()).data()?.totalVisits).toBe(3);
  }, 30000);
  it("rolls back appointment, income and CRM when a write fails", async () => {
    const id = await bookAppointment(db, booking, undefined, now);
    const original = db.runTransaction.bind(db);
    const spy = vi.spyOn(db, "runTransaction").mockImplementationOnce((callback: any) => original((tx: any) => callback(new Proxy(tx, {
      get(target, key) {
        if (key === "create") return () => { throw new Error("Injected write failure"); };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      }
    }))));
    try { await expect(finishAppointment(db, { id, paymentMethod: "pix" }, "owner")).rejects.toThrow("Injected write failure"); }
    finally { spy.mockRestore(); }
    expect((await db.doc(`appointments/${id}`).get()).data()?.status).toBe("confirmed");
    expect((await db.collection("transactions").get()).empty).toBe(true);
    expect((await db.doc("clients/11988887777").get()).data()?.totalVisits).toBe(2);
  });
  it("does not duplicate legacy income with a random ID", async () => {
    const id = await bookAppointment(db, booking, undefined, now);
    await db.doc("transactions/legacy-random").set({ appointmentId: id, type: "income", amount: 90, paymentMethod: "dinheiro" });
    await finishAppointment(db, { id, paymentMethod: "pix" }, "owner");
    expect((await db.collection("transactions").where("appointmentId", "==", id).get()).size).toBe(1);
  });
  it("enforces booking horizon, per-phone active limit, and financial status integrity", async () => {
    const limitBooking = { ...booking, clientPhone: "11944443333" };
    await expect(bookAppointment(db, { ...limitBooking, date: "2027-03-01" }, undefined, now)).rejects.toMatchObject({ code: "invalid-argument" });

    await bookAppointment(db, { ...limitBooking, startTime: "08:00" }, undefined, now);
    await bookAppointment(db, { ...limitBooking, startTime: "10:00" }, undefined, now);
    await bookAppointment(db, { ...limitBooking, startTime: "14:00" }, undefined, now);
    await expect(bookAppointment(db, { ...limitBooking, startTime: "16:00" }, undefined, now)).rejects.toMatchObject({ code: "resource-exhausted" });

    const completedId = await bookAppointment(db, { ...booking, date: "2026-11-27", startTime: "10:00", clientPhone: "11966665555" }, "owner", now);
    await finishAppointment(db, { id: completedId, paymentMethod: "pix" }, "owner");
    await expect(changeStatus(db, { id: completedId, status: "confirmed" }, "member", now)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(changeStatus(db, { id: completedId, status: "cancelled" }, "owner", now)).rejects.toMatchObject({ code: "failed-precondition" });

    const noShowId = await bookAppointment(db, { ...booking, date: "2026-11-27", startTime: "16:00", clientPhone: "11955554444" }, "owner", now);
    await changeStatus(db, { id: noShowId, status: "no_show" }, "member", now);
    await expect(finishAppointment(db, { id: noShowId, paymentMethod: "pix" }, "owner")).rejects.toMatchObject({ code: "failed-precondition" });
  }, 30000);
});
