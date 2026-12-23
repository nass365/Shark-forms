# Publicação em produção (GitHub + Vercel + Supabase)

Pré-requisito: o Supabase já configurado (migrações, usuário administrador e `setup-admin.sql`), como no README.

## 1. GitHub

1. Instale o Git: https://git-scm.com/download/win (opções padrão). Feche e reabra o terminal.
2. Crie um repositório **privado** e vazio em https://github.com/new (sem README, sem .gitignore).
3. Na pasta do projeto:

```powershell
git init
git add .
git status
```

   Confira na lista que **não** aparecem `.env.local`, `.next/` nem `node_modules/` (o `.gitignore` já os exclui).

```powershell
git commit -m "Primeira versão"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/SEU_REPOSITORIO.git
git push -u origin main
```

## 2. Vercel

1. Em https://vercel.com/new, entre com o GitHub e importe o repositório.
2. Framework: **Next.js** (detectado). Não altere os comandos de build.
3. Em **Environment Variables**, cadastre (ambiente *Production*; repita em *Preview* se for usar):

| Variável | Valor | Sensível? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://SEU-PROJETO.supabase.co` (sem `/rest/v1`) | não |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | não |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` | **sim** (marque *Sensitive*) |
| `NEXT_PUBLIC_SITE_URL` | `https://SEU-PROJETO.vercel.app` (ou seu domínio) | não |
| `FORM_TOKEN_SECRET` | texto aleatório longo (opcional) | **sim** |
| `META_CAPI_ACCESS_TOKEN` | token da Conversions API (opcional) | **sim** |

   Nunca crie variáveis secretas com o prefixo `NEXT_PUBLIC_`.
4. Clique em **Deploy**. As funções rodam em São Paulo (`gru1`, definido em `vercel.json`), perto do Supabase.
5. Depois de saber a URL definitiva, ajuste `NEXT_PUBLIC_SITE_URL` e faça **Redeploy** (variáveis `NEXT_PUBLIC_` entram no build).

## 3. Supabase: URL de produção

Em **Authentication → URL Configuration**:

- **Site URL**: `https://SEU-PROJETO.vercel.app` (ou o domínio próprio).
- **Redirect URLs**: adicione `https://SEU-PROJETO.vercel.app/**` e, para desenvolvimento, `http://localhost:3000/**`.

O login é por e-mail e senha (sem links mágicos nem OAuth), então não há rota de callback; a Site URL vale para e-mails do Supabase.
Confirme também que **Allow new users to sign up** está desativado.

## 4. Domínio próprio (opcional)

1. Vercel → Project → **Settings → Domains** → adicione o domínio e siga as instruções de DNS.
2. Atualize `NEXT_PUBLIC_SITE_URL`, a **Site URL** e as **Redirect URLs** do Supabase para o novo domínio e faça Redeploy.
3. Republicar formulários não é necessário: os links usam `/f/<slug>` no domínio configurado.

## 5. Atualização com o CRM (NASS OS)

A ordem importa: fora dela, os links `/f/...` podem parar.

1. **Homologação primeiro:** repita os passos abaixo num segundo projeto Supabase gratuito.
2. Exporte uma cópia dos dados (o plano gratuito não inclui backup diário).
3. Ative a extensão **pg_cron** em Database → Extensions (processa a fila de respostas a cada minuto).
4. No SQL Editor, rode nesta ordem: `20261224000000_rate_limits.sql`, `20261225000000_nass_core.sql`, `20261226000000_crm.sql`, `20261226120000_meta_ads.sql`, `20261226180000_campaign_analysis.sql`, `20261226200000_optimizer.sql`, `20261227100000_prospecting.sql`, `20261227200000_orchestrator.sql` e `20261227300000_panel.sql` (as três últimas têm data posterior à do passo 6, mas rodam antes). O site atual continua funcionando.
5. Publique o código (`main`).
6. Confira um link `/f/...` e o login. Só então rode `20261227000000_close_public_form_listing.sql`.

Para experimentar sem tocar em nada real: `npm run dev:local` (http://localhost:3100, contas em `scripts/local-supabase/seed.mjs`).

## 6. Conferência após o deploy

- `https://SEU-DOMINIO/dashboard` sem login → redireciona para `/login`.
- Login com a conta administradora → dashboard; outra conta → "sem permissão".
- **Configurações** no painel mostra a integração OK.
- Abra um formulário publicado em `/f/<slug>` numa janela anônima e no celular; envie; a resposta aparece em **Respostas**.
- Meta Pixel: siga a seção de testes do README (Pixel Helper e "Testar eventos"). No Gerenciador de Eventos, adicione o domínio de produção nas configurações do Pixel, se usar lista de domínios permitidos.
