# Painel central

Página inicial da agência (`/dashboard`), com quatro abas: Visão geral, Clientes, SDR e Otimização. Cada cliente tem o próprio **Resumo** em `/c/<cliente>`. O antigo resumo dos formulários está em Formulários → Resumo (`/overview`).

## O bloco laranja

Em cima fica o que todo relatório mostra: investimento, leads e CPL. No bloco laranja, o que decide: vendas, leads qualificados e custo por qualificado. No gráfico, as barras de cima e de baixo usam a mesma escala.

## Como cada número é contado

| Número | Conta |
|---|---|
| Leads gerados | Entraram no CRM dos clientes no período, de qualquer origem. O comercial da NASS fica fora |
| Leads qualificados, vendas | Desses mesmos leads, quantos estão assim hoje |
| CPL médio | Investimento ÷ leads ligados a uma campanha |
| Custo por lead qualificado | Investimento ÷ qualificados ligados a uma campanha. Mesma regra da aba Análise |
| Reuniões | Marcadas no período e não canceladas |
| Reuniões comerciais | As mesmas, no CRM comercial da NASS |
| SDR, "Até onde chegaram" | Clínicas encontradas no período e a situação delas hoje |
| SDR, "Trabalho no período" | Clínicas contatadas e que responderam no período, encontradas em qualquer data. Atender a ligação conta como resposta |
| Aprovações necessárias | Propostas que mudam a campanha |
| Recomendações | Conselhos, sem mudança automática |

O gráfico passa a semanas acima de 92 dias e a meses acima de 400. A central de agentes conta o que **aconteceu** no período (um lead antigo qualificado hoje entra hoje), então os números dela podem ser diferentes.

## Avisos

- Moedas diferentes não são somadas. O real é o principal e as outras aparecem em uma nota.
- Conta da Meta que não responde sai da soma e é citada pelo nome.
- Se menos de 70% dos leads informados pela Meta foram encontrados no CRM, o painel avisa que o custo real pode ser menor.
- Os dados da Meta têm até uma hora. A aba Campanhas renova a cada 15 minutos.

## Quem vê

| Quem | Painel central | Resumo do cliente |
|---|---|---|
| Dono e administrador | Sim | Todos |
| Gestor de tráfego | Não | Só os clientes dele |
| Cliente | Não | Só o próprio, incluindo investimento e custo por qualificado |
| SDR | Não | Só os clientes dele, sem nada de anúncios |

A regra está no banco (`20261227300000_panel.sql`): `agency_panel` recusa quem não é da agência, e `client_panel` recusa cliente alheio.
