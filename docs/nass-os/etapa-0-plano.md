# NASS OS, Etapa 0 (base e segurança): plano de implementação

> **Para quem executar:** use superpowers:executing-plans ou superpowers:subagent-driven-development, tarefa por tarefa. Os passos usam `- [ ]`.

**Objetivo:** separar os ambientes, versionar o banco, testar antes de publicar e tornar o limite de requisições global, sem mudar nada do que o usuário ou o visitante vê.

**Abordagem:** um segundo projeto Supabase (homologação) atende às prévias da Vercel e ao computador local. O build da prévia falha se apontar para produção. As migrações passam para a CLI do Supabase e o limite de requisições vai para o Postgres, com a versão em memória como reserva.

> **Atualização de 23/12/2026, custo zero:** nenhum plano pago. P1 e P2 foram cancelados. No lugar da CLI do Supabase e do pgTAP, as migrações são testadas com PGlite (`tests/db/`). As Tarefas 3, 4 e 5 (código) estão prontas; as que dependem do projeto de homologação e da produção continuam abertas.

**Tecnologias:** as atuais, mais GitHub Actions e PGlite (dependência de desenvolvimento).

**Especificação:** [arquitetura.md](arquitetura.md), seções 9, 13 e 14.

**Pronto quando:** uma prévia não alcança o banco de produção.

## Regras gerais

- Os links `/f/<slug>` e o envio de respostas não podem parar em nenhum momento.
- Nenhuma tarefa altera dados existentes de `forms`, `responses` ou `form_events`.
- Senhas, chaves e tokens são digitados só pelo dono da conta, nunca no chat nem no Git.
- Ordem em produção: primeiro a migração, depois o código.
- Trabalhar na branch `feat/nass-os-etapa-0`. Juntar ao `main` só com aprovação, pois isso publica o site.
- Next.js 16.5: consultar a documentação que vem com o pacote antes de mexer em `next.config.ts` (`AGENTS.md`).
- Textos e comentários em português.

## Pontos de atenção

1. Visitante com o formulário aberto durante a troca do segredo: o envio dele precisa ser aceito (Tarefa 4).
2. Banco lento ou função de limite ausente: o formulário continua recebendo respostas (Tarefa 3).
3. `rateLimit` vira assíncrona: esquecer um `await` desligaria o limite sem erro visível (Tarefa 3, teste em cada rota).
4. Prévia sem a variável de proteção, ou com a URL terminada em `/rest/v1/`: o build precisa falhar, não passar (Tarefa 1).
5. Várias pessoas na mesma rede móvel dividem um IP: bloqueios de gente real precisam aparecer nos logs (Tarefa 3).

## Preparação: só você pode fazer

- ~~**P1.** Vercel Pro~~ e ~~**P2.** Supabase Pro~~: cancelados (custo zero).
- [ ] **P3.** Supabase: criar o projeto `nass-os-homologacao`, região São Paulo. No plano gratuito, que permite dois projetos ativos.
- [ ] **P4.** Meta: iniciar a **Verificação da Empresa**. O prazo não depende de nós e a Etapa 3 precisa dela.

P3 é necessário para as Tarefas 1 e 2. P4 não bloqueia nada nesta etapa.

---

### Tarefa 1: ambientes separados

**Arquivos:**
- Criar: `src/lib/deploy-guard.ts`, `tests/deploy-guard.test.ts`
- Alterar: `next.config.ts`, `.env.example`, `DEPLOY.md`

**Interface:** `assertPreviewIsolated(env: Record<string, string | undefined>): void`. Usa `normalizeSupabaseUrl` de `src/lib/env.ts`.

- [ ] **1. Escrever os testes**

```ts
const PROD = "https://prod.supabase.co";
const preview = { VERCEL_ENV: "preview", PRODUCTION_SUPABASE_URL: PROD };

it("bloqueia prévia apontando para produção, mesmo com sufixo", () => {
  expect(() => assertPreviewIsolated({ ...preview, NEXT_PUBLIC_SUPABASE_URL: `${PROD}/rest/v1/` })).toThrow(/produção/);
});
it("bloqueia prévia sem PRODUCTION_SUPABASE_URL", () => {
  expect(() => assertPreviewIsolated({ VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "https://homolog.supabase.co" })).toThrow(/PRODUCTION_SUPABASE_URL/);
});
it("aceita prévia em homologação", () => {
  expect(() => assertPreviewIsolated({ ...preview, NEXT_PUBLIC_SUPABASE_URL: "https://homolog.supabase.co" })).not.toThrow();
});
it.each(["production", undefined])("não interfere em VERCEL_ENV=%s", (VERCEL_ENV) => {
  expect(() => assertPreviewIsolated({ VERCEL_ENV, NEXT_PUBLIC_SUPABASE_URL: PROD })).not.toThrow();
});
```

- [ ] **2.** `npx vitest run tests/deploy-guard.test.ts` → falha, módulo inexistente.
- [ ] **3.** Implementar e chamar `assertPreviewIsolated(process.env)` no início de `next.config.ts`, com import relativo.
- [ ] **4.** Repetir o comando → passa. `npm run build` local → passa.
- [ ] **5. Você, na Vercel:** deixar as variáveis atuais só em **Production** e cadastrar em **Preview**:

| Variável em Preview | Valor |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | do projeto de homologação |
| `PRODUCTION_SUPABASE_URL` | URL do projeto de produção |
| `META_CAPI_ACCESS_TOKEN` | **não cadastrar**: prévia não envia Lead para a Meta |

- [ ] **6. Você, no computador:** trocar as três variáveis do Supabase no `.env.local` pelas de homologação. Hoje o ambiente local também usa o banco real.
- [ ] **7.** Documentar em `.env.example` e `DEPLOY.md`. Commit: `Separar homologação de produção`.

### Tarefa 2: migrações pela CLI

**Arquivos:**
- Criar: `supabase/config.toml` (via `npx supabase init`)
- Alterar: `package.json`, `README.md`, `DEPLOY.md`
- Remover: `supabase/setup-completo.sql`, cópia das migrações que ficaria desatualizada

**Entrega:** scripts `db:push` (`supabase db push`) e `db:status` (`supabase migration list`).

- [ ] **1.** `npm install --save-dev supabase`, `npx supabase init` e criar os scripts.
- [ ] **2. Você:** `npx supabase login` no terminal.
- [ ] **3. Homologação:** `npx supabase link --project-ref <ref-homologacao>` e `npm run db:push` → as 4 migrações são aplicadas. Criar seu usuário e rodar `supabase/setup-admin.sql` nesse projeto.
- [ ] **4.** Fluxo completo em homologação: login, criar, publicar, responder, ver a resposta.
- [ ] **5. Produção, só leitura:** conferir em **Database → Backups** que há um backup. Vincular o projeto e rodar `npm run db:status` → as 4 migrações aparecem só como locais, porque foram coladas no Editor SQL.
- [ ] **6.** Conferir em produção que as tabelas, a coluna `forms.tracking_settings`, os 2 buckets e as políticas das 4 migrações existem. Se algo faltar, **parar** e relatar.
- [ ] **7. Produção, com sua confirmação:** registrar o que já foi aplicado. O comando só escreve no histórico, não nas tabelas.

```powershell
npx supabase migration repair --status applied 20261203000000 20261204000000 20261205000000 20261206000000
```

- [ ] **8.** `npx supabase db push --dry-run` em produção → nenhuma migração pendente. Voltar o vínculo para homologação, para nenhum comando seguinte atingir produção por engano.
- [ ] **9.** Atualizar os guias. Commit: `Versionar o banco pela CLI do Supabase`.

### Tarefa 3: limite de requisições global

**Arquivos:**
- Criar: `supabase/migrations/20261224000000_rate_limits.sql`, `src/lib/rate-limit.ts`, `tests/rate-limit.test.ts`, `supabase/tests/seguranca.test.sql`
- Alterar: `src/lib/public-api.ts` (retirar o limitador), as 4 rotas em `src/app/api/public/forms/[slug]/`, `src/types/database.ts`, `tests/responses-flow.test.ts` (o mock de `rateLimit`)

**Interfaces:**
- SQL: `public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean`
- TS: `rateLimit(scope: string, ip: string, limit: number, windowMs: number): Promise<boolean>`

Os limites atuais por minuto não mudam: `responses` 60, `events` 120, `meta` 30, `uploads` 20.

- [ ] **1. Criar a migração**

```sql
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.rate_limits (
  key      text primary key,
  count    integer not null,
  reset_at timestamptz not null
);
create index rate_limits_reset_idx on private.rate_limits (reset_at);
alter table private.rate_limits enable row level security;

create function public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare allowed boolean;
begin
  -- Limpeza ocasional: evita uma tarefa agendada só para isso.
  if random() < 0.01 then
    delete from private.rate_limits where reset_at < now() - interval '1 hour';
  end if;
  insert into private.rate_limits as r (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    count    = case when r.reset_at <= now() then 1 else r.count + 1 end,
    reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
  returning r.count <= p_limit into allowed;
  return allowed;
end $$;

revoke execute on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;
```

- [ ] **2. Testes do banco (pgTAP)** em `supabase/tests/seguranca.test.sql`:
  - com limite 2, a 1ª e a 2ª chamadas devolvem `true` e a 3ª devolve `false`;
  - com `reset_at` no passado, a chamada seguinte devolve `true`;
  - `anon` e `authenticated` não executam a função (`42501`);
  - `anon` recebe `42501` ao ler `responses`, `form_events`, `app_admins` e `forms.schema`;
  - um usuário autenticado fora de `app_admins` vê 0 linhas em `forms` e `responses`.
- [ ] **3. Testes do código** em `tests/rate-limit.test.ts`, com `createAdminClient` simulado:
  - devolve o valor que o banco devolveu;
  - a chave enviada é `responses:<hashIp(ip)>` e não contém o IP;
  - se o `rpc` devolver erro ou lançar exceção, usa a memória: com limite 2, resultados `true, true, false`;
  - ao bloquear, registra `console.warn("[rate-limit]", scope)`, sem IP.
- [ ] **4. Teste das rotas:** com `rateLimit` simulado como `async () => false`, cada uma das 4 rotas responde **429** e não grava nada.
- [ ] **5.** `npx vitest run` → os novos testes falham.
- [ ] **6.** Implementar `rateLimit` e usar `await` nas 4 rotas. Prazo de 1 segundo na chamada ao banco; depois disso, vale a memória.
- [ ] **7.** `npx vitest run`, `npm run typecheck` e `npm run lint` → passam.
- [ ] **8.** `npm run db:push` em homologação. Numa prévia, enviar 61 requisições em menos de 1 minuto para `/responses` → a 61ª responde 429.
- [ ] **9.** Commit: `Limite de requisições compartilhado entre instâncias`.

### Tarefa 4: segredo próprio para os formulários

**Arquivos:** alterar `src/lib/form-token.ts`, `tests/phase3-units.test.ts`, `.env.example`, `DEPLOY.md`

**Interface:** as assinaturas de `issueFormToken`, `verifyFormToken` e `hashIp` não mudam.

- [ ] **1. Testes:**
  - com `FORM_TOKEN_SECRET` definido, um token emitido antes dele, com `SUPABASE_SECRET_KEY`, ainda é aceito;
  - o token novo é assinado com `FORM_TOKEN_SECRET`: trocar `SUPABASE_SECRET_KEY` não o invalida;
  - um token assinado com outro segredo é recusado como `invalid`.
- [ ] **2.** Rodar → o primeiro teste falha.
- [ ] **3.** Assinar com `FORM_TOKEN_SECRET || getSecretKey()` e aceitar, na verificação, qualquer um dos dois.
- [ ] **4.** Rodar → passam. Commit: `Aceitar o segredo anterior durante a troca`.
- [ ] **5. Você, depois de publicado:** gerar um valor para Production e outro para Preview e editar `FORM_TOKEN_SECRET` na Vercel, que já existe mas está vazia. Marcar como Sensitive e fazer Redeploy.

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### Tarefa 5: testes antes de publicar

**Arquivos:** criar `.github/workflows/ci.yml`; alterar `package.json` e `vercel.json`

- [ ] **1.** Criar o script `check`: `npm run typecheck && npm run lint && npm run test`.
- [ ] **2.** Em `vercel.json`, usar `"buildCommand": "npm run check && npm run build"`. Assim um teste quebrado impede a publicação. A proteção de branch do GitHub não serve aqui: em repositório privado, ela exige plano pago.
- [ ] **3.** Criar o CI para `pull_request` e `push` no `main`, com permissão `contents: read` e dois jobs:
  - `app`: `npm ci`, `npm run check`;
  - `banco`: `npx supabase start` e `npx supabase test db`. Recria o banco do zero com todas as migrações, sem usar nenhuma chave.
- [ ] **4.** Enviar a branch → os dois jobs passam.
- [ ] **5.** Numa branch descartável, quebrar um teste de propósito → a prévia da Vercel falha. Apagar a branch.
- [ ] **6.** Commit: `Testes automáticos antes de publicar`.

O job `banco` avisa, mas não bloqueia a Vercel. Por isso, migração só vai para produção com ele verde.

### Tarefa 6: publicação

- [ ] **1.** Prévia da branch, em homologação: login, editor, publicar, responder, painel e CSV.
- [ ] **2.** Confirmar que a resposta de teste está em homologação e **não** em produção.
- [ ] **3. Com sua aprovação:** `db push --dry-run` em produção (só `20261224000000`), depois `db push`.
- [ ] **4. Com sua aprovação:** juntar ao `main` e aguardar a publicação.
- [ ] **5.** Em produção: `/f/nass-company-forms` abre, `/dashboard` sem login vai para `/login`, os logs não mostram erro de limite, e uma resposta de teste é gravada (cria um Lead real no Pixel, então será combinada antes).
- [ ] **6.** Fazer o passo 5 da Tarefa 4 e repetir a conferência.
- [ ] **7. Pelo menos 24 horas depois:** retirar de `verifyFormToken` e da assinatura o uso de `SUPABASE_SECRET_KEY`, trocando o primeiro teste da Tarefa 4 pelo inverso. Antes, confirmar que `FORM_TOKEN_SECRET` está preenchida, porque sem ela os formulários param. Commit: `Usar somente FORM_TOKEN_SECRET`.

## Como voltar atrás

| Se falhar | O que fazer |
|---|---|
| Código em produção | **Instant Rollback** na Vercel. A migração pode ficar: o código antigo não a usa |
| Função de limite | Nada urgente: o sistema já usa a memória |
| Troca do segredo | Esvaziar `FORM_TOKEN_SECRET` e fazer Redeploy. Páginas abertas nesse intervalo precisam ser recarregadas |

## Fora desta etapa

- **Fechar a listagem pública de formulários:** Etapa 1, antes do segundo cliente. A função que busca pelo slug muda junto com a separação por cliente.
- **Política completa de conteúdo (CSP):** a auditoria a sugeriu aqui. Pode bloquear o Pixel e os formulários incorporados, então fica para uma entrega própria, começando em modo só de aviso.
- **Remover componentes e dependências sem uso:** sem ganho de segurança.
