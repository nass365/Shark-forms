# Contas de anúncios da Meta

O painel consulta contas, campanhas, conjuntos, anúncios, criativos e métricas pela Marketing API v27.0. Por padrão a conexão é **só de leitura**. Pausar e mudar orçamento só existem na [otimização](otimizacao.md), que exige uma conexão à parte, com permissão de edição. Nada cria nem exclui anúncios.

## Como funciona

1. Dono ou administrador da agência abre **Integrações → Conectar com a Meta** e entra no site da própria Meta. Nenhuma senha passa pelo sistema.
2. As contas autorizadas aparecem na lista. Cada uma é atribuída a um cliente; até lá, não aparece no painel de cliente nenhum.
3. Em **Cliente → Campanhas**, veem os dados o dono, o administrador, o gestor de tráfego e o próprio cliente. O papel de atendimento (SDR) não vê.

Conta de cliente: peça que ele dê à agência acesso **de visualização** à conta no Gerenciador de Negócios. Nunca peça a senha.

## Configurar o app da Meta

1. Em [developers.facebook.com/apps](https://developers.facebook.com/apps), crie um app ligado ao portfólio da agência, com a Marketing API e o Login do Facebook.
2. Em **URIs de redirecionamento do OAuth válidos**, cadastre `https://SEU-DOMINIO/api/integrations/meta/callback`.
3. Em **Solicitação de exclusão de dados** (URL de callback), use `https://SEU-DOMINIO/api/webhooks/meta/data-deletion`.
4. Peça só a permissão **`ads_read`**. Se uma conexão de leitura vier com `ads_management`, ela é recusada. No Login para Empresas, crie uma configuração só com `ads_read` e informe o ID em `META_LOGIN_CONFIG_ID`.
5. Cadastre na hospedagem, como sensíveis: `META_APP_ID`, `META_APP_SECRET` e `META_TOKEN_ENCRYPTION_KEY`. Confira `NEXT_PUBLIC_SITE_URL`. Gere a chave no seu terminal:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

6. Rode a migração `20261226120000_meta_ads.sql` **antes** de publicar o código. Depois, faça o deploy.

### Acesso às contas de clientes

Com acesso limitado, o app serve para desenvolvimento e para quem tem função nele. Para contas de terceiros, a Meta exige acesso avançado a `ads_read`, com **Análise do App** e **Verificação da Empresa**. O prazo é dela. Também será preciso um endereço público com a política de privacidade.

## Segurança

- Token cifrado com AES-256-GCM; a chave fica só na hospedagem. Nenhum usuário logado lê a tabela de tokens, nem o dono.
- O token vai no cabeçalho, com `appsecret_proof`, e não entra em URLs nem em logs.
- O mesmo login enxerga contas de vários clientes. Por isso, todo ID vindo da URL é conferido contra a conta do cliente antes da consulta.
- Conexão, desconexão e troca de cliente ficam na auditoria.

## O que os números significam

- **Leads:** ação `lead` da Meta, que já soma site e formulários nativos. Pode diferir do CRM, que conta respostas recebidas.
- **CTR e CPC:** consideram todos os cliques, não só os no link.
- **Alcance:** vem calculado pela Meta para cada nível. Somar as linhas contaria a mesma pessoa mais de uma vez.
- **Atualização:** cache de 15 minutos. Se a Meta estiver fora do ar ou no limite de chamadas, a tela mostra os últimos dados (até 24 horas) com aviso.
- **Validade:** a autorização comum dura cerca de 60 dias. A tela avisa 10 dias antes; **Renovar** mantém os clientes atribuídos.

## Testes

`npm test` e `npm run dev:local` usam a Meta simulada de `scripts/local-supabase/meta.mjs`, com dados fictícios. Ela só aceita pausar, reativar e mudar orçamento diário, e só com `ads_management`.

**Ainda não conferido com a Meta real:** login com um app de verdade e listagem por `/me/adaccounts`, cuja página de referência estava fora do ar em 23/12/2026.

## Fontes

[Versões](https://developers.facebook.com/docs/graph-api/changelog) · [Login](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow) · [Autorização](https://developers.facebook.com/docs/marketing-api/get-started/authorization) · [Insights](https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account/insights) · [Ações](https://developers.facebook.com/docs/marketing-api/reference/ads-action-stats/)
