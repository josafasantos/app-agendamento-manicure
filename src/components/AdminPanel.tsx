import { useState, useEffect, useMemo } from "react";
import {
  Calendar as CalendarIcon,
  Clock,
  Phone,
  Plus,
  MessageSquare,
  RotateCcw,
  Ban,
  Settings as SettingsIcon,
  Users,
  Wallet,
  TrendingDown,
  TrendingUp,
  ChevronRight,
  Edit2,
  UserPlus
} from "lucide-react";
import { formatCurrency, formatPhone } from "../lib/utils";
import { studioDate } from "../lib/scheduling";
import { calculateFinanceMetrics } from "../lib/finance";
import { getMaintenanceAlertClients } from "../lib/maintenance";
import type { Service, Appointment, ClientProfile, StudioSettings, Transaction } from "../types";
import { CompleteAppointmentModal } from "./CompleteAppointmentModal";
import { ManualAppointmentModal } from "./ManualAppointmentModal";
import { ExpenseModal } from "./ExpenseModal";
import { ClientDetailModal } from "./ClientDetailModal";
import { ServiceModal } from "./ServiceModal";
import { SettingsModal } from "./SettingsModal";
import { AddStaffModal } from "./AddStaffModal";
import { WhatsAppSettingsCard } from "./WhatsAppSettingsCard";
import {
  subscribeAppointments,
  subscribeClients,
  subscribeTransactions,
  updateAppointmentStatus
} from "../services/firestoreService";

interface AdminPanelProps {
  staffRole: "owner" | "staff" | null;
  services: Service[];
  settings: StudioSettings;
  todayStr: string;
}

export default function AdminPanel({ staffRole, services, settings, todayStr }: AdminPanelProps) {
  const [adminTab, setAdminTab] = useState<"agenda" | "clients" | "finance" | "settings">("agenda");
  const [adminSelectedDate, setAdminSelectedDate] = useState(todayStr);

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [agendaError, setAgendaError] = useState("");

  // Modais do painel
  const [activeAppointmentForComplete, setActiveAppointmentForComplete] = useState<Appointment | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualInitialMode, setManualInitialMode] = useState<"appointment" | "block">("appointment");
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [activeClientForDetail, setActiveClientForDetail] = useState<ClientProfile | null>(null);
  const [activeServiceForEdit, setActiveServiceForEdit] = useState<Service | null>(null);
  const [isServiceModalOpen, setIsServiceModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isAddStaffModalOpen, setIsAddStaffModalOpen] = useState(false);

  // Limita transações aos últimos 90 dias para evitar leitura irrestrita no Firestore
  const ninetyDaysAgoStr = useMemo(() => {
    const d = new Date(`${todayStr}T12:00:00-03:00`);
    d.setUTCDate(d.getUTCDate() - 90);
    return studioDate(d);
  }, [todayStr]);

  useEffect(() => {
    setAgendaError("");
    const unsubAppointments = subscribeAppointments(adminSelectedDate, setAppointments, () => {
      setAppointments([]);
      setAgendaError("Não foi possível carregar a agenda. Verifique sua conexão e tente novamente.");
    });
    return () => unsubAppointments();
  }, [adminSelectedDate]);

  useEffect(() => {
    const unsubClients = subscribeClients(setClients);
    const unsubTransactions = subscribeTransactions(setTransactions, ninetyDaysAgoStr);
    return () => {
      unsubClients();
      unsubTransactions();
    };
  }, [ninetyDaysAgoStr]);

  const changeAppointmentStatus = async (id: string, status: Appointment["status"]) => {
    try {
      await updateAppointmentStatus(id, status);
      setAgendaError("");
    } catch (error) {
      setAgendaError(error instanceof Error ? error.message : "Não foi possível atualizar o atendimento.");
    }
  };

  const financeMetrics = useMemo(() => {
    return calculateFinanceMetrics(transactions, todayStr);
  }, [transactions, todayStr]);

  const maintenanceAlertClients = useMemo(() => {
    return getMaintenanceAlertClients(clients, settings.maintenanceCycleDays);
  }, [clients, settings.maintenanceCycleDays]);

  return (
    <div className="space-y-6">
      {agendaError && <p role="alert" className="text-sm text-rose-700">{agendaError}</p>}

      {/* Abas do Painel */}
      <div className="flex bg-white p-1.5 rounded-2xl border border-rose-100 shadow-xs text-xs font-bold overflow-x-auto gap-1 scrollbar-none">
        <button
          onClick={() => setAdminTab("agenda")}
          className={`flex-1 min-w-fit py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 sm:shrink ${
            adminTab === "agenda" ? "bg-rose-500 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Agenda Diária</span>
        </button>

        <button
          onClick={() => setAdminTab("clients")}
          className={`flex-1 min-w-fit py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 sm:shrink ${
            adminTab === "clients" ? "bg-rose-500 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Clientes & Retorno</span>
        </button>

        <button
          onClick={() => setAdminTab("finance")}
          className={`flex-1 min-w-fit py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 sm:shrink ${
            adminTab === "finance" ? "bg-rose-500 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Caixa & Gastos</span>
        </button>

        <button
          onClick={() => setAdminTab("settings")}
          className={`flex-1 min-w-fit py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 sm:shrink ${
            adminTab === "settings" ? "bg-rose-500 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <SettingsIcon className="w-3.5 h-3.5" />
          <span>Estúdio & Serviços</span>
        </button>
      </div>

      {/* ABA 1: AGENDA DIÁRIA */}
      {adminTab === "agenda" && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="bg-white p-2.5 sm:p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-[10px] sm:text-xs block">
                {adminSelectedDate === todayStr ? "Hoje na Agenda" : "No Dia"}
              </span>
              <p className="text-base sm:text-2xl font-bold text-slate-900 mt-0.5 sm:mt-1 truncate">
                {appointments.filter((a) => a.status !== "cancelled").length}{" "}
                <span className="text-[11px] font-normal text-slate-500 hidden sm:inline">clientes</span>
              </p>
              <p className="text-[9px] sm:text-[11px] text-emerald-600 font-medium truncate">Tempo real ativo</p>
            </div>

            <div className="bg-white p-2.5 sm:p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-[10px] sm:text-xs block">Receita Hoje</span>
              <p className="text-base sm:text-2xl font-bold text-slate-900 mt-0.5 sm:mt-1 truncate">
                {formatCurrency(financeMetrics.todayIncome)}
              </p>
              <p className="text-[9px] sm:text-[11px] text-slate-500 truncate">Lançado no caixa</p>
            </div>

            <div className="bg-white p-2.5 sm:p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-[10px] sm:text-xs block">Alertas Retorno</span>
              <p className="text-base sm:text-2xl font-bold text-rose-600 mt-0.5 sm:mt-1 truncate">
                {maintenanceAlertClients.length}{" "}
                <span className="text-[11px] font-normal text-slate-500 hidden sm:inline">chamar</span>
              </p>
              <p className="text-[9px] sm:text-[11px] text-slate-500 truncate">15 a 21 dias</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-rose-100 shadow-xs">
            <div className="flex items-center gap-2">
              <CalendarIcon className="w-4 h-4 text-rose-500" />
              <span className="text-xs font-bold text-slate-700">Ver Agenda:</span>
              <input
                type="date"
                value={adminSelectedDate}
                onChange={(e) => setAdminSelectedDate(e.target.value)}
                className="p-1.5 rounded-lg border border-slate-200 text-xs font-semibold"
              />
              {adminSelectedDate !== todayStr && (
                <button
                  onClick={() => setAdminSelectedDate(todayStr)}
                  className="text-[11px] text-rose-600 underline font-medium"
                >
                  Voltar para Hoje
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setManualInitialMode("appointment");
                  setIsManualModalOpen(true);
                }}
                className="px-3.5 py-2 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all"
              >
                <Plus className="w-3.5 h-3.5" /> Encaixe Manual
              </button>
              <button
                onClick={() => {
                  setManualInitialMode("block");
                  setIsManualModalOpen(true);
                }}
                className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all"
              >
                <Ban className="w-3.5 h-3.5 text-slate-400" /> Bloquear Horário
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Clock className="w-4 h-4 text-rose-500" />
              Horários Marcados para {adminSelectedDate}
            </h3>

            {appointments.length > 0 ? (
              appointments.map((app) => (
                <div
                  key={app.id}
                  className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-rose-200 transition-all"
                >
                  <div className="flex items-start gap-3">
                    <div className="px-2.5 py-1.5 bg-rose-100/70 text-rose-800 rounded-lg text-xs font-bold text-center min-w-[70px]">
                      {app.startTime}
                      <span className="block text-[10px] font-normal text-slate-500">{app.endTime}</span>
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-slate-900">{app.clientName}</h4>
                      <p className="text-xs text-slate-600">{app.serviceTitle}</p>
                      {app.clientPhone && app.clientPhone !== "00000000000" && (
                        <p className="text-[11px] text-slate-400 mt-0.5">{formatPhone(app.clientPhone)}</p>
                      )}
                      {app.notes && (
                        <p className="text-[11px] text-amber-700 font-medium mt-1">Obs: {app.notes}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    <div className="text-left sm:text-right mr-1">
                      {app.totalPrice > 0 && (
                        <span className="text-xs font-bold text-slate-900 block">
                          {formatCurrency(app.totalPrice)}
                        </span>
                      )}
                      <span
                        className={`inline-block text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full mt-0.5 ${
                          app.status === "completed"
                            ? "bg-slate-200 text-slate-700"
                            : app.status === "in_progress"
                            ? "bg-amber-100 text-amber-800"
                            : app.status === "cancelled"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {app.status === "completed"
                          ? "Concluído"
                          : app.status === "in_progress"
                          ? "Na Bancada"
                          : app.status === "cancelled"
                          ? "Cancelado"
                          : "Confirmado"}
                      </span>
                      {app.reminderSent && (
                        <span className="block text-[10px] text-emerald-600 font-medium mt-0.5" title="Lembrete automático enviado para o WhatsApp">
                          ✓ Lembrete {app.reminderDeliveryStatus === "read" ? "lido" : app.reminderDeliveryStatus === "delivered" ? "entregue" : "enviado"}
                        </span>
                      )}
                      {app.clientConfirmed === true && (
                        <span className="block text-[10px] text-emerald-700 font-bold mt-0.5">
                          ✓ Confirmada pela cliente
                        </span>
                      )}
                      {app.clientConfirmed === false && app.clientConfirmationNote && (
                        <span className="block text-[10px] text-amber-700 font-semibold mt-0.5">
                          ⚠ {app.clientConfirmationNote}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 ml-auto sm:ml-0 flex-wrap justify-end">
                      {app.status === "cancelled" && (
                        <button
                          onClick={() => changeAppointmentStatus(app.id, "confirmed")}
                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer"
                          title="Desfazer cancelamento e reativar horário"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
                          Desfazer
                        </button>
                      )}

                      {app.status === "completed" && (
                        <button
                          onClick={() => changeAppointmentStatus(app.id, "confirmed")}
                          className="px-2 py-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg text-xs font-medium flex items-center gap-1 transition-all cursor-pointer"
                          title="Reabrir agendamento"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                          Reabrir
                        </button>
                      )}

                      {app.status !== "completed" && app.status !== "cancelled" && (
                        <>
                          <button
                            onClick={() => setActiveAppointmentForComplete(app)}
                            className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold transition-all shadow-xs"
                            title="Finalizar atendimento e registrar recebimento"
                          >
                            Concluir
                          </button>

                          <button
                            onClick={() => changeAppointmentStatus(app.id, "in_progress")}
                            className="px-2 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-medium"
                            title="Marcar como em atendimento"
                          >
                            Atender
                          </button>

                          <button
                            onClick={() => changeAppointmentStatus(app.id, "cancelled")}
                            className="px-2 py-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-medium"
                            title="Cancelar horário"
                          >
                            Cancelar
                          </button>
                        </>
                      )}

                      {app.clientPhone && app.clientPhone !== "00000000000" && (
                        <a
                          href={`https://wa.me/55${app.clientPhone}`}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg transition-all"
                          title="Chamar no WhatsApp"
                        >
                          <Phone className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-slate-400 text-xs">
                Nenhum agendamento para esta data. Clique em "Encaixe Manual" para adicionar.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ABA 2: CLIENTES & RETORNO */}
      {adminTab === "clients" && (
        <div className="space-y-5">
          <section className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-pink-500" />
                Alertas de Retorno (Ciclo de {settings.maintenanceCycleDays} dias)
              </h3>
              <span className="text-xs text-rose-600 font-semibold">
                {maintenanceAlertClients.length} clientes na janela
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Clientes que realizaram manutenção ou alongamento há mais de {settings.maintenanceCycleDays - 5} dias.
              Envie uma mensagem carinhosa para preencher sua agenda da semana!
            </p>

            <div className="space-y-2.5">
              {maintenanceAlertClients.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-xl border border-pink-100 bg-pink-50/40 flex items-center justify-between"
                >
                  <div>
                    <h4 className="font-bold text-sm text-slate-900">{c.name}</h4>
                    <p className="text-xs text-slate-600">
                      Última visita: <strong>{c.lastVisitDate}</strong> • Formato:{" "}
                      <span className="capitalize">{c.nailShape || "Natural"}</span>
                    </p>
                  </div>

                  <a
                    href={`https://wa.me/55${c.phone}?text=Olá%20${encodeURIComponent(
                      c.name
                    )}!%20Passando%20para%20lembrar%20que%20está%20na%20hora%20da%20sua%20manutenção%20de%20unhas.%20Quer%20garantir%20seu%20horário?`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Avisar no Zap</span>
                  </a>
                </div>
              ))}
              {maintenanceAlertClients.length === 0 && (
                <p className="text-xs text-slate-400 text-center py-4">
                  Nenhuma cliente com manutenção atrasada no momento. Parabéns!
                </p>
              )}
            </div>
          </section>

          <section className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Users className="w-4 h-4 text-rose-500" />
              Ficha Técnica de Clientes ({clients.length})
            </h3>

            <div className="divide-y divide-slate-100">
              {clients.map((c) => {
                const visits = c.totalVisits ?? 0;
                return (
                  <div
                    key={c.id}
                    onClick={() => setActiveClientForDetail(c)}
                    className="py-3 flex items-center justify-between cursor-pointer hover:bg-slate-50 px-2 rounded-xl transition-all"
                  >
                    <div>
                      <h4 className="font-bold text-sm text-slate-900">{c.name}</h4>
                      <p className="text-xs text-slate-500">
                        {formatPhone(c.phone)} • {visits} {visits === 1 ? "visita" : "visitas"} • Formato:{" "}
                        <span className="capitalize">{c.nailShape || "Padrão"}</span>
                      </p>
                      {c.allergies && (
                        <p className="text-[11px] text-amber-600 font-medium">⚠️ {c.allergies}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-slate-400">
                      <span className="text-xs text-rose-600 font-semibold">Abrir Ficha</span>
                      <ChevronRight className="w-4 h-4" />
                    </div>
                  </div>
                );
              })}
              {clients.length === 0 && (
                <p className="text-xs text-slate-400 text-center py-4">
                  Nenhuma cliente registrada ainda. As fichas são geradas automaticamente a cada agendamento!
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ABA 3: CAIXA & GASTOS */}
      {adminTab === "finance" && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-xs">Faturamento Mês</span>
              <p className="text-xl font-bold text-emerald-600 mt-1 flex items-center gap-1">
                <TrendingUp className="w-4 h-4" />
                {formatCurrency(financeMetrics.monthIncome)}
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-xs">Despesas Mês</span>
              <p className="text-xl font-bold text-rose-600 mt-1 flex items-center gap-1">
                <TrendingDown className="w-4 h-4" />
                {formatCurrency(financeMetrics.monthExpense)}
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-xs">Lucro Líquido</span>
              <p className="text-xl font-bold text-slate-900 mt-1">
                {formatCurrency(financeMetrics.netProfit)}
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-rose-100 shadow-xs">
              <span className="text-slate-500 text-xs">Receita Hoje</span>
              <p className="text-xl font-bold text-slate-900 mt-1">
                {formatCurrency(financeMetrics.todayIncome)}
              </p>
            </div>
          </div>

          <div className="bg-white p-3 sm:p-4 rounded-2xl border border-rose-100 shadow-xs grid grid-cols-3 gap-2 text-center text-xs">
            <div>
              <span className="text-slate-500 block text-[10px]">PIX neste mês</span>
              <strong className="text-slate-900 font-bold text-xs sm:text-sm block truncate">{formatCurrency(financeMetrics.pixTotal)}</strong>
            </div>
            <div className="border-x border-slate-100 px-1">
              <span className="text-slate-500 block text-[10px]">Cartão neste mês</span>
              <strong className="text-slate-900 font-bold text-xs sm:text-sm block truncate">{formatCurrency(financeMetrics.cardTotal)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">Dinheiro neste mês</span>
              <strong className="text-slate-900 font-bold text-xs sm:text-sm block truncate">{formatCurrency(financeMetrics.cashTotal)}</strong>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Wallet className="w-4 h-4 text-rose-500" />
                Lançamentos do Caixa (Últimos 90 dias)
              </h3>
              <button
                onClick={() => setIsExpenseModalOpen(true)}
                className="px-3 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" /> Nova Despesa
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {transactions.map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{t.description}</p>
                    <p className="text-[11px] text-slate-400 capitalize">
                      {t.date} • {t.paymentMethod} • {t.category}
                    </p>
                  </div>
                  <span
                    className={`font-bold ${
                      t.type === "income" ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {t.type === "income" ? "+" : "-"} {formatCurrency(t.amount)}
                  </span>
                </div>
              ))}
              {transactions.length === 0 && (
                <p className="text-xs text-slate-400 text-center py-4">
                  Nenhuma transação lançada no caixa ainda.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ABA 4: CONFIGURAÇÕES & CATÁLOGO */}
      {adminTab === "settings" && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <SettingsIcon className="w-4 h-4 text-rose-500" />
                Dados do Estúdio & Expediente
              </h3>
              {staffRole === "owner" ? (
                <button
                  onClick={() => setIsSettingsModalOpen(true)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-600 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all"
                >
                  <Edit2 className="w-3.5 h-3.5" /> Editar Configurações
                </button>
              ) : (
                <span className="text-[11px] text-slate-400 font-medium">Somente proprietária</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-100">
              <div>
                <span className="text-slate-500">Nome do Estúdio:</span>
                <strong className="block text-slate-900">{settings.studioName}</strong>
              </div>
              <div>
                <span className="text-slate-500">Manicure Responsável:</span>
                <strong className="block text-slate-900">{settings.ownerName}</strong>
              </div>
              <div>
                <span className="text-slate-500">WhatsApp de Notificações:</span>
                <strong className="block text-slate-900">{formatPhone(settings.phone)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Endereço de Atendimento:</span>
                <strong className="block text-slate-900">{settings.address}</strong>
              </div>
              <div>
                <span className="text-slate-500">Expediente Diário:</span>
                <strong className="block text-slate-900">
                  {settings.dayStartTime} às {settings.dayEndTime} (Almoço: {settings.lunchStart || "12:00"} às {settings.lunchEnd || "13:00"})
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Intervalo entre Atendimentos:</span>
                <strong className="block text-slate-900">{settings.bufferMinutes} minutos</strong>
              </div>
            </div>
          </div>

          <WhatsAppSettingsCard isOwner={staffRole === "owner"} />

          <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-rose-500" />
                  Acessos da Manicure & Equipe
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Novos acessos ao painel são cadastrados exclusivamente por você aqui dentro
                </p>
              </div>
              <button
                disabled={staffRole !== "owner"}
                onClick={() => setIsAddStaffModalOpen(true)}
                className="px-3.5 py-2 bg-rose-500 hover:bg-rose-600 disabled:bg-slate-300 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm shadow-rose-200 transition-all self-start sm:self-auto cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> Adicionar Profissional
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <SettingsIcon className="w-4 h-4 text-rose-500" />
                Catálogo de Procedimentos ({services.length})
              </h3>
              {staffRole === "owner" ? (
                <button
                  onClick={() => {
                    setActiveServiceForEdit(null);
                    setIsServiceModalOpen(true);
                  }}
                  className="px-3 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" /> Novo Procedimento
                </button>
              ) : (
                <span className="text-[11px] text-slate-400 font-medium">Edição restrita à proprietária</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {services.map((s) => (
                <div
                  key={s.id}
                  onClick={() => {
                    if (staffRole !== "owner") return;
                    setActiveServiceForEdit(s);
                    setIsServiceModalOpen(true);
                  }}
                  className={`p-3.5 rounded-xl border border-slate-100 bg-slate-50/50 flex justify-between items-start transition-all ${
                    staffRole === "owner" ? "hover:border-rose-200 cursor-pointer" : ""
                  }`}
                >
                  <div>
                    <h4 className="font-bold text-sm text-slate-900">{s.title}</h4>
                    <p className="text-xs text-slate-500">{s.description || "Sem descrição"}</p>
                    <span className="text-[11px] text-rose-600 font-medium block mt-1">
                      {s.durationMinutes} min • Categoria: {s.category}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-slate-900 text-sm block">
                      {formatCurrency(s.price)}
                    </span>
                    <span
                      className={`inline-block text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full mt-1 ${
                        s.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {s.active ? "Ativo" : "Pausado"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAIS DO PAINEL */}
      {activeAppointmentForComplete && (
        <CompleteAppointmentModal
          maintenanceCycleDays={settings.maintenanceCycleDays}
          services={services}
          appointment={activeAppointmentForComplete}
          isOpen={true}
          onClose={() => setActiveAppointmentForComplete(null)}
          onSuccess={() => setActiveAppointmentForComplete(null)}
        />
      )}

      {isManualModalOpen && (
        <ManualAppointmentModal
          key={`${manualInitialMode}-${adminSelectedDate}`}
          services={services}
          defaultDate={adminSelectedDate}
          isOpen={true}
          initialMode={manualInitialMode}
          onClose={() => setIsManualModalOpen(false)}
          onSuccess={() => setIsManualModalOpen(false)}
        />
      )}

      {isExpenseModalOpen && (
        <ExpenseModal
          isOpen={true}
          onClose={() => setIsExpenseModalOpen(false)}
          onSuccess={() => setIsExpenseModalOpen(false)}
        />
      )}

      {activeClientForDetail && (
        <ClientDetailModal
          key={activeClientForDetail.id}
          client={activeClientForDetail}
          isOpen={true}
          onClose={() => setActiveClientForDetail(null)}
          onSuccess={() => setActiveClientForDetail(null)}
        />
      )}

      {isServiceModalOpen && (
        <ServiceModal
          key={activeServiceForEdit?.id || "new-service"}
          service={activeServiceForEdit}
          isOpen={true}
          onClose={() => setIsServiceModalOpen(false)}
          onSuccess={() => setIsServiceModalOpen(false)}
        />
      )}

      {isSettingsModalOpen && (
        <SettingsModal
          key={JSON.stringify(settings)}
          settings={settings}
          isOpen={true}
          onClose={() => setIsSettingsModalOpen(false)}
          onSuccess={() => setIsSettingsModalOpen(false)}
        />
      )}

      {isAddStaffModalOpen && (
        <AddStaffModal
          isOpen={true}
          onClose={() => setIsAddStaffModalOpen(false)}
        />
      )}
    </div>
  );
}
