# NASS OS: arquitetura central

Status: **aprovada em 23/12/2026**. Nada foi implementado ainda. Próximo passo: [plano da Etapa 0](etapa-0-plano.md).
Data: 23/12/2026. Base: Shark Forms em `main` (`a25c6e1`).

## 1. Decisões principais

| # | Decisão | Motivo |
|---|---|---|
| D1 | **Um único sistema dividido em módulos** (mesmo repositório, mesmo deploy), não microsserviços | Uma equipe pequena mantém. Os módulos compartilham login, cliente e banco |
| D2 | **Manter Next.js, Supabase e Vercel** | Já atendem aos cinco módulos. Trocar não resolveria nenhum problema atual |
| D3 | **Um banco, com `client_id` em todas as tabelas e isolamento por RLS** | O Shark Forms já usa RLS. Um banco por cliente multiplicaria migrações e custo |
| D4 | **Módulos conversam por eventos gravados no banco**, processados por fila | Se o CRM ou a Meta falhar, a resposta do formulário continua salva |
| D5 | **Fila no próprio Postgres (Supabase Queues)** | Evita contratar Redis ou outro serviço agora |
| D6 | **Os links `/f/<slug>` nunca mudam** | Há anúncios apontando para eles |
| D7 | **IA só age por ferramentas com permissão**, e ações com dinheiro pedem aprovação humana | Limita o estrago de um erro do modelo |

### Tecnologias avaliadas

| Necessidade | Já existe no Shark Forms? | Decisão |
|---|---|---|
| Interface e servidor | Next.js 16, React 19, Tailwind, shadcn/Base UI | Reutilizar |
| Validação | Zod 4 | Reutilizar, também nos eventos e nas ferramentas da IA |
| Banco, login, arquivos | Supabase | Reutilizar |
| Execução após a resposta | `after()` do Next | Reutilizar para velocidade, com a fila como garantia |
| Envio para a Meta | `src/lib/tracking/capi.ts` | Reutilizar o envio; o token sai da variável de ambiente |
| Fila e repetição | Não existe | Supabase Queues (extensão do Postgres) |
| Tarefa agendada | Não existe | `pg_cron`, dentro do Supabase (gratuito), uma vez por minuto |
| Segredos por cliente | Não existe (só variável de ambiente) | Supabase Vault |
| Limite de requisições | Em memória, por instância | Contador no Postgres; Redis só se o volume exigir |
| Modelo de IA | Não existe | Um adaptador único. O fornecedor é escolhido na etapa 4, com teste comparativo |

## 2. Arquitetura geral

```
 Visitante        Equipe NASS        Cliente (leitura)      WhatsApp / Meta
     │                 │                     │                     │
  /f/<slug>            └──── painel ─────────┘              /api/webhooks/*
     │                          │                                  │
┌────▼──────────────────────────▼──────────────────────────────────▼─────┐
│ Next.js na Vercel                                                      │
│  Shark Forms │ CRM │ SDR Agent │ Campaign Manager │ AI Orchestrator    │
│  ────────────────────────── núcleo (core) ──────────────────────────── │
│  clientes · permissões · eventos · fila · segredos · auditoria         │
└────────────────────────────────┬───────────────────────────────────────┘
                                 │
┌────────────────────────────────▼───────────────────────────────────────┐
│ Supabase: Postgres + RLS │ Auth │ Storage │ Queues │ Vault             │
└────────────────────────────────────────────────────────────────────────┘
```

Estrutura de pastas para o código novo:

```
src/modules/
  core/        clientes, permissões, eventos, fila, segredos, auditoria
  crm/         leads, funil, atividades
  sdr/         conversas, qualificação, passagem para humano
  campaigns/   contas, sincronização, métricas
  ai/          orquestrador, ferramentas, aprovações, custos
```

Cada módulo expõe só o seu `index.ts`. Uma regra de lint impede importar arquivos internos de outro módulo.
O código atual do Shark Forms **fica onde está**. Mover pastas não traz ganho e aumenta o risco.

## 3. Comunicação entre módulos

Duas formas, com regra clara:

- **Preciso da resposta agora** (ex.: a tela do lead mostra o formulário): chamada direta ao `index.ts` do módulo.
- **Aconteceu algo que interessa a outros**: evento.

### Eventos

| Evento | Quem gera | Quem consome |
|---|---|---|
| `form.response.completed` | Shark Forms | CRM, webhooks de saída |
| `lead.created` | CRM | SDR Agent, notificações |
| `lead.stage_changed` | CRM | Campaign Manager (retorno de qualidade para a Meta) |
| `conversation.message_received` | SDR | SDR Agent |
| `conversation.handoff_requested` | SDR | CRM, notificações |
| `campaign.metrics_synced` | Campaign Manager | Orquestrador (análises) |
| `ai.approval_requested` | Orquestrador | Notificações |

Formato comum: `id, client_id, type, version, entity_id, payload, occurred_at, correlation_id`.
O `payload` leva **IDs, não dados pessoais**. O consumidor busca o dado com a sua própria permissão.

### Como o Shark Forms entra sem ser reescrito

Um gatilho no banco observa `responses`. Quando o status vira `completed`, ele grava o evento e coloca a tarefa na fila, **na mesma transação**. O endpoint público não muda. O gatilho faz só essas duas inserções, porque um erro nele impediria salvar a resposta.

## 4. Modelo multi-tenant

```
NASS Company (agência, única)
 ├── Cliente A ── formulários, leads, conversas, contas de anúncio, métricas
 ├── Cliente B ── ...
 └── NASS Company (como cliente dela mesma)
```

- Todo registro tem `client_id not null`.
- **Chaves estrangeiras compostas** `(client_id, form_id)`: o banco recusa ligar o lead do cliente A ao formulário do cliente B, mesmo com erro no código.
- Deduplicação de leads **só dentro do mesmo cliente**. A mesma pessoa em dois clientes são dois leads.
- Arquivos em `form-uploads/<client_id>/...`. Os arquivos antigos continuam no caminho atual.
- Endereços do painel: `/c/<cliente>/forms`, `/c/<cliente>/leads`. O cliente vem da URL, então duas abas podem mostrar clientes diferentes sem confusão. As rotas atuais redirecionam.

### Ajustes obrigatórios antes do segundo cliente

1. **Listagem pública de formulários.** Hoje a política `forms_public_read_published` deixa qualquer pessoa com a chave pública listar **todos** os formulários publicados, com título e ID do Pixel. Com um cliente é aceitável; com vários, expõe a carteira. A leitura passa a ser por uma função que exige o slug exato.
2. **Token da Conversions API.** Hoje existe um token padrão em variável de ambiente, usado para qualquer Pixel. Passa a ser um token por cliente, sem token padrão.
3. **`is_admin()` dá acesso a tudo.** É a regra usada em todas as tabelas e nos arquivos. Será substituída por permissão por cliente.

## 5. Banco de dados

Tabelas novas ficam no schema `public`, com prefixo do módulo. Funções de permissão, segredos e fila ficam em um schema `private`, não exposto pela API. Isso corrige a sugestão da auditoria de mover as tabelas atuais para um schema `forms`: mover quebraria todas as consultas existentes sem benefício.

| Módulo | Tabelas |
|---|---|
| Núcleo | `clients`, `agency_members`, `client_members`, `role_permissions`, `integrations`, `events`, `job_runs`, `audit_log` |
| Shark Forms (atuais) | `forms`, `responses`, `form_events`, todas com `client_id` |
| Shark Forms (nova) | `form_versions` |
| CRM | `crm_pipelines`, `crm_stages`, `crm_leads`, `crm_lead_sources`, `crm_activities`, `crm_tasks` |
| SDR | `sdr_agents`, `sdr_conversations`, `sdr_messages`, `sdr_opt_ins` |
| Campanhas | `ads_accounts`, `ads_campaigns`, `ads_sets`, `ads_ads`, `ads_metrics_daily` |
| IA | `ai_runs`, `ai_steps`, `ai_approvals`, `ai_budgets` |

Pontos que evitam retrabalho:

- **`form_versions`**: hoje, ao republicar, a versão anterior é sobrescrita. Se uma pergunta for removida, respostas antigas perdem o título dela. Cada resposta passa a apontar para a versão respondida.
- **De resposta para lead**: no editor, cada pergunta pode ser ligada a um campo do lead (nome, WhatsApp, e-mail). O sistema sugere pelo tipo da pergunta e a equipe confirma.
- **Origem do anúncio**: hoje são capturadas cinco UTMs e o referrer. Para ligar lead a anúncio com segurança, passam a ser capturados também `campaign_id`, `adset_id`, `ad_id` e `fbclid`. Nome de campanha muda; ID não.
- **Valores em centavos inteiros**, com a moeda e o fuso da conta de anúncios.
- **Telefone em formato internacional** (`+5511...`), que é a chave de ligação com o WhatsApp.

### Migração do que existe

1. Criar `clients` com um registro: NASS Company.
2. Adicionar `client_id` aceitando vazio, preencher e só depois tornar obrigatório.
3. Copiar `app_admins` para `agency_members` como `owner`.
4. Publicar o código novo lendo as duas formas e então trocar as políticas.
5. Remover as antigas apenas na etapa seguinte.

Cada passo pode ser desfeito sozinho e o formulário público continua no ar.

## 6. Autenticação

- Continua o Supabase Auth, com e-mail e senha, e cadastro público desligado.
- Entrada **só por convite**, com papel e cliente definidos por quem convida.
- **Recuperação de senha por e-mail** (hoje não existe tela para isso). Exige um serviço de envio de e-mail configurado no Supabase.
- **Segundo fator obrigatório** para `owner` e `admin`.
- As três barreiras atuais continuam: `proxy.ts`, verificação no servidor e RLS.

## 7. Permissões

| Papel | Alcance | Formulários | Leads | Conversas | Campanhas | Integrações e equipe |
|---|---|---|---|---|---|---|
| `owner` | Todos os clientes | Total | Total | Total | Total, aprova gastos | Total |
| `admin` | Todos os clientes | Total | Total | Total | Total, aprova gastos | Total, exceto `owner` |
| `traffic_manager` | Clientes atribuídos | Editar | Ver | Não | Editar, com aprovação | Não |
| `sdr` | Clientes atribuídos | Ver | Editar | Editar | Não | Não |
| `client_viewer` | O próprio cliente | Ver | Ver | Não | Ver | Não |

- O código pergunta por **permissão** (`leads.write`), nunca por papel. Criar um papel novo não exige mexer em telas.
- Uma função no banco devolve os clientes em que o usuário tem cada permissão. RLS e código usam a mesma função.
- `assertAdmin()` vira `assertPermission(clientId, permissão)`. São 11 Server Actions e 7 consultas do painel a adaptar, além da exportação CSV, do editor e da página de configurações.
- Tarefas em segundo plano usam a chave secreta, que **ignora o RLS**. Por isso recebem um acesso ao banco já preso a um `client_id`, e o uso direto da chave fica proibido por lint fora do núcleo.

## 8. APIs internas

| Tipo | Uso | Proteção |
|---|---|---|
| Server Actions | Tudo o que o painel faz | Sessão + permissão + Zod |
| `/api/public/*` | Formulários (como hoje) | Token assinado, limite de requisições, Zod |
| `/api/webhooks/<serviço>` | Entrada da Meta e do WhatsApp | Assinatura do remetente conferida sobre o corpo original |
| `/api/internal/jobs` | Processamento da fila | Segredo do cron, comparação em tempo constante |
| `/api/v1/*` | Acesso de terceiros | **Não criar agora.** Só quando houver um consumidor real |

Webhooks de entrada apenas conferem a assinatura, gravam o ID externo (único) e respondem. O trabalho acontece na fila.

## 9. Filas e tarefas em segundo plano

```
evento gravado ─► fila ─► after() processa na hora
                    └───► cron a cada minuto pega o que sobrou ou falhou
```

- `after()` dá velocidade; o cron dá garantia. Hoje, se a Meta falhar, o evento da Conversions API se perde.
- **Repetição** com espera crescente: 1 min, 5 min, 30 min, 2 h, 12 h. Depois vai para "falhou", com aviso e botão de reprocessar.
- **Sem duplicidade**: cada consumidor registra `(event_id, consumidor)`. Entregar duas vezes não cria dois leads. No WhatsApp, em que o envio não pode ser desfeito, uma falha sem confirmação vai para conferência em vez de repetir.
- **Uma fila por tipo**: `events`, `messages`, `ads_sync`, `ai`. Uma sincronização lenta não atrasa uma mensagem.
- Limite por cliente em cada rodada, para um cliente grande não travar os outros.

Tarefas agendadas: métricas do dia a cada hora; últimos 7 dias uma vez por dia (a Meta corrige números passados); renovação e validade de tokens; limpeza conforme a retenção.

## 10. Módulos

### CRM
Funil configurável por cliente, histórico de atividades, tarefas e origem do lead. Um lead pode ter várias respostas e várias origens, sem perder a primeira.

### SDR Agent
- Canal: **WhatsApp Cloud API oficial**, com um número por cliente.
- Estados: `novo → conversando → qualificado | desqualificado | com humano | sem resposta`.
- Quando alguém da equipe escreve, a IA para na hora e só volta se for religada.
- Fora da janela de 24 horas após a última mensagem do lead, só modelos aprovados pela Meta podem ser enviados.
- Exige opt-in: o formulário ganha uma pergunta de consentimento, e a resposta fica registrada em `sdr_opt_ins`.
- Começa em **modo rascunho**: a IA sugere e uma pessoa envia. O automático é ligado por cliente, depois de medir a qualidade.

### Campaign Manager
- Fase 1, **só leitura**: contas, campanhas, métricas, custo por lead e custo por lead qualificado, que é o número que a Meta sozinha não mostra.
- Fase 2, escrita: pausar, ativar e mudar orçamento, com aprovação e teto por cliente.

### AI Orchestrator
Não é um serviço separado. É a camada que recebe um objetivo, escolhe ferramentas e registra tudo.

- **Ferramentas** são funções dos módulos, com entrada em Zod, permissão exigida e nível de risco.
- **O modelo nunca escolhe o cliente.** O `client_id` é fixado pelo sistema, fora do texto.
- **Mensagem de lead é dado, não ordem.** O agente que lê mensagens não tem acesso a campanhas, a outros leads nem a segredos.
- Níveis: leitura (livre), escrita reversível (registrada), dinheiro ou mensagem em massa (aprovação humana).
- A aprovação guarda os parâmetros exatos e vence em 24 horas. Se algo mudar, pede de novo.
- Orçamento mensal de IA por cliente, limite de passos por execução e um botão que desliga tudo.

## 11. Integrações externas

| Integração | Etapa | Observações |
|---|---|---|
| Meta Conversions API | Existe | Token por cliente, no Vault |
| Meta Marketing API | 3 | Para contas de outras empresas, a Meta exige Acesso Avançado, com App Review e Verificação da Empresa. **Prazo fora do nosso controle: começar cedo** |
| WhatsApp Cloud API | 4 | Um número por cliente, modelos aprovados |
| Modelo de IA | 4 | Adaptador único, com custo registrado por cliente |
| E-mail transacional | 1 | Convites e recuperação de senha |
| Webhooks de saída | 2 | Assinados, para Make, n8n e similares |

Tokens ficam no Vault. A tabela `integrations` guarda só a referência, o status e a validade. O painel mostra "conectado", nunca o token.

**Como ficou nas contas de anúncios (dez/2026):** o token da Marketing API é cifrado pelo servidor (AES-256-GCM) antes de ir ao banco, e a chave fica só na hospedagem. Com o Vault, quem tivesse a chave secreta do Supabase leria o token; assim, uma cópia do banco sozinha não basta. As métricas são consultadas na hora, com cache de 15 minutos, em vez de coletadas por tarefa agendada, para caber no plano gratuito. Detalhes em [meta-ads.md](meta-ads.md).

## 12. Logs, auditoria e privacidade

- **Auditoria** (`audit_log`): quem, quando, em qual cliente, qual ação, antes e depois. Só aceita inserção. Cobre acesso, permissões, exportações, exclusões, integrações, gastos e toda ação da IA.
- **Logs técnicos**: JSON com `client_id` e `correlation_id`, que liga formulário, lead e mensagem. Sem nome, telefone, respostas ou tokens.
- **Tela de operação**: tarefas paradas, falhas e integrações vencendo, com aviso por e-mail.
- **LGPD**: em geral, o cliente é o controlador e a NASS a operadora, o que pede contrato entre as partes. **Confirme com um advogado.** O sistema oferece exportar e excluir os dados de uma pessoa em todos os módulos, e retenção configurável por cliente.

## 13. Estratégia de implantação

- **Três ambientes**: local, homologação e produção, com projetos Supabase separados. Hoje as variáveis da Vercel foram cadastradas para Production **e** Preview, então uma prévia usa o banco real. Isso precisa ser separado primeiro.
- **Fluxo**: branch → testes automáticos → prévia com o banco de homologação → `main` → produção.
- **Migrações** versionadas em `supabase/migrations` e testadas num Postgres em memória (PGlite) antes de ir para o banco real. Primeiro acrescentar, depois trocar, por último remover.
- **Teste de isolamento obrigatório**: dois clientes de teste, e para cada tabela o cliente A tenta ler e alterar dados do B. Se A conseguir acessar qualquer dado de B, o deploy é bloqueado.
- **Liberação por cliente**: cada módulo é ligado primeiro para a NASS, depois para um cliente, depois para todos.
- **Volta atrás**: reverter o deploy na Vercel, sem reverter o banco, porque a migração anterior continua compatível.

### Custos fixos

Decisão de 23/12/2026: **custo zero, sem assinaturas**. O que isso implica:

- **Vercel Hobby**: os [termos](https://vercel.com/docs/limits/fair-use-guidelines) permitem só uso pessoal e não comercial. Usar numa agência contraria essa regra, e a Vercel pode suspender o projeto. Risco aceito ou não pelo dono; o código não depende de nada exclusivo da Vercel.
- **Supabase Free**: [pausa com pouca atividade por 1 semana](https://supabase.com/docs/guides/platform/free-project-pausing), 500 MB de banco, dois projetos ativos (produção e homologação) e sem backup diário incluído. Exportar os dados periodicamente.
- **Fila**: `pg_cron` no próprio banco, em vez do cron da Vercel.
- **Testes**: PGlite e GitHub Actions, sem conta paga.
- **Quando houver WhatsApp e IA (etapa 4)**: esses serviços cobram por uso; reavaliar antes de começar.

## 14. Etapas

| Etapa | Entrega | Pronto quando |
|---|---|---|
| **0. Base** | Homologação, CI, migrações testadas, limite de requisições no banco, `FORM_TOKEN_SECRET` | Uma prévia não alcança o banco de produção |
| **1. Clientes e permissões** | `clients`, papéis, convites, recuperação de senha, auditoria, `client_id` no Shark Forms | Teste de isolamento passa e os links `/f/` atuais seguem funcionando |
| **2. Eventos e CRM** | Fila, `form_versions`, leads, funil, webhooks de saída | Uma resposta vira lead mesmo com uma falha no meio |
| **3. Campanhas (leitura)** | Contas, métricas, custo por lead qualificado | Os números batem com o Gerenciador de Anúncios |
| **4. IA e SDR** | Orquestrador, WhatsApp, modo rascunho e depois automático | Um cliente opera em rascunho com qualidade medida |
| **5. Campanhas (ações)** | Pausar e mudar orçamento com aprovação | Nenhuma ação de gasto sem aprovação registrada |

Durante a etapa 0, iniciar na Meta a Verificação da Empresa e o App Review, porque dependem de análise externa.

## 15. O que fica de fora agora

Microsserviços, Kubernetes, Kafka, um banco por cliente, API pública, aplicativo móvel e domínio próprio por cliente. Nenhum resolve um problema atual, e a estrutura acima não impede adotá-los depois.

**Quando rever**: fila com atraso constante acima de 1 minuto, tarefas que passem do tempo máximo da Vercel, ou um cliente que exija por contrato isolamento físico dos dados.

## 16. Riscos

| Risco | Como reduzir |
|---|---|
| Vazamento entre clientes | RLS, chaves compostas, acesso preso ao cliente, teste automático |
| Derrubar formulários com anúncio no ar | Migração em passos, `/f/` intocado, teste do envio a cada deploy |
| App Review da Meta demorar ou ser recusado | Começar cedo; enquanto isso, importar métricas por planilha |
| IA responder errado a um lead | Modo rascunho, passagem para humano, botão de desligar |
| Número de WhatsApp restringido | Só com opt-in, limite de envio, modelos aprovados |

## Fontes

- [Termos de Serviço da Vercel](https://vercel.com/legal/terms) e [limites do Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- [Preços do Supabase](https://supabase.com/pricing), [pausa de projetos](https://supabase.com/kb/faqs/platform/free-project-pausing), [Queues](https://supabase.com/docs/guides/queues) e [Vault](https://supabase.com/docs/guides/database/vault)
- [Autorização da Marketing API](https://developers.facebook.com/docs/marketing-api/get-started/authorization)
- [Mensagens do WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) e [modelos](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview)

Análise de campanhas (Meta + formulários + CRM): implementada como motor de regras, ver [analise-campanhas.md](analise-campanhas.md).

Otimização de campanhas (propostas, aprovação, execução e autonomia limitada): ver [otimizacao.md](otimizacao.md). A avaliação diária usa o cron da Vercel, e não o `pg_cron`, porque precisa chamar a Meta com o token cifrado.

Prospecção de clínicas (pesquisa, qualificação, conversa e agenda): ver [prospeccao.md](prospeccao.md).

Central de agentes (tarefas, permissões por agente, aprovações, falhas e relatórios): ver [orquestrador.md](orquestrador.md). É um coordenador de regras, sem IA generativa, dentro do mesmo sistema.

Painel central e resumo de cada cliente: ver [painel.md](painel.md).
