# Backend seguro do estúdio

Os agendamentos e as fichas permanecem nas coleções existentes. Não é necessário
publicar cópias da agenda nem migrar ou apagar reservas para usar este backend.
O navegador consulta `getAvailableSlots`, que retorna somente horários. Reservas,
mudanças de status e recebimentos usam funções com validação no servidor.

## Preparação e publicação

1. Revogue na Meta o token que estava no script anterior. Remover do arquivo não
   invalida a credencial nem elimina cópias no histórico do Git.
2. Use Node.js 22 e uma versão atual do Firebase CLI. Cloud Functions exige o
   plano Blaze para publicação; testes locais não exigem ativar faturamento.
3. Execute `npm ci` na raiz, `npm ci --prefix functions` e `npm run build:backend`.
4. Localize o UID da conta proprietária existente no Firebase Authentication.
   Caso ainda não exista, crie a conta no Console e configure sua senha por e-mail.
   A tela pública de primeiro acesso agora envia redefinição de senha e não cria
   contas privilegiadas.
5. Em um terminal confiável, com Application Default Credentials autorizadas no
   projeto, execute:

   ```powershell
   npm --prefix functions run setup-owner -- SEU_PROJECT_ID UID_DA_PROPRIETARIA
   ```

   O script verifica o usuário e cria `staff/UID` com `role: owner` e `active: true`.
   Somente inicializa configurações e serviços de exemplo se ainda estiverem
   ausentes. Confira endereço, WhatsApp, catálogo e preços antes da abertura.
   Não coloque credenciais administrativas em variáveis `VITE_*` nem no Git.
6. Para preservar contas existentes da equipe, crie pelo Console documentos
   `staff/UID` com `role: staff` e `active: true`. Novos acessos são cadastrados pela
   proprietária no painel. Para revogar acesso, defina `active: false`; o app
   acompanha essa alteração. Não há gravação de permissões pelo navegador.
7. Publique backend e regras antes da interface, em uma janela curta de manutenção:

   ```powershell
   firebase deploy --only functions,firestore:rules --project SEU_PROJECT_ID
   npm run build
   firebase deploy --only hosting --project SEU_PROJECT_ID
   ```

   As regras bloqueiam versões antigas do app que tentem escrever diretamente
   na agenda. Não publique somente o frontend ou somente as regras e deixe a
   outra parte desatualizada. As funções ficam em `southamerica-east1`.

## Verificação

```powershell
npm test
npm run build
npm run build:backend
npm run test:security
```

`test:security` usa o projeto fictício `demo-studio-security`. Requer Java e o
Firebase CLI. O teste recusa execução sem o emulador em `127.0.0.1:8080` e nunca
usa credenciais de produção. Se o emulador já estiver aberto nessa porta:

```powershell
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
npm run test:integration
```

São verificados acesso anônimo/indevido/revogado, edição autorizada de CRM e
catálogo, despesas, concorrência de reservas, cancelamento e reativação,
repetição de recebimentos e rollback de falhas. A consulta pública é atualizada
a cada 30 segundos e ao retornar à janela; o commit sempre revalida o horário.

## Dados antigos e limites

- Receitas antigas com IDs aleatórios são reconhecidas por `appointmentId` para
  evitar cobrar novamente após reabrir um atendimento. Reabrir preserva o
  recebimento; não representa estorno financeiro.
- Visitas e receitas novas são registradas atomicamente. Contagens e datas de
  visita antigas podem já estar incorretas; revise-as antes de uma correção
  histórica. Nenhum dado histórico foi apagado ou reescrito automaticamente.
- As consultas e reservas públicas continuam sem login. A validação protege
  integridade e privacidade, mas não verifica posse do telefone. App Check e
  limitação de abuso podem ser configurados conforme a operação do estúdio.
- A automação do Apps Script requer configuração separada, descrita no README
  daquela pasta. Não a execute com a credencial antiga.

## Referências oficiais

- [Transações e lotes](https://firebase.google.com/docs/firestore/manage-data/transactions)
- [Permissões por função](https://firebase.google.com/docs/firestore/solutions/role-based-access)
- [Testes de regras no emulador](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
- [Publicação e plano Blaze](https://firebase.google.com/docs/functions/get-started)
