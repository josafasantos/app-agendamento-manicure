import type { Service, StudioSettings } from "../types";

export const DEFAULT_SETTINGS: StudioSettings = {
  ownerName: "Valquiria Brombini",
  studioName: "Espaço Val Brombini",
  phone: "11999999999",
  address: "Rua das Flores, 123 - Centro",
  workDays: [1, 2, 3, 4, 5, 6], // Segunda a Sábado
  dayStartTime: "08:00",
  dayEndTime: "19:00",
  lunchStart: "12:00",
  lunchEnd: "13:00",
  bufferMinutes: 10,
  cancelLimitHours: 12,
  maintenanceCycleDays: 20
};

export const INITIAL_SERVICES: Omit<Service, "id">[] = [
  {
    title: "Alongamento em Fibra de Vidro",
    description: "Aplicação completa com cutilagem e esmaltação básica",
    price: 160,
    durationMinutes: 120,
    category: "alongamento",
    active: true
  },
  {
    title: "Manutenção de Alongamento (Gel/Fibra)",
    description: "Nivelamento, troca de formato e esmaltação",
    price: 110,
    durationMinutes: 90,
    category: "manutencao",
    active: true
  },
  {
    title: "Banho de Gel na Unha Natural",
    description: "Fortalecimento com camada protetora de gel",
    price: 90,
    durationMinutes: 75,
    category: "natural",
    active: true
  },
  {
    title: "Cutilagem & Esmaltação Tradicional (Mão)",
    description: "Cuidado clássico completo com hidratação",
    price: 45,
    durationMinutes: 45,
    category: "natural",
    active: true
  },
  {
    title: "Nail Art / Francesinha Especial",
    description: "Decoração artística manual ou encapsulada",
    price: 25,
    durationMinutes: 20,
    category: "adicional",
    active: true
  }
];

