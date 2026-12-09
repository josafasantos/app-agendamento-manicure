import { useState, useEffect } from "react";
import { MessageSquare, Copy, Check, Send, Save, Loader2, ShieldCheck, Plus, Trash2 } from "lucide-react";
import {
  fetchWhatsAppStatus,
  saveWhatsAppSettings,
  sendTestWhatsAppReminder,
  triggerTomorrowRemindersNow,
  type TemplateVariableKey,
  type WhatsAppStatus
} from "../services/firestoreService";

interface WhatsAppSettingsCardProps {
  isOwner: boolean;
}

const WEBHOOK_URL = "https://southamerica-east1-studio-nails-josafa.cloudfunctions.net/whatsappWebhook";

const VARIABLE_OPTIONS: Array<{ value: TemplateVariableKey; label: string }> = [
  { value: "clientName", label: "Nome da Cliente" },
  { value: "dateFormatted", label: "Data (DD/MM/AAAA)" },
  { value: "startTime", label: "Horário (HH:mm)" },
  { value: "dateTime", label: "Data e Horário (DD/MM/AAAA às HH:mm)" },
  { value: "serviceTitle", label: "Procedimento(s)" },
  { value: "address", label: "Endereço do Estúdio" },
  { value: "confirmationCode", label: "Código de Confirmação" }
];

export function WhatsAppSettingsCard({ isOwner }: WhatsAppSettingsCardProps) {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [apiVersion, setApiVersion] = useState("v22.0");
  const [templateName, setTemplateName] = useState("lembrete_agendamento");
  const [templateLanguage, setTemplateLanguage] = useState("pt_BR");
  const [templateVariables, setTemplateVariables] = useState<TemplateVariableKey[]>([
    "clientName",
    "dateFormatted",
    "startTime",
    "serviceTitle",
    "address"
  ]);
  const [verifyToken, setVerifyToken] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [testPhone, setTestPhone] = useState("");
  const [copied, setCopied] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isTriggering, setIsTriggering] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!isOwner) return;
    fetchWhatsAppStatus()
      .then((data) => {
        setStatus(data);
        setPhoneNumberId(data.phoneNumberId);
        setApiVersion(data.apiVersion || "v22.0");
        setTemplateName(data.templateName || "lembrete_agendamento");
        setTemplateLanguage(data.templateLanguage || "pt_BR");
        if (Array.isArray(data.templateVariables)) {
          setTemplateVariables(data.templateVariables);
        }
      })
      .catch(() => {
        // Silencioso se ainda não houver permissão
      });
  }, [isOwner]);

  if (!isOwner) return null;

  const handleCopyWebhook = async () => {
    await navigator.clipboard.writeText(WEBHOOK_URL);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const applyPreset = (preset: "lembrete" | "appointment" | "hello") => {
    if (preset === "lembrete") {
      setTemplateName("lembrete_agendamento");
      setTemplateLanguage("pt_BR");
      setTemplateVariables(["clientName", "dateFormatted", "startTime", "serviceTitle", "address"]);
    } else if (preset === "appointment") {
      setTemplateName("appointment_confirmed");
      setTemplateLanguage("pt_BR");
      setTemplateVariables(["clientName", "dateTime", "serviceTitle", "confirmationCode"]);
    } else {
      setTemplateName("hello_world");
      setTemplateLanguage("en_US");
      setTemplateVariables([]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      await saveWhatsAppSettings({
        phoneNumberId: phoneNumberId.trim(),
        apiVersion: apiVersion.trim(),
        templateName: templateName.trim(),
        templateLanguage: templateLanguage.trim(),
        templateVariables,
        ...(verifyToken.trim() ? { verifyToken: verifyToken.trim() } : {}),
        ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {})
      });
      setVerifyToken("");
      setAccessToken("");
      setAppSecret("");
      const updated = await fetchWhatsAppStatus();
      setStatus(updated);
      setFeedback({ type: "ok", text: "Credenciais e modelo da Meta salvos com segurança no servidor!" });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Erro ao salvar configurações." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTest = async () => {
    if (!testPhone.trim()) {
      setFeedback({ type: "err", text: "Informe um WhatsApp com DDD para enviar o teste." });
      return;
    }
    setIsTesting(true);
    setFeedback(null);
    try {
      const res = await sendTestWhatsAppReminder(testPhone.trim());
      setFeedback({ type: "ok", text: `Teste aceito pela Meta! ID: ${res.messageId}` });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Falha ao enviar teste." });
    } finally {
      setIsTesting(false);
    }
  };

  const handleTriggerNow = async () => {
    setIsTriggering(true);
    setFeedback(null);
    try {
      const res = await triggerTomorrowRemindersNow();
      setFeedback({
        type: "ok",
        text: `Lote de ${res.date}: ${res.accepted} enviados, ${res.skipped} ignorados, ${res.errors} erros.`
      });
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Erro ao disparar lembretes." });
    } finally {
      setIsTriggering(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl p-5 border border-rose-100 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-600" />
            WhatsApp Automático (Meta Cloud API)
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Envia lembrete todo dia às 09:00 para clientes do dia seguinte e recebe confirmação via Webhook
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold self-start ${
            status?.configured ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {status?.configured ? "Ativo para envio" : "Aguardando credenciais"}
        </span>
      </div>

      {/* URL do Webhook para colar no painel da Meta */}
      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1.5">
        <span className="text-[11px] font-semibold text-slate-700 block">
          URL de Callback do Webhook (cole no painel da Meta):
        </span>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-[11px] bg-white px-2.5 py-2 rounded-lg border border-slate-200 text-slate-700 truncate">
            {WEBHOOK_URL}
          </code>
          <button
            type="button"
            onClick={handleCopyWebhook}
            className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1 shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Copiado" : "Copiar"}
          </button>
        </div>
      </div>

      {status && !status.hasAppSecret && (
        <p role="alert" className="p-3 rounded-xl text-xs font-medium border bg-amber-50 border-amber-200 text-amber-800">
          Aviso de segurança: salve o <strong>App Secret da Meta</strong> abaixo para habilitar o processamento de eventos POST do Webhook.
        </p>
      )}

      {feedback && (
        <p
          role="alert"
          className={`p-3 rounded-xl text-xs font-medium border ${
            feedback.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {feedback.text}
        </p>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Verify Token do Webhook {status?.hasVerifyToken ? "(já salvo — preencha só para trocar)" : "*"}
            </label>
            <input
              type="password"
              required={!status?.hasVerifyToken}
              placeholder={status?.hasVerifyToken ? "••••••••••••" : "Ex: val_brombini_2026"}
              value={verifyToken}
              onChange={(e) => setVerifyToken(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Phone Number ID (Meta)
            </label>
            <input
              type="text"
              placeholder="Ex: 1452793274590912"
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Access Token Permanente {status?.hasAccessToken ? "(já salvo — preencha só para trocar)" : ""}
            </label>
            <input
              type="password"
              placeholder={status?.hasAccessToken ? "••••••••••••" : "EAAG..."}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Versão da Graph API
            </label>
            <input
              type="text"
              placeholder="v22.0"
              value={apiVersion}
              onChange={(e) => setApiVersion(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              App Secret da Meta {status?.hasAppSecret ? "(já salvo — preencha só para trocar)" : "(obrigatório para autenticar POST do webhook)"}
            </label>
            <input
              type="password"
              placeholder={status?.hasAppSecret ? "••••••••••••" : "Chave secreta do app Meta"}
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
        </div>

        {/* Cadastro do Modelo (Template) */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-slate-900">Cadastro do Modelo (Template da Meta)</h4>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset("appointment")}
                className="px-2.5 py-1 bg-white hover:bg-rose-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700"
              >
                appointment_confirmed (4)
              </button>
              <button
                type="button"
                onClick={() => applyPreset("lembrete")}
                className="px-2.5 py-1 bg-white hover:bg-rose-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700"
              >
                lembrete_agendamento (5)
              </button>
              <button
                type="button"
                onClick={() => applyPreset("hello")}
                className="px-2.5 py-1 bg-white hover:bg-rose-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700"
              >
                hello_world (0)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nome exato do Modelo na Meta
              </label>
              <input
                type="text"
                required
                placeholder="Ex: appointment_confirmed"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                className="w-full p-2.5 bg-white rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Idioma do Modelo na Meta
              </label>
              <select
                value={templateLanguage}
                onChange={(e) => setTemplateLanguage(e.target.value)}
                className="w-full p-2.5 bg-white rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="pt_BR">Português (BR) — pt_BR</option>
                <option value="pt_PT">Português (POR) — pt_PT</option>
                <option value="en_US">English (US) — en_US</option>
                <option value="es">Español — es</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Variáveis do corpo do modelo ({templateVariables.length})
              </span>
              {templateVariables.length < 7 && (
                <button
                  type="button"
                  onClick={() => setTemplateVariables((prev) => [...prev, "clientName"])}
                  className="px-2.5 py-1 bg-white hover:bg-rose-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-rose-600 flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Adicionar variável
                </button>
              )}
            </div>

            {templateVariables.length === 0 ? (
              <p className="text-[11px] text-slate-500 bg-white p-2.5 rounded-xl border border-slate-200">
                Nenhuma variável configurada (ideal para modelos sem parâmetros, como <code>hello_world</code>).
              </p>
            ) : (
              <div className="space-y-1.5">
                {templateVariables.map((varKey, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-500 w-10 shrink-0">{`{{${idx + 1}}}`}</span>
                    <select
                      value={varKey}
                      onChange={(e) => {
                        const next = [...templateVariables];
                        next[idx] = e.target.value as TemplateVariableKey;
                        setTemplateVariables(next);
                      }}
                      className="flex-1 p-2 bg-white rounded-lg border border-slate-200 text-xs"
                    >
                      {VARIABLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setTemplateVariables((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                      title="Remover variável"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={isSaving}
            className="px-4 py-2.5 bg-rose-500 hover:bg-rose-600 disabled:bg-slate-300 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Salvar Credenciais e Modelo
          </button>

          <button
            type="button"
            disabled={isTriggering || !status?.configured}
            onClick={handleTriggerNow}
            className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
          >
            {isTriggering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Enviar Lembretes de Amanhã Agora
          </button>
        </div>
      </form>

      {/* Teste rápido */}
      <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row gap-2">
        <input
          type="tel"
          placeholder="WhatsApp para teste (ex: 11999999999)"
          value={testPhone}
          onChange={(e) => setTestPhone(e.target.value)}
          className="flex-1 p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
        <button
          type="button"
          disabled={isTesting || !status?.configured}
          onClick={handleTest}
          className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
        >
          {isTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          Testar Envio
        </button>
      </div>
    </div>
  );
}
