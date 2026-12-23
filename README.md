# Meu Form Builder

Aplicação privada para criar formulários, publicar links e acompanhar respostas.
Stack: Next.js 16 (App Router, Cache Components), TypeScript, Tailwind v4, shadcn/ui (Base UI), Supabase, Zod, React Hook Form, Framer Motion e dnd-kit.

## Configuração (uma vez)

1. **Banco de dados.** No Supabase, abra **SQL Editor** e execute, nesta ordem, todo o conteúdo de:
   - `supabase/migrations/20261203000000_initial_schema.sql` (tabelas e RLS);
   - `supabase/migrations/20261204000000_storage.sql` (buckets `form-assets` para logo/imagens e
     `form-uploads`, privado, para arquivos enviados pelos respondentes);
   - `supabase/migrations/20261205000000_responses_antispam.sql` (índices do limite anti-spam e dos filtros);
   - `supabase/migrations/20261206000000_tracking.sql` (configuração de rastreamento por formulário).
2. **Sua conta.** Em **Authentication → Users → Add user**, crie seu usuário (e-mail e senha) marcando *Auto Confirm*.
3. **Autorização.** Abra `supabase/setup-admin.sql`, troque `SEU_EMAIL_AQUI` pelo seu e-mail e execute-o no SQL Editor.
   A consulta final deve retornar uma linha.
4. **Bloquear cadastros.** Em **Authentication → Sign In / Providers**, desative *Allow new users to sign up*.
5. **Variáveis.** Copie `.env.example` para `.env.local` e preencha com os dados de **Project Settings → API Keys**.
6. Rode `npm run dev` e acesse http://localhost:3000.

A página **Configurações** do painel mostra se a integração está correta.

## Segurança

- O painel exige login (`src/proxy.ts`). Cada consulta e cada Server Action verifica novamente se o usuário está em `app_admins` (`src/lib/auth.ts`).
- O RLS está ativo em todas as tabelas. Só `is_admin()` dá acesso de leitura e escrita.
- O público (`anon`) lê apenas formulários com `status = 'published'`, e só as colunas de publicação (`published_schema`, `published_design_settings`, título, descrição, slug, pixel).
- `responses` e `form_events` não têm nenhuma permissão pública. As gravações passam pelos endpoints `POST /api/public/forms/:slug/responses` e `/events`, que validam tudo com Zod contra o schema publicado e usam a chave secreta apenas no servidor (`src/lib/supabase/admin.ts`, protegido por `server-only`).

## Meta Pixel e Conversions API

- Configure por formulário no editor, aba **Rastreamento** (ID do Pixel, ativar/desativar, eventos, consentimento).
- O Pixel carrega somente em `/f/:slug`, e só depois do consentimento quando exigido. Nada é carregado no painel.
- Eventos: `PageView` (acesso), `ViewContent` (formulário exibido, 1× por sessão), `Lead` (resposta concluída e aceita pelo servidor), `Contact` (quando a pergunta de contato escolhida foi respondida). Parâmetros enviados: só `content_name` (título) e `content_category`.
- Conversions API: ligue na aba Rastreamento e defina `META_CAPI_ACCESS_TOKEN` no servidor. Os eventos usam o mesmo `event_id` do navegador (`pv.*`, `vc.*`, `lead.<resposta>`, `contact.<resposta>`) para deduplicação.
- No Gerenciador de Eventos, desative a **correspondência avançada automática** do Pixel para que o Meta não leia campos do formulário.

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento |
| `npm run dev:local` | App com banco de testes em memória, sem conta nem internet |
| `npm run build` | Build de produção |
| `npm test` | Testes unitários (Vitest) |
| `npm run lint` | ESLint |
| `npm run typecheck` | Verificação de tipos |
