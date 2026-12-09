import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import {
  Calendar as CalendarIcon,
  Clock,
  Sparkles,
  CheckCircle2,
  User,
  ArrowRight,
  Scissors,
  MessageSquare,
  Lock,
  LogOut,
  ArrowLeft,
  Loader2
} from "lucide-react";
import { formatCurrency } from "./lib/utils";
import { endTimeFor, studioDate } from "./lib/scheduling";
import type { Service, StudioSettings } from "./types";
import { InstallPrompt } from "./components/InstallPrompt";
import { LoginModal } from "./components/LoginModal";
import { auth, db } from "./lib/firebase";
import { doc, onSnapshot } from "firebase/firestore";
import { onAuthStateChanged, signOut, type User as FirebaseUser } from "firebase/auth";
import {
  fetchAvailableSlots,
  subscribeServices,
  subscribeSettings,
  createAppointment,
  DEFAULT_SETTINGS
} from "./services/firestoreService";

const AdminPanel = lazy(() => import("./components/AdminPanel"));

export default function App() {
  // Autenticação e Visão
  const [staffRole, setStaffRole] = useState<"owner" | "staff" | null>(null);
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [availabilityError, setAvailabilityError] = useState("");
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"client" | "admin">("client");

  // Dados públicos sincronizados em Tempo Real com Firestore
  const [services, setServices] = useState<Service[]>([]);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);

  // Estado do fluxo da cliente
  const todayStr = studioDate();
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [clientDate, setClientDate] = useState(todayStr);
  const [clientTime, setClientTime] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientNotes, setClientNotes] = useState("");
  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [isBookingLoading, setIsBookingLoading] = useState(false);
  const [lastBookedAppointment, setLastBookedAppointment] = useState<{
    date: string;
    time: string;
    servicesText: string;
    totalPrice: number;
    endTime: string;
  } | null>(null);

  // Access follows a server-managed role document, including revocation while open.
  useEffect(() => {
    let stopAccess: (() => void) | undefined;
    const unsubAuth = onAuthStateChanged(auth, user => {
      stopAccess?.();
      setCurrentUser(null);
      setStaffRole(null);
      if (!user) { setViewMode("client"); return; }
      stopAccess = onSnapshot(doc(db, "staff", user.uid), snapshot => {
        const access = snapshot.data();
        const authorized = access?.active === true && ["owner", "staff"].includes(access.role);
        setCurrentUser(authorized ? user : null);
        setStaffRole(authorized ? access!.role : null);
        if (!authorized) setViewMode("client");
      }, () => { setCurrentUser(null); setStaffRole(null); setViewMode("client"); });
    });
    const unsubServices = subscribeServices(list => {
      setServices(list);
      setSelectedServices(current => {
        const active = current.filter(id => list.some(s => s.id === id && s.active));
        return active.length ? active : list.filter(s => s.active).slice(0, 1).map(s => s.id);
      });
    });
    const unsubSettings = subscribeSettings(setSettings);
    return () => { unsubAuth(); stopAccess?.(); unsubServices(); unsubSettings(); };
  }, []);

  const activeSelectedServices = useMemo(() => {
    return services.filter((s) => s.active && selectedServices.includes(s.id));
  }, [services, selectedServices]);

  const totalPrice = useMemo(() => {
    return activeSelectedServices.reduce((acc, curr) => acc + curr.price, 0);
  }, [activeSelectedServices]);

  const totalDuration = useMemo(() => {
    return activeSelectedServices.reduce((acc, curr) => acc + curr.durationMinutes, 0);
  }, [activeSelectedServices]);

  const toggleService = (id: string) => {
    if (selectedServices.includes(id)) {
      if (selectedServices.length > 1) {
        setSelectedServices(selectedServices.filter((s) => s !== id));
      }
    } else {
      setSelectedServices([...selectedServices, id]);
    }
  };

  const selectedServiceIds = activeSelectedServices.map(s => s.id).join(",");

  // Public visitors receive times only; the server validates again at commit.
  useEffect(() => {
    let cancelled = false;
    let pending = false;
    setAvailableSlots([]);
    setClientTime("");
    setSlotsLoading(true);
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const slots = selectedServiceIds ? await fetchAvailableSlots(clientDate, selectedServiceIds) : [];
        if (!cancelled) {
          setAvailableSlots(slots);
          setAvailabilityError("");
          setClientTime(current => slots.includes(current) ? current : slots[0] || "");
        }
      } catch {
        if (!cancelled) {
          setAvailableSlots([]); setClientTime("");
          setAvailabilityError("Não foi possível consultar os horários. Verifique sua conexão e tente novamente.");
        }
      } finally {
        pending = false;
        if (!cancelled) setSlotsLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    window.addEventListener("focus", refresh);
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [clientDate, selectedServiceIds, totalDuration, settings, bookingConfirmed]);

  const handleClientBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) {
      setBookingError("Por favor, informe seu nome.");
      return;
    }

    const cleanedPhone = clientPhone.replace(/\D/g, "");
    if (cleanedPhone.length < 10 || cleanedPhone.length > 11) {
      setBookingError("Por favor, informe um WhatsApp válido com DDD (ex: 11 99999-9999).");
      return;
    }

    if (activeSelectedServices.length === 0) {
      setBookingError("Por favor, selecione pelo menos um procedimento antes de continuar.");
      return;
    }

    if (slotsLoading || !availableSlots.includes(clientTime)) {
      setBookingError("Por favor, selecione um horário disponível.");
      return;
    }

    setIsBookingLoading(true);
    setBookingError("");

    try {
      const endTime = endTimeFor(clientTime, totalDuration);
      const servicesText = activeSelectedServices.map((s) => s.title).join(" + ");

      await createAppointment({
        clientName: clientName.trim(),
        clientPhone: cleanedPhone,
        serviceId: activeSelectedServices.map((s) => s.id).join(","),
        serviceTitle: servicesText,
        totalPrice,
        totalDurationMinutes: totalDuration,
        date: clientDate,
        startTime: clientTime,
        endTime,
        notes: clientNotes.trim()
      });

      setLastBookedAppointment({
        date: clientDate,
        time: clientTime,
        endTime,
        servicesText,
        totalPrice
      });

      setIsBookingLoading(false);
      setBookingConfirmed(true);
    } catch (err: unknown) {
      setIsBookingLoading(false);
      const e = err as { message?: string };
      setBookingError(e.message || "Erro ao confirmar agendamento. Tente outro horário.");
    }
  };

  const openWhatsAppConfirmation = () => {
    if (!lastBookedAppointment) return;
    const text = encodeURIComponent(
      `Olá! Meu nome é ${clientName}. Acabei de agendar pelo seu app:\n💅 *Serviço:* ${lastBookedAppointment.servicesText}\n📅 *Data:* ${lastBookedAppointment.date}\n⏰ *Horário:* ${lastBookedAppointment.time}\n💰 *Valor:* ${formatCurrency(lastBookedAppointment.totalPrice)}\n\nAguardo a confirmação! 😊`
    );
    window.open(`https://wa.me/55${settings.phone}?text=${text}`, "_blank", "noopener,noreferrer");
  };

  const getGoogleCalendarUrl = () => {
    if (!lastBookedAppointment) return "#";
    const startIso = `${lastBookedAppointment.date.replace(/-/g, "")}T${lastBookedAppointment.time.replace(":", "")}00`;
    const endIso = `${lastBookedAppointment.date.replace(/-/g, "")}T${lastBookedAppointment.endTime.replace(":", "")}00`;
    const title = encodeURIComponent(`Unha: ${lastBookedAppointment.servicesText} - ${settings.studioName}`);
    const details = encodeURIComponent(`Atendimento com ${settings.ownerName}. Endereço: ${settings.address}`);
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${startIso}/${endIso}&ctz=America%2FSao_Paulo&details=${details}&location=${encodeURIComponent(settings.address)}`;
  };

  return (
    <div className="min-h-screen bg-rose-50/40 text-slate-800 pb-16">
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-rose-100 shadow-xs">
        <div className="max-w-4xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 pr-2">
            <img
              src="/favicon.svg"
              alt={settings.studioName}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl shadow-rose-200 shadow-md object-contain shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-bold text-base sm:text-lg text-slate-900 leading-tight truncate">{settings.studioName}</h1>
              <p className="text-[11px] sm:text-xs text-rose-600 font-medium truncate">Por {settings.ownerName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <InstallPrompt />

            {!currentUser ? (
              <button
                onClick={() => setIsLoginModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-600 rounded-full text-xs font-semibold border border-slate-200 hover:border-rose-200 transition-all shadow-xs"
                title="Acesso da manicure"
              >
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden sm:inline">Área da Manicure</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                {viewMode === "client" ? (
                  <button
                    onClick={() => setViewMode("admin")}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-full text-xs font-bold shadow-xs transition-all"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Meu Painel</span>
                  </button>
                ) : (
                  <button
                    onClick={() => setViewMode("client")}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-full text-xs font-semibold transition-all"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Ver Agendamento</span>
                  </button>
                )}

                <button
                  onClick={async () => {
                    await signOut(auth);
                    setViewMode("client");
                  }}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-all"
                  title="Sair do painel"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-6">
        {availabilityError && <p role="alert" className="mb-4 text-sm text-rose-700">{availabilityError}</p>}

        {viewMode === "client" || !currentUser ? (
          <div className="space-y-6">
            {!bookingConfirmed ? (
              <>
                <div className="bg-linear-to-r from-rose-500 to-pink-500 rounded-3xl p-6 sm:p-8 text-white shadow-lg shadow-rose-500/20">
                  <span className="inline-block px-3 py-1 bg-white/20 backdrop-blur-md rounded-full text-xs font-medium mb-3">
                    Agendamento em Tempo Real
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Suas unhas impecáveis</h2>
                  <p className="text-rose-100 text-sm mt-1 max-w-lg">
                    Escolha seus procedimentos abaixo e reserve seu horário com facilidade. Sem filas e sem espera no WhatsApp.
                  </p>
                </div>

                {bookingError && (
                  <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs font-semibold">
                    {bookingError}
                  </div>
                )}

                <form onSubmit={handleClientBooking} className="space-y-6">
                  <section className="bg-white rounded-2xl p-5 border border-rose-100/80 shadow-xs">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                        <Scissors className="w-5 h-5 text-rose-500" />
                        1. Selecione os Procedimentos
                      </h3>
                      <span className="text-xs text-rose-600 font-medium">Combine opcionais</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {services.filter((s) => s.active).map((service) => {
                        const isSelected = selectedServices.includes(service.id);
                        return (
                          <div
                            key={service.id}
                            onClick={() => toggleService(service.id)}
                            className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex justify-between items-start ${
                              isSelected
                                ? "border-rose-500 bg-rose-50/50"
                                : "border-slate-100 hover:border-rose-200 bg-white"
                            }`}
                          >
                            <div className="space-y-1 pr-2">
                              <h4 className="font-semibold text-sm text-slate-900">{service.title}</h4>
                              {service.description && (
                                <p className="text-xs text-slate-500 leading-relaxed">{service.description}</p>
                              )}
                              <div className="flex items-center gap-2 text-xs text-rose-600 font-medium pt-1">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{service.durationMinutes} min</span>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-bold text-slate-900 text-sm">
                                {formatCurrency(service.price)}
                              </span>
                              <div
                                className={`w-5 h-5 rounded-full mt-2 ml-auto flex items-center justify-center ${
                                  isSelected ? "bg-rose-500 text-white" : "border border-slate-300"
                                }`}
                              >
                                {isSelected && <CheckCircle2 className="w-4 h-4" />}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-4 p-3.5 bg-rose-50/70 rounded-xl flex items-center justify-between text-xs text-rose-950 font-medium">
                      <span>
                        Duração combinada: <strong>{totalDuration} minutos</strong>
                      </span>
                      <span>
                        Valor total: <strong className="text-sm text-rose-600">{formatCurrency(totalPrice)}</strong>
                      </span>
                    </div>
                  </section>

                  <section className="bg-white rounded-2xl p-5 border border-rose-100/80 shadow-xs space-y-4">
                    <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <CalendarIcon className="w-5 h-5 text-rose-500" />
                      2. Escolha o Dia e Horário Disponível
                    </h3>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Data do Atendimento</label>
                      <input
                        type="date"
                        min={todayStr}
                        value={clientDate}
                        onChange={(e) => setClientDate(e.target.value)}
                        className="w-full p-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Horários Livres (calculados para {totalDuration} min de atendimento)
                      </label>
                      {availableSlots.length > 0 ? (
                        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                          {availableSlots.map((time) => {
                            const isSelected = clientTime === time;
                            return (
                              <button
                                key={time}
                                type="button"
                                onClick={() => setClientTime(time)}
                                className={`py-2 text-xs font-semibold rounded-lg border transition-all ${
                                  isSelected
                                    ? "bg-rose-500 text-white border-rose-500 shadow-xs scale-102"
                                    : "border-slate-200 bg-white text-slate-700 hover:border-rose-300"
                                }`}
                              >
                                {time}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-4 bg-slate-50 border border-slate-200 text-slate-500 rounded-xl text-xs text-center">
                          Nenhum horário livre com duração de {totalDuration} min nesta data. Selecione outro dia acima.
                        </div>
                      )}
                    </div>
                  </section>

                  <section className="bg-white rounded-2xl p-5 border border-rose-100/80 shadow-xs space-y-3">
                    <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <User className="w-5 h-5 text-rose-500" />
                      3. Seus Dados de Contato
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Seu Nome Completo</label>
                        <input
                          type="text"
                          required
                          placeholder="Ex: Maria Eduarda"
                          value={clientName}
                          onChange={(e) => setClientName(e.target.value)}
                          className="w-full p-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp com DDD</label>
                        <input
                          type="tel"
                          required
                          placeholder="Ex: 11999999999"
                          value={clientPhone}
                          onChange={(e) => setClientPhone(e.target.value)}
                          className="w-full p-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Observações ou Alergias (Opcional)
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: Alergia a algum esmalte, unha roída, etc."
                        value={clientNotes}
                        onChange={(e) => setClientNotes(e.target.value)}
                        className="w-full p-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                      />
                    </div>
                  </section>

                  <button
                    type="submit"
                    disabled={isBookingLoading || slotsLoading || !availableSlots.includes(clientTime)}
                    className="w-full py-4 bg-rose-500 hover:bg-rose-600 disabled:bg-slate-300 text-white font-bold rounded-2xl shadow-lg shadow-rose-500/25 flex items-center justify-center gap-2 transition-all active:scale-[0.99]"
                  >
                    {isBookingLoading ? (
                      <span>Gravando Agendamento...</span>
                    ) : (
                      <>
                        <span>Confirmar Agendamento</span>
                        <ArrowRight className="w-5 h-5" />
                      </>
                    )}
                  </button>
                </form>
              </>
            ) : (
              <div className="bg-white rounded-3xl p-8 border border-rose-100 shadow-sm text-center max-w-md mx-auto space-y-6">
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-sm">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Agendamento Confirmado!</h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Obrigada, <strong>{clientName}</strong>! Seu horário foi salvo no sistema.
                  </p>
                </div>

                {lastBookedAppointment && (
                  <div className="bg-slate-50 p-4 rounded-2xl text-left text-xs space-y-2 border border-slate-100">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Procedimento:</span>
                      <span className="font-semibold text-slate-800">{lastBookedAppointment.servicesText}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Data e Hora:</span>
                      <span className="font-semibold text-slate-800">
                        {lastBookedAppointment.date} às {lastBookedAppointment.time}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Local:</span>
                      <span className="font-semibold text-slate-800">{settings.address}</span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-200">
                      <span className="text-slate-700 font-bold">Valor Estimado:</span>
                      <span className="font-bold text-rose-600">
                        {formatCurrency(lastBookedAppointment.totalPrice)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <button
                    onClick={openWhatsAppConfirmation}
                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all text-xs"
                  >
                    <MessageSquare className="w-4 h-4" />
                    Avisar Manicure no WhatsApp
                  </button>

                  <a
                    href={getGoogleCalendarUrl()}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full py-3 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-semibold rounded-xl flex items-center justify-center gap-2 transition-all text-xs"
                  >
                    <CalendarIcon className="w-4 h-4 text-blue-500" />
                    Adicionar ao Google Agenda
                  </a>

                  <button
                    onClick={() => {
                      setBookingConfirmed(false);
                      setClientName("");
                      setClientPhone("");
                      setClientNotes("");
                    }}
                    className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 font-medium rounded-xl text-xs transition-all"
                  >
                    Fazer Outro Agendamento
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-16 text-rose-500 gap-2 text-xs font-semibold">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Carregando painel da manicure...</span>
              </div>
            }
          >
            <AdminPanel
              staffRole={staffRole}
              services={services}
              settings={settings}
              todayStr={todayStr}
            />
          </Suspense>
        )}
      </main>

      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        onSuccess={() => setViewMode("admin")}
      />

      <footer className="mt-12 text-center text-xs text-slate-400">
        <p>© {settings.studioName} • Agendamento & Gestão de Manicure</p>
        {!currentUser && (
          <button
            onClick={() => setIsLoginModalOpen(true)}
            className="mt-1 text-slate-400 hover:text-rose-600 transition-colors underline text-[11px]"
          >
            Acesso da Manicure
          </button>
        )}
      </footer>
    </div>
  );
}
