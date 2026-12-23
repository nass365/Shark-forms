# Análise de campanhas

Aba **Análise** de cada cliente. Cruza três fontes: investimento (Meta), visitas ao formulário (Formulários) e andamento dos leads (CRM). Só lê: nada muda nas campanhas.

O agente é um motor de regras e estatística (`src/modules/analysis/engine.ts`), não um texto gerado por IA. Os mesmos números dão sempre a mesma análise, e cada problema aponta os dados que o sustentam.

## O que precisa estar em ordem

1. **Parâmetros de URL nos anúncios.** Sem eles o lead chega sem campanha:

   ```
   utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_id={{campaign.id}}&utm_content={{ad.name}}
   ```

   Editar um anúncio ativo pode colocá-lo em análise de novo na Meta.
2. **Etapas do CRM atualizadas.** A análise vê só o que foi registrado.
3. **Etapas qualificadas marcadas** em Funil → Etapas → “Qualif.”. Já vêm marcadas: Qualificado e Agendado.

## Definições

| Número | Conta |
| --- | --- |
| Leads | Entraram no CRM no período (fuso da conta) e estão ligados à campanha. O que aconteceu com eles vale até o momento da análise |
| Qualificado | Chegou a uma etapa qualificada ou foi convertido. Continua contando se depois for perdido |
| Pendente | Em aberto, ainda não qualificado. Não é tratado como lead ruim |
| Descartado | Perdido sem nunca ter sido qualificado |
| Agendamento | Lead com ao menos um agendamento não cancelado |
| Conversão do formulário | Concluíram ÷ visitas, só nas visitas que trouxeram a campanha |
| Conversão comercial | Lead na etapa de convertido |

Ligação com a campanha: primeiro pelo ID, depois pelo nome igual (sem diferenciar acentos e maiúsculas). Nome repetido ou apenas parecido não é ligado: aparece como “não encontrada”.

## Critérios

- **Comparação:** com o conjunto das outras campanhas da mesma conta e período. Só aponta diferença quando ela passa do acaso (95%) e continua existindo se os pendentes qualificarem na taxa usual.
- **CPL engana:** CPL menor que o das outras, com qualificação menor ou custo por qualificado maior.
- **Rastreamento:** menos de 70% dos leads da Meta encontrados no CRM. Os custos viram “teto” e não há comparação.
- **Pendentes:** 5 ou mais, acima de 30% dos leads.
- **Descartes:** mais da metade de 10 ou mais avaliados.
- **Faltas:** 3 ou mais, e pelo menos 30% dos horários encerrados.
- **Sem conversão:** 5 ou mais atendimentos e nenhuma venda registrada.

**Confiança baixa** (menos de 10 leads, rastreamento abaixo de 70% ou mais da metade pendente) deixa o resultado **Inconclusivo**. Amostra abaixo de 30 leads, ligação só por nome, leads muito recentes ou falta de comparação reduzem para **média**.

Causas são sempre hipóteses, com o modo de verificar. Impacto é uma conta com os números do período, não uma previsão.

## Acesso e histórico

- Permissão `ads.analyze`: dono, administrador e gestor de tráfego. Cliente e SDR não veem.
- Cada análise é gravada como estava na hora. Ninguém edita nem apaga pelo painel.

## Limites

- Visitas só guardam a campanha a partir da publicação desta versão. Antes disso, a conversão por campanha aparece como “—”.
- Leads de formulário instantâneo da Meta não passam pelos formulários do Nass OS, então não entram no CRM.
- Não há meta de custo por cliente: a comparação é só entre campanhas.
- Testado com dados simulados, não com uma conta real da Meta.
