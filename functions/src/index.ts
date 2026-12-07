import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { availableSlots, bookAppointment, changeStatus, finishAppointment, requireStaff } from "./core";

initializeApp();
const db = getFirestore();
const options = { region: "southamerica-east1", maxInstances: 10 };
export const getAvailableSlots = onCall(options, request => availableSlots(db, request.data || {}));
export const createBooking = onCall(options, request => bookAppointment(db, request.data || {}, request.auth?.uid));
export const setBookingStatus = onCall(options, request => changeStatus(db, request.data || {}, request.auth?.uid));
export const completeBooking = onCall(options, request => finishAppointment(db, request.data || {}, request.auth?.uid));
export const createStaff = onCall(options, async request => {
  await requireStaff(db, request.auth?.uid, true);
  const { email, password, name } = request.data || {};
  if (typeof email !== "string" || typeof password !== "string" || password.length < 6 ||
      typeof name !== "string" || !name.trim() || name.length > 120) {
    throw new HttpsError("invalid-argument", "Informe nome, e-mail e uma senha de pelo menos seis caracteres.");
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
