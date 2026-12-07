/**
 * Lembretes D+1: Apps Script -> Firestore privado -> WhatsApp Cloud API.
 * Execute simularLembretesDeAmanha antes de ativar o acionador diário.
 * Uma resposta aceita pela Meta não confirma entrega; entrega exige webhook.
 */
const CONFIG = {
  FIREBASE_PROJECT_ID: PropertiesService.getScriptProperties().getProperty("FIREBASE_PROJECT_ID") || "studio-nails-josafa",
  META_PHONE_NUMBER_ID: PropertiesService.getScriptProperties().getProperty("META_PHONE_NUMBER_ID"),
  META_ACCESS_TOKEN: PropertiesService.getScriptProperties().getProperty("META_ACCESS_TOKEN"),
  META_API_VERSION: PropertiesService.getScriptProperties().getProperty("META_API_VERSION"),
  META_TEMPLATE_NAME: PropertiesService.getScriptProperties().getProperty("META_TEMPLATE_NAME"),
  TIMEZONE: "America/Sao_Paulo"
};

function validarConfiguracaoMeta() {
  if (!CONFIG.META_ACCESS_TOKEN || !/^\d+$/.test(CONFIG.META_PHONE_NUMBER_ID || "") ||
      !/^v\d+\.\d+$/.test(CONFIG.META_API_VERSION || "")) {
    throw new Error("Configure META_ACCESS_TOKEN, META_PHONE_NUMBER_ID e META_API_VERSION nas propriedades do script.");
  }
  if (!/^[a-z0-9_]+$/.test(CONFIG.META_TEMPLATE_NAME || "")) {
    throw new Error("Configure META_TEMPLATE_NAME com o nome exato do template aprovado em pt_BR.");
  }
}

function normalizarTelefone(telefone) {
  let numero = String(telefone || "").replace(/\D/g, "");
  if (numero.length === 10 || numero.length === 11) numero = "55" + numero;
  if (!/^55[1-9]\d\d{8,9}$/.test(numero)) throw new Error("WhatsApp inválido: informe DDD e telefone brasileiro.");
  return numero;
}

function datasDeAmanha(agora) {
  // Soma dias civis do estúdio sem depender do fuso configurado no editor.
  const hoje = Utilities.formatDate(agora || new Date(), CONFIG.TIMEZONE, "yyyy-MM-dd");
  const amanha = new Date(hoje + "T12:00:00Z");
  amanha.setUTCDate(amanha.getUTCDate() + 1);
  return {
    iso: Utilities.formatDate(amanha, CONFIG.TIMEZONE, "yyyy-MM-dd"),
    formatada: Utilities.formatDate(amanha, CONFIG.TIMEZONE, "dd/MM/yyyy")
  };
}

function firestoreUrl() {
  if (!/^[a-z][a-z0-9-]+$/.test(CONFIG.FIREBASE_PROJECT_ID)) throw new Error("Projeto Firebase inválido.");
  return `https://firestore.googleapis.com/v1/projects/${CONFIG.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
}

function requisicaoFirestore(url, options) {
  const response = UrlFetchApp.fetch(url, Object.assign({}, options, {
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    contentType: "application/json",
    muteHttpExceptions: true
  }));
  if (response.getResponseCode() !== 200) {
    const erro = new Error("Firestore HTTP " + response.getResponseCode() + ". Confira o projeto, os escopos e as permissões IAM da conta executora.");
    erro.httpStatus = response.getResponseCode();
    try { erro.apiStatus = JSON.parse(response.getContentText()).error.status; } catch (_) { /* Non-JSON gateway response. */ }
    throw erro;
  }
  return JSON.parse(response.getContentText());
}

function lerDadosEstudio() {
  const document = requisicaoFirestore(firestoreUrl() + "/settings/business", { method: "get" });
  const fields = document.fields || {};
  const studioName = fields.studioName && fields.studioName.stringValue;
  const address = fields.address && fields.address.stringValue;
  if (!studioName || !address) throw new Error("Preencha nome e endereço em settings/business antes de enviar lembretes.");
  return { studioName, address };
}

function buscarAgendamentosDoFirestore(dataFiltro) {
  const results = requisicaoFirestore(firestoreUrl() + ":runQuery", {
    method: "post",
    payload: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: "appointments" }],
      where: { fieldFilter: { field: { fieldPath: "date" }, op: "EQUAL", value: { stringValue: dataFiltro } } }
    } })
  });
  if (!Array.isArray(results)) throw new Error("Resposta inesperada ao consultar a agenda.");
  return results.filter(item => item.document).map(item => {
    const document = item.document;
    const f = document.fields || {};
    return {
      id: document.name.split("/").pop(), docPath: document.name, updateTime: document.updateTime,
      clientName: f.clientName ? f.clientName.stringValue : "Cliente",
      clientPhone: f.clientPhone ? f.clientPhone.stringValue : "",
      startTime: f.startTime ? f.startTime.stringValue : "",
      serviceTitle: f.serviceTitle ? f.serviceTitle.stringValue : "Atendimento",
      serviceId: f.serviceId ? f.serviceId.stringValue : "",
      status: f.status ? f.status.stringValue : "pending",
      reminderSent: !!(f.reminderSent && f.reminderSent.booleanValue),
      reminderState: f.reminderState ? f.reminderState.stringValue : ""
    };
  });
}

function lembreteElegivel(item) {
  return item.status === "confirmed" && item.serviceId !== "bloqueio" && !item.reminderSent &&
    !["processing", "accepted", "review"].includes(item.reminderState);
}

function atualizarLembrete(docPath, fields, updateTime) {
  const prefix = `projects/${CONFIG.FIREBASE_PROJECT_ID}/databases/(default)/documents/appointments/`;
  if (!docPath.startsWith(prefix) || docPath.slice(prefix.length).includes("/")) throw new Error("Documento de agendamento inválido.");
  const result = requisicaoFirestore(firestoreUrl() + ":commit", {
    method: "post", payload: JSON.stringify({ writes: [{
      update: { name: docPath, fields },
      updateMask: { fieldPaths: Object.keys(fields) },
      currentDocument: updateTime ? { updateTime } : { exists: true }
    }] })
  });
  if (!result.writeResults || !result.writeResults[0]?.updateTime) throw new Error("Firestore não confirmou a gravação do lembrete.");
  return result.writeResults[0];
}

function reservarTentativaLembrete(item) {
  if (!item.updateTime) throw new Error("A consulta não retornou a versão do agendamento.");
  try {
    const result = atualizarLembrete(item.docPath, {
      reminderState: { stringValue: "processing" },
      reminderAttemptAt: { stringValue: new Date().toISOString() }
    }, item.updateTime);
    if (!result.updateTime) throw new Error("Firestore não confirmou a versão da tentativa.");
    return result.updateTime;
  } catch (error) {
    // Another worker or the admin changed the appointment since the query.
    if ([404, 409, 412].includes(error.httpStatus) || error.apiStatus === "FAILED_PRECONDITION") {
      Logger.log("Agendamento alterado; tentativa ignorada: " + item.id);
      return null;
    }
    throw error;
  }
}

function enviarMensagemWhatsAppMeta(telefoneComDDD, texto, templateParameters) {
  validarConfiguracaoMeta();
  const numero = normalizarTelefone(telefoneComDDD);
  const payload = { messaging_product: "whatsapp", recipient_type: "individual", to: numero };
  if (templateParameters) {
    if (!Array.isArray(templateParameters) || templateParameters.length !== 5 ||
        templateParameters.some(value => typeof value !== "string" || !value.trim())) {
      throw new Error("O template de lembrete precisa de cinco parâmetros de texto não vazios.");
    }
    payload.type = "template";
    payload.template = {
      name: CONFIG.META_TEMPLATE_NAME, language: { code: "pt_BR" },
      components: [{ type: "body", parameters: templateParameters.map(value => ({ type: "text", text: value })) }]
    };
  } else {
    payload.type = "text";
    payload.text = { preview_url: false, body: texto };
  }
  const response = UrlFetchApp.fetch(`https://graph.facebook.com/${CONFIG.META_API_VERSION}/${CONFIG.META_PHONE_NUMBER_ID}/messages`, {
    method: "post", contentType: "application/json", headers: { Authorization: "Bearer " + CONFIG.META_ACCESS_TOKEN },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const body = JSON.parse(response.getContentText());
  if (status >= 200 && status < 300 && body.messages && typeof body.messages[0]?.id === "string" && body.messages[0].id) {
    return { accepted: true, messageId: body.messages[0].id };
  }
  if (status >= 400 && status < 500 && body.error) {
    Logger.log(`Meta rejeitou a tentativa: HTTP ${status}, código ${body.error.code || "desconhecido"}.`);
    return { accepted: false, errorCode: body.error.code || status };
  }
  // Do not blindly retry when the provider response is inconclusive.
  throw new Error("Resposta inconclusiva da Meta. Confira o envio antes de tentar novamente.");
}

function marcarLembreteEnviadoNoFirestore(docPath, messageId, updateTime) {
  return atualizarLembrete(docPath, {
    reminderSent: { booleanValue: true }, reminderState: { stringValue: "accepted" },
    reminderMessageId: { stringValue: messageId }, reminderSentAt: { stringValue: new Date().toISOString() }
  }, updateTime);
}

function dispararLembretesDeAmanha() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { Logger.log("Outra execução já está em andamento."); return; }
  try { return executarLembretesDeAmanha(); }
  finally { lock.releaseLock(); }
}

function executarLembretesDeAmanha() {
  validarConfiguracaoMeta();
  const inicio = Date.now();
  const datas = datasDeAmanha();
  const studio = lerDadosEstudio();
  const appointments = buscarAgendamentosDoFirestore(datas.iso);
  const resumo = { data: datas.iso, aceitos: 0, ignorados: 0, erros: 0 };
  for (const item of appointments) {
    if (Date.now() - inicio > 240000) { Logger.log("Limite preventivo de execução. Existem registros ainda não processados."); break; }
    if (!lembreteElegivel(item)) { resumo.ignorados++; continue; }
    // Validate locally before recording a claim, so invalid data cannot strand it.
    let phone;
    try { phone = normalizarTelefone(item.clientPhone); }
    catch (_) { resumo.erros++; Logger.log("Telefone inválido no agendamento " + item.id); continue; }
    const parameters = [item.clientName, datas.formatada, item.startTime, item.serviceTitle, studio.address];
    if (parameters.some(value => typeof value !== "string" || !value.trim())) {
      resumo.erros++; Logger.log("Dados incompletos no agendamento " + item.id); continue;
    }
    const version = reservarTentativaLembrete(item);
    if (!version) { resumo.ignorados++; continue; }
    try {
      const result = enviarMensagemWhatsAppMeta(phone, "", parameters);
      if (result.accepted) {
        resumo.aceitos++;
        Logger.log("Meta aceitou agendamento " + item.id + "; messageId=" + result.messageId + ". Entrega ainda não confirmada.");
        marcarLembreteEnviadoNoFirestore(item.docPath, result.messageId, version);
        Logger.log("Aceite registrado no Firestore para agendamento " + item.id + ".");
      } else {
        atualizarLembrete(item.docPath, { reminderState: { stringValue: "failed" }, reminderErrorCode: { stringValue: String(result.errorCode) } }, version);
        resumo.erros++;
        // Account/token errors require intervention instead of repeating for every customer.
        if ([130497, 131031, 190, 200].includes(result.errorCode)) break;
      }
    } catch (error) {
      // Persisted processing state prevents an automatic resend after an uncertain outcome.
      Logger.log("Revisão manual necessária no agendamento " + item.id + ": " + error.message);
      resumo.erros++;
      throw error;
    }
    Utilities.sleep(1500);
  }
  Logger.log(JSON.stringify(resumo));
  return resumo;
}

/** Read-only check: no messages and no database writes. */
function simularLembretesDeAmanha() {
  const datas = datasDeAmanha();
  lerDadosEstudio();
  const items = buscarAgendamentosDoFirestore(datas.iso);
  const resumo = { data: datas.iso, encontrados: items.length, elegiveis: items.filter(lembreteElegivel).length };
  Logger.log(JSON.stringify(resumo));
  return resumo;
}

/** Explicit test send to TEST_PHONE, using the same approved reminder template. */
function testarEnvioManual() {
  validarConfiguracaoMeta();
  const phone = normalizarTelefone(PropertiesService.getScriptProperties().getProperty("TEST_PHONE"));
  const result = enviarMensagemWhatsAppMeta(phone, "", ["Cliente de teste", datasDeAmanha().formatada, "14:00", "Teste de lembrete", "Endereço de teste"]);
  Logger.log(result.accepted ? "Teste aceito pela Meta. Confira o recebimento e o status no painel." : "Teste rejeitado pela Meta. Código: " + result.errorCode);
  return result;
}
