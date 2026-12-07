import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const properties = { META_ACCESS_TOKEN:"test-token", META_PHONE_NUMBER_ID:"123456", META_API_VERSION:"v25.0", META_TEMPLATE_NAME:"lembrete", TEST_PHONE:"11999999999" };
const project = "studio-nails-josafa";
const path = `projects/${project}/databases/(default)/documents/appointments/test`;
const response = (status: number, body: unknown) => ({getResponseCode:()=>status,getContentText:()=>JSON.stringify(body)});
const appointment = (overrides: Record<string, unknown> = {}) => ({
  id:"test",docPath:path,updateTime:"2026-11-23T12:00:00.000000Z",clientName:"Cliente",clientPhone:"11999999999",startTime:"14:00",serviceTitle:"Gel",serviceId:"gel",status:"confirmed",reminderSent:false,reminderState:"", ...overrides
});

function script(props: Record<string,string> = properties) {
  const fetch = vi.fn((_url: string, _options: any) => response(200,{writeResults:[{updateTime:"2026-11-23T12:00:01Z"}]}));
  const releaseLock = vi.fn();
  const context: any = {
    PropertiesService:{getScriptProperties:()=>({getProperty:(key:string)=>props[key] || null})},
    UrlFetchApp:{fetch},ScriptApp:{getOAuthToken:()=>"test-oauth"},Logger:{log:vi.fn()},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock})},
    Utilities:{sleep:vi.fn(),formatDate:(date:Date,zone:string,pattern:string)=>{
      const parts = new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
      const get=(key:string)=>parts.find(p=>p.type===key)!.value;
      return pattern === "yyyy-MM-dd" ? `${get("year")}-${get("month")}-${get("day")}` : `${get("day")}/${get("month")}/${get("year")}`;
    }}
  };
  runInNewContext(readFileSync("apps-script/LembretesWhatsApp.js","utf8"),context);
  return {context,fetch,releaseLock};
}

function batch(items: any[]) {
  const fixture=script();
  fixture.context.lerDadosEstudio=vi.fn(()=>({studioName:"Estúdio",address:"Endereço real"}));
  fixture.context.buscarAgendamentosDoFirestore=vi.fn(()=>items);
  return fixture;
}

describe("Apps Script - lembretes WhatsApp",()=>{
  it("autentica consulta e filtra a data no servidor",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(200,[]));
    expect(context.buscarAgendamentosDoFirestore("2026-11-24")).toEqual([]);
    const [url,options]=fetch.mock.calls[0];
    expect(url).toContain(":runQuery");
    expect(options.headers.Authorization).toBe("Bearer test-oauth");
    expect(JSON.parse(options.payload).structuredQuery.where.fieldFilter.value.stringValue).toBe("2026-11-24");
  });
  it("propaga erro de consulta em vez de simular agenda vazia",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(403,{error:{status:"PERMISSION_DENIED"}}));
    expect(()=>context.buscarAgendamentosDoFirestore("2026-11-24")).toThrow("Firestore HTTP 403");
  });
  it("extrai a versão e o estado persistido de cada agendamento",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(200,[{document:{name:path,updateTime:"version",fields:{reminderState:{stringValue:"processing"}}}}]));
    expect(context.buscarAgendamentosDoFirestore("2026-11-24")[0]).toMatchObject({updateTime:"version",reminderState:"processing"});
  });
  it("usa o endereço cadastrado no app",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(200,{fields:{studioName:{stringValue:"Estúdio"},address:{stringValue:"Endereço real"}}}));
    expect(context.lerDadosEstudio()).toEqual({studioName:"Estúdio",address:"Endereço real"});
  });
  it("recusa envio quando faltam credenciais ou telefone",()=>{
    const missing=script({});expect(()=>missing.context.testarEnvioManual()).toThrow("Configure");expect(missing.fetch).not.toHaveBeenCalled();
    const noPhone=script({...properties,TEST_PHONE:""});expect(()=>noPhone.context.testarEnvioManual()).toThrow("WhatsApp inválido");expect(noPhone.fetch).not.toHaveBeenCalled();
  });
  it("normaliza telefone formatado, internacional e DDD 55",()=>{
    const {context}=script();
    expect(context.normalizarTelefone("(11) 99999-9999")).toBe("5511999999999");
    expect(context.normalizarTelefone("+55 11 99999-9999")).toBe("5511999999999");
    expect(context.normalizarTelefone("55999999999")).toBe("5555999999999");
    expect(()=>context.normalizarTelefone("00000000000")).toThrow();
  });
  it("calcula D+1 com mudança de mês e ano no fuso do estúdio",()=>{
    const {context}=script();
    expect(context.datasDeAmanha(new Date("2027-01-01T01:00:00Z"))).toEqual({iso:"2027-01-01",formatada:"01/01/2027"});
    expect(context.datasDeAmanha(new Date("2026-11-30T22:00:00Z"))).toEqual({iso:"2026-12-01",formatada:"01/12/2026"});
  });
  it("testa o mesmo template de cinco parâmetros e guarda o ID aceito",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(200,{messages:[{id:"wamid.test"}]}));
    expect(context.testarEnvioManual()).toEqual({accepted:true,messageId:"wamid.test"});
    const payload=JSON.parse(fetch.mock.calls[0][1].payload);
    expect(payload.type).toBe("template");expect(payload.template.language.code).toBe("pt_BR");
    expect(payload.template.components[0].parameters).toHaveLength(5);
    expect(fetch.mock.calls[0][0]).toBe("https://graph.facebook.com/v25.0/123456/messages");
  });
  it("preserva o código de rejeição 130497",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(403,{error:{code:130497}}));
    expect(context.testarEnvioManual()).toEqual({accepted:false,errorCode:130497});
  });
  it("não considera HTTP 200 sem message ID uma confirmação",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(200,{}));
    expect(()=>context.testarEnvioManual()).toThrow("inconclusiva");
  });
  it("valida o template antes de enviar",()=>{
    const {context,fetch}=script();
    expect(()=>context.enviarMensagemWhatsAppMeta("11999999999","",["incompleto"])).toThrow("cinco parâmetros");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reserva a tentativa usando a versão lida do Firestore",()=>{
    const {context,fetch}=script();expect(context.reservarTentativaLembrete(appointment())).toBe("2026-11-23T12:00:01Z");
    const [url,options]=fetch.mock.calls[0];
    expect(url).toContain(":commit");
    expect(JSON.parse(options.payload).writes[0].currentDocument.updateTime).toBe("2026-11-23T12:00:00.000000Z");
    expect(options.headers.Authorization).toBe("Bearer test-oauth");
    expect(JSON.parse(options.payload).writes[0].update.fields.reminderState.stringValue).toBe("processing");
  });
  it("ignora uma versão alterada antes do envio",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(400,{error:{status:"FAILED_PRECONDITION"}}));
    expect(context.reservarTentativaLembrete(appointment())).toBe(null);
  });
  it("não esconde erros de permissão ao registrar uma tentativa",()=>{
    const {context,fetch}=script();fetch.mockReturnValue(response(403,{error:{status:"PERMISSION_DENIED"}}));
    expect(()=>context.reservarTentativaLembrete(appointment())).toThrow("Firestore HTTP 403");
  });
  it("marca aceite com ID e propaga falhas de gravação",()=>{
    const {context,fetch}=script();context.marcarLembreteEnviadoNoFirestore(path,"wamid.test","version");
    const fields=JSON.parse(fetch.mock.calls[0][1].payload).writes[0].update.fields;
    expect(fields.reminderMessageId.stringValue).toBe("wamid.test");expect(fields.reminderState.stringValue).toBe("accepted");
    fetch.mockReturnValue(response(403,{}));expect(()=>context.marcarLembreteEnviadoNoFirestore(path,"wamid.test","version")).toThrow();
  });
  it("ignora cancelados, bloqueios e tentativas já aceitas ou pendentes de revisão",()=>{
    const {context}=script();
    for(const values of [{status:"cancelled"},{serviceId:"bloqueio"},{reminderSent:true},{reminderState:"processing"},{reminderState:"accepted"},{reminderState:"review"}]) expect(context.lembreteElegivel(appointment(values))).toBe(false);
    expect(context.lembreteElegivel(appointment())).toBe(true);
  });
  it("simula a consulta sem enviar ou gravar",()=>{
    const {context,fetch}=batch([appointment(),appointment({reminderState:"processing"})]);
    expect(context.simularLembretesDeAmanha()).toMatchObject({encontrados:2,elegiveis:1});
    expect(fetch).not.toHaveBeenCalled();
  });
  it("executa consulta, reserva, envio e marcação nessa ordem",()=>{
    const {context,fetch,releaseLock}=batch([appointment()]);
    fetch.mockReturnValueOnce(response(200,{writeResults:[{updateTime:"claim-version"}]})).mockReturnValueOnce(response(200,{messages:[{id:"wamid.test"}]})).mockReturnValueOnce(response(200,{writeResults:[{updateTime:"marked"}]}));
    expect(context.dispararLembretesDeAmanha()).toMatchObject({aceitos:1,erros:0});
    expect(JSON.parse(fetch.mock.calls[0][1].payload).writes[0].update.fields.reminderState.stringValue).toBe("processing");
    expect(fetch.mock.calls[1][0]).toContain("graph.facebook.com");
    expect(JSON.parse(fetch.mock.calls[2][1].payload).writes[0].update.fields.reminderMessageId.stringValue).toBe("wamid.test");
    expect(releaseLock).toHaveBeenCalled();
  });
  it("interrompe após falha de marcação e libera o lock",()=>{
    const {context,fetch,releaseLock}=batch([appointment(),appointment({id:"second"})]);
    fetch.mockReturnValueOnce(response(200,{writeResults:[{updateTime:"claim-version"}]})).mockReturnValueOnce(response(200,{messages:[{id:"wamid.test"}]})).mockReturnValueOnce(response(403,{}));
    expect(()=>context.dispararLembretesDeAmanha()).toThrow("Firestore HTTP 403");
    expect(fetch).toHaveBeenCalledTimes(3);expect(releaseLock).toHaveBeenCalled();
  });
  it("não envia quando a versão do agendamento mudou",()=>{
    const {context,fetch}=batch([appointment()]);fetch.mockReturnValue(response(400,{error:{status:"FAILED_PRECONDITION"}}));
    expect(context.dispararLembretesDeAmanha()).toMatchObject({aceitos:0,ignorados:1});expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("registra rejeição e para o lote em caso de bloqueio da conta",()=>{
    const {context,fetch}=batch([appointment(),appointment({id:"second"})]);
    fetch.mockReturnValueOnce(response(200,{writeResults:[{updateTime:"claim-version"}]})).mockReturnValueOnce(response(403,{error:{code:130497}})).mockReturnValueOnce(response(200,{writeResults:[{updateTime:"failed-version"}]}));
    expect(context.dispararLembretesDeAmanha()).toMatchObject({aceitos:0,erros:1});expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetch.mock.calls[2][1].payload).writes[0].update.fields.reminderErrorCode.stringValue).toBe("130497");
  });
  it("pula telefones inválidos sem interromper os demais",()=>{
    const {context,fetch}=batch([appointment({clientPhone:"123"}),appointment({reminderSent:true})]);
    expect(context.dispararLembretesDeAmanha()).toMatchObject({erros:1,ignorados:1});expect(fetch).not.toHaveBeenCalled();
  });
  it("não executa outro acionador simultâneo",()=>{
    const {context,fetch}=script();context.LockService.getScriptLock=()=>({tryLock:()=>false});
    context.dispararLembretesDeAmanha();expect(fetch).not.toHaveBeenCalled();
  });
});
