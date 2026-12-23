# Prospecção de clínicas

Encontra clínicas de estética, avalia, prepara a abordagem, conversa depois da autorização e marca reuniões. Tela: **Prospecção**, só para a agência. Começa desligada.

## Os cinco agentes

São regras fixas, não IA generativa: sem custo por mensagem, e o mesmo caso dá sempre o mesmo resultado.

| Agente | O que faz | Código |
|---|---|---|
| Researcher | Busca na API oficial do Google Places e lê o site da própria clínica | `places.ts`, `site.ts` |
| Qualifier | Nota de 0 a 100, com os motivos; grupos A, B e C | `qualify.ts` |
| Strategist | Ângulo e roteiro da ligação, só com o que foi visto no site | `qualify.ts` |
| SDR | Interpreta respostas, trata objeções e faz duas perguntas | `intent.ts`, `sdr.ts` |
| Scheduler | Oferece horários livres, marca e remarca | `schedule.ts` |

As travas ficam no banco (`20261227100000_prospecting.sql`): nem o servidor nem o dono enviam mensagem sem passar por elas.

## O caminho de uma clínica

1. **Pesquisa.** Quatro rodadas por dia útil, ou pelo botão. Para na meta do dia, no limite de consultas ou em 900 consultas em 31 dias.
2. **Primeira ligação, feita por uma pessoa.** O agente entrega o roteiro. A pessoa registra o resultado e, se houve autorização, quem autorizou.
3. **Conversa automática.** Sai a primeira mensagem pelo canal autorizado. O agente responde, pergunta se já anuncia e quem decide, e oferece três horários.
4. **Reunião** no CRM e na agenda. A clínica pode remarcar pelo link.

Vão para uma pessoa: assunto jurídico ou LGPD, pedido de atendente, áudio e arquivo, duas mensagens seguidas não entendidas, 10 respostas automáticas, envio sem confirmação e quem escreve sem ter sido prospectado.

## Por que a primeira mensagem não é automática

- **WhatsApp:** a política exige autorização antes de a empresa iniciar a conversa.
- **E-mail:** o Resend proíbe mensagem fria e exige autorização explícita.
- **Instagram:** não há automação. A API oficial não permite iniciar conversa.

Disparar sem isso arrisca o bloqueio do número e do domínio. Por isso a ligação humana é o primeiro contato.

## Travas

- Sem autorização registrada para o canal, nada sai.
- Primeira mensagem uma vez só. Um único lembrete, por e-mail, depois de 3 dias.
- Iniciativa nossa só em dia útil, das 9h às 18h, fora de feriado nacional, carnaval e Corpus Christi, e até o limite diário.
- No WhatsApp, texto livre só até 24 horas depois da última mensagem da clínica.
- PARAR vale para todos os canais, inclusive em conversa com a equipe. O bloqueio guarda só um código (hash) e sobrevive à exclusão.
- Três ligações sem resposta encerram o contato.
- Envio sem confirmação do provedor não é repetido.
- **Parar tudo** interrompe pesquisa, envios e marcações, inclusive os da equipe.

## Dados do Google

Os termos só permitem guardar o identificador do lugar. O sistema não pede nome, endereço nem telefone ao Google: lê esses dados no site da clínica, em até três páginas, respeitando `robots.txt`. Clínica sem site próprio aparece em **Sem site**, com o link do Maps.

**Ponto em aberto:** os termos também restringem usar o serviço para criar listas ou diretórios. O desenho reduz esse risco, mas não o elimina. Vale confirmar com o Google ou com um advogado antes de usar em volume.

## Avaliação do legítimo interesse (rascunho para revisão jurídica)

- **Finalidade:** oferecer serviço de marketing a empresas do ramo. Base: LGPD, art. 7º, IX.
- **Necessidade:** só contato comercial publicado pela empresa. E-mail com nome de pessoa e contato de clínica descartada não são guardados.
- **Equilíbrio:** a empresa publica o telefone para receber contatos comerciais. O impacto é uma ligação, no máximo três tentativas.
- **Salvaguardas:** origem informada, página pública, PARAR, exclusão, registro de cada base legal e revisão humana da nota.
- **Falta definir:** quem é o encarregado e por quanto tempo guardar contatos sem resposta. Hoje não há exclusão automática por prazo.

## A meta de 30 por dia

É o alvo e o limite, não uma garantia. Depende de quantas clínicas têm site próprio com telefone. Com 900 consultas por mês, são cerca de 40 por dia útil no máximo; o padrão é 25. Trinta clínicas qualificadas também são trinta ligações por dia para a equipe.

## Custos

| Serviço | Faixa gratuita | Atenção |
|---|---|---|
| Google Places | 1.000 consultas por mês deste tipo | Exige conta de faturamento com cartão. O sistema para em 900 em 31 dias; crie também uma cota no Google Cloud |
| WhatsApp | 1.000 mensagens de atendimento por número por mês | O modelo da primeira mensagem é **pago**. Sem ele, peça para a clínica escrever primeiro |
| Resend | 100 e-mails por dia, 3.000 por mês | Exige domínio próprio |

Valores consultados em 23/12/2026. Confira antes de ativar.

## Configuração

1. Rode a migração `20261227100000_prospecting.sql`.
2. **Google Cloud:** ative a Places API (New), crie uma chave restrita a ela e uma cota diária. `GOOGLE_PLACES_API_KEY`.
3. **WhatsApp Business Platform:** use um número só da agência, não o pessoal. Preencha as variáveis `WHATSAPP_*`. Webhook: `https://SEU-DOMINIO/api/webhooks/whatsapp`, campo `messages`.
4. **Modelo** (opcional, pago), idioma `pt_BR`, uma variável com o nome da clínica:

   > Olá! Aqui é o assistente virtual da NASS Company. Conforme autorizado por telefone, estou enviando as informações sobre gestão de tráfego pago para clínicas de estética. Posso fazer duas perguntas rápidas para ver se faz sentido para a {{1}}? Para não receber mais mensagens, responda PARAR. Seus dados: https://SEU-DOMINIO/privacidade/prospeccao

5. **Resend:** verifique o domínio e ative o recebimento. Preencha `RESEND_*`. Webhook: `https://SEU-DOMINIO/api/webhooks/email`, com os eventos `email.received`, `email.delivered`, `email.bounced` e `email.complained`. Confirme esses nomes no painel do Resend: a documentação consultada não listava os de devolução e reclamação.
6. `CRON_SECRET` e `NEXT_PUBLIC_SITE_URL` precisam estar preenchidos.
7. Em **Prospecção → Regras**, informe o e-mail de privacidade, quem atende e ligue.

Comece com um estado e meta baixa. Leia as primeiras conversas inteiras.

## Testar neste computador

`npm run dev:local` sobe Google, sites, WhatsApp e e-mail simulados. Nada sai do computador.
