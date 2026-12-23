# Otimização de campanhas

Propõe mudanças nas campanhas e, com aprovação, as executa na Meta. É um motor de regras e estatística, não uma IA generativa: a mesma entrada dá sempre a mesma proposta, com os números que a sustentam.

O sistema só sabe fazer três coisas na Meta: **pausar** anúncio ou conjunto, **mudar o orçamento diário** e **voltar ao valor anterior**. Não cria nem exclui nada.

## Os três modos

| Modo | O que acontece |
|---|---|
| Observação | Analisa e recomenda. Nada é executado. |
| **Aprovação** (padrão) | Cada mudança espera uma pessoa aprovar. |
| Autonomia limitada | Executa sozinho só os tipos de ação validados, nas campanhas autorizadas, com confiança alta. O resto continua esperando aprovação. |

**Aumentar orçamento exige sempre uma pessoa**, em qualquer modo.

### Como a autonomia é liberada

Por cliente e por tipo de ação (pausar anúncio, pausar conjunto, reduzir orçamento). O banco só aceita ligar quando houver:

- 5 ou mais decisões humanas daquele tipo;
- 80% delas aprovadas, executadas e não desfeitas;
- 14 dias desde a primeira.

Depois é preciso ligar o modo, escolher o tipo e autorizar a campanha. Se uma ação automática for desfeita ou ficar sem confirmação, o cliente volta sozinho para Aprovação.

## Quando propõe

Usa quatro semanas completas; hoje fica de fora.

| Proposta | Critério |
|---|---|
| Pausar anúncio ou conjunto | Lead mais caro que o dos vizinhos no período **e** em cada uma das duas últimas semanas, com 99% de significância. Se a qualidade no CRM for conhecida e boa, não propõe. |
| Reduzir orçamento | A campanha traz menos leads qualificados por real que as outras, com significância |
| Aumentar orçamento | A campanha traz mais qualificados por real, gasta 80% do que tem e possui teto definido |
| Redistribuir | Redução e aumento ligados. O aumento só passa depois da redução e nunca é maior que ela |
| Novo criativo (só recomenda) | Frequência semanal de 2,5 ou mais e cliques 20% menores, com significância |
| Teste A/B, qualidade dos leads, melhorias (só recomenda) | Conjunto com anúncio único, problemas da [análise](analise-campanhas.md), anúncio reprovado |

Pouco volume resulta em "sem conclusão", nunca em proposta. Conjunto em aprendizado na Meta não tem o orçamento mexido.

## Travas

Conferidas **no banco**, no momento de cada execução, mesmo que a regra tenha mudado depois da proposta:

- parada de emergência geral e por cliente;
- modo, validade da proposta (72 horas) e campanha protegida;
- mudança máxima por vez (padrão 20%, teto absoluto 30%);
- mínimo e máximo por campanha;
- alterações por dia (padrão 3) e espera no mesmo item (padrão 72 horas);
- conta ainda ligada ao cliente e conexão com permissão de edição;
- nenhuma alteração anterior sem confirmação.

Antes de enviar, o servidor lê o valor atual na Meta. Se alguém mudou, se for o único anúncio ativo ou se a conta passar do limite diário, não envia. Depois lê de novo para confirmar.

O limite diário da conta soma só orçamentos **diários** ativos; orçamentos totais (vitalícios) não entram.

### Parada de emergência

**Parar tudo** (na aba do cliente) ou **Parar todos os clientes** (em Integrações). Bloqueia qualquer alteração, inclusive desfazer. **Não pausa as campanhas**: elas seguem como estão. O gestor de tráfego pode parar o cliente; só dono e administrador religam, e sempre no modo Aprovação.

### Desfazer

Até 30 dias, só por uma pessoa, e só se o valor na Meta ainda for o que o sistema deixou. O que já foi gasto não volta. Reativar um anúncio pode reiniciar o aprendizado dele na Meta.

### Sem confirmação

Se a Meta não responder, o sistema não reenvia: marca "Sem confirmação" e bloqueia novas ações do cliente até alguém clicar em **Conferir**, que só lê.

## Quem pode

| | Ver | Aprovar, desfazer, parar | Regras, autonomia, religar |
|---|---|---|---|
| Dono e administrador | sim | sim | sim |
| Gestor de tráfego | sim | sim | não |
| Atendimento (SDR) e cliente | não | não | não |

O histórico guarda antes, depois, quem, quando e o motivo. Nem o dono nem o servidor conseguem apagá-lo pelo sistema.

## Ligar em produção

1. Rode `20261226200000_optimizer.sql` depois de `20261226180000_campaign_analysis.sql` e antes de publicar o código.
2. Use primeiro só com leitura. As propostas aparecem; o botão Aprovar fica bloqueado.
3. Na hospedagem, cadastre `CRON_SECRET` (16 caracteres ou mais) para a avaliação diária, às 8h de Brasília, distribuída pela [central de agentes](orquestrador.md). No plano gratuito da Vercel ela pode atrasar até uma hora. Só entram clientes com regras salvas.
4. Para executar: `META_WRITE_ENABLED=true` e, em Integrações, **Conectar com permissão de edição**. A Meta exige `ads_management`; para contas de clientes, com Análise do App e Verificação da Empresa.
5. Se usar o Login para Empresas, crie uma segunda configuração com `ads_read` e `ads_management` e informe em `META_WRITE_LOGIN_CONFIG_ID`.
6. Comece por uma conta sua, com orçamento baixo, e confira cada mudança no Gerenciador de Anúncios.

Apagar `META_WRITE_ENABLED` e publicar de novo desliga toda execução.

## Ainda não conferido com a Meta real

Tudo foi testado com a Meta simulada. Falta confirmar: pausar conjunto e anúncio pelo campo `status`, o valor mínimo de orçamento da Meta (se recusar, nada muda e o motivo fica no histórico) e o campo de aprendizado do conjunto.
