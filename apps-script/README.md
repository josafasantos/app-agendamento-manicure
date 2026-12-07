# Lembretes pelo WhatsApp

O script usa a API oficial da Meta. Custos e restrições dependem da conta e das
regras da Meta; a confirmação HTTP indica aceitação do envio, não entrega.

## Configuração

1. Revogue o token anteriormente gravado no código. Ele pode permanecer no
   histórico do Git. Gere uma nova credencial para o uso autorizado.
2. Copie `LembretesWhatsApp.js` e as configurações de `appsscript.json` para um
   projeto Apps Script. Confirme o projeto Google Cloud e habilite a API Cloud
   Firestore quando solicitado pelo erro de configuração da API.
3. Nas propriedades do script, configure `META_ACCESS_TOKEN`,
   `META_PHONE_NUMBER_ID`, `META_API_VERSION` (uma versão suportada pela Meta,
   no formato `vNN.N`) e `META_TEMPLATE_NAME`. Para teste manual, configure
   `TEST_PHONE` com DDD. Opcionalmente, use `FIREBASE_PROJECT_ID` para substituir
   o projeto padrão `studio-nails-josafa`. Nenhum segredo deve ir para os arquivos.
4. Crie e aprove um template de lembrete em português (`pt_BR`) com cinco
   parâmetros no corpo, nesta ordem: nome, data, horário, procedimento e endereço.
   Tanto os disparos agendados quanto `testarEnvioManual` usam esse template.
   O template de exemplo em inglês da Meta não tem necessariamente a mesma
   quantidade de parâmetros e não pode ser substituído somente pelo nome.
5. Confira `FIREBASE_PROJECT_ID` e preencha nome/endereço nas configurações do
   próprio app (`settings/business`). O script lê o endereço desse documento,
   sem manter uma cópia de exemplo no código.
6. Autorize os escopos do manifesto. As chamadas ao Firestore usam
   `ScriptApp.getOAuthToken()` e o escopo `datastore`. A conta que cria o acionador
   precisa de permissão IAM para ler/gravar Firestore no projeto, por exemplo
   `roles/datastore.user`. Tokens OAuth do Google são avaliados por IAM; essas
   chamadas não dependem de tornar a coleção pública nas Security Rules.
7. Execute `simularLembretesDeAmanha`: ela consulta configurações e agenda e
   informa data, quantidade encontrada e quantidade elegível, sem enviar
   mensagens nem modificar documentos. Erros de permissão interrompem a
   execução em vez de parecerem uma agenda vazia.
8. Execute `testarEnvioManual` apenas quando quiser enviar um teste ao seu
   `TEST_PHONE`. Ela usa dados fictícios e não marca agendamentos reais.
9. Após confirmar o teste, crie o acionador diário para
   `dispararLembretesDeAmanha`. Ele executa como a conta que criou o acionador;
   essa conta precisa das permissões IAM citadas acima.

## Exemplo de template de utilidade

Nome sugerido: `lembrete_agendamento`, idioma `pt_BR`, com parâmetros posicionais
no corpo. Submeta o conteúdo à aprovação da Meta antes de usá-lo:

> Olá, {{1}}! Lembramos do seu agendamento em {{2}}, às {{3}}.
> Procedimento: {{4}}. Endereço: {{5}}.
> Responda para confirmar sua presença ou solicitar uma alteração.

A aprovação da empresa e a aprovação do template são verificações distintas.
Uma empresa em análise, isoladamente, não explica a causa exata do erro 130497.
Consulte o motivo informado pela Meta na conta. O script não remove restrições.

## Confiabilidade

A consulta filtra a data no servidor. Leituras e marcações usam autenticação.
Um lock impede duas execuções simultâneas do mesmo projeto Apps Script. O script
verifica a resposta HTTP da marcação e informa falhas nos logs.

Antes do envio, o script registra `reminderState: processing` com a versão
`updateTime` lida na consulta. Se outro processo alterar o agendamento, a
pré-condição falha e aquela tentativa não é enviada. Após a aceitação, grava
`reminderState: accepted`, `reminderMessageId`, `reminderSent` e `reminderSentAt`.
O campo legado `reminderSent` indica aceite para evitar repetição, não entrega.

Não existe transação única entre a Meta e o Firestore. Em caso de timeout,
interrupção ou falha ao marcar o aceite, o estado `processing` fica persistido e
impede repetição automática. Isso prioriza evitar duplicação: uma tentativa
interrompida antes de enviar também precisará de conferência manual. Não há
liberação automática após um prazo.

Confira o status na Meta antes de alterar o registro. Se confirmar que a mensagem
não foi enviada, `reminderSent: false` e `reminderState: failed` permitem nova
tentativa no próximo disparo que consultar aquela data. Se ela já foi aceita,
registre o ID e preserve `reminderSent: true`. A consulta diária seleciona somente
o dia seguinte; um lembrete de data já passada exige tratamento manual.

Rejeições HTTP explícitas são registradas como `failed`, com
`reminderErrorCode`. Erros de conta como 130497 interrompem o lote. Falhas de
entrega que chegam depois por webhook não são recebidas por este script: ele
não possui um endpoint de webhook. O ID salvo permite correlacionar o evento
no painel da Meta; confirmar entrega automaticamente exige integrar o webhook.

Para respeitar o limite de execução do Apps Script, o lote para preventivamente
após quatro minutos e informa quando existem registros ainda não processados.

Testes locais com respostas simuladas estão em `LembretesWhatsApp.test.ts` e
rodam por `npm test` na raiz, sem enviar mensagens ou acessar contas reais.

## Referências

- [Propriedades do Apps Script](https://developers.google.com/apps-script/guides/properties)
- [Autenticação da API REST do Firestore](https://firebase.google.com/docs/firestore/use-rest-api)

- [Pré-condições de gravação do Firestore](https://firebase.google.com/docs/firestore/reference/rest/v1/Precondition)
- [Envio de mensagens e janela de atendimento](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)

- [Gravação com pré-condição por commit](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/commit)
