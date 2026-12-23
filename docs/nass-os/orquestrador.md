# Central de agentes (orquestrador)

Coordena os agentes que já existem. Não é uma IA generativa: são regras fixas, sem custo de IA. Menu **Central de agentes**, só para a agência.

## Quem faz o quê

| Agente | Permissões possíveis | Quando roda |
|---|---|---|
| Recepção | criar leads | Quando há resposta de formulário parada na fila |
| Pesquisador | pesquisar clínicas | Dias úteis, com a prospecção ligada |
| SDR | responder, enviar a primeira mensagem autorizada, marcar reunião | Ao chegar mensagem e nos dias úteis |
| Analista de campanhas | analisar | Uma vez por semana, por conta |
| Otimizador de campanhas | propor, executar o que as regras do cliente liberam | Uma vez por dia, por conta com regras salvas |
| Supervisor | gravar relatório | Uma vez por semana |

Recepção e Supervisor não podem ser desligados: só organizam dados internos. A resposta de formulário também vira lead pela tarefa do próprio banco, a cada minuto.

## Como funciona

1. `orchestrator_plan()` cria as tarefas do momento.
2. `agent_claim()` entrega uma por vez, já conferida: permissão, modo, pausa, limite diário e cliente ativo.
3. `src/modules/orchestrator/run.ts` executa a função do módulo.
4. `agent_finish()` grava o resultado ou marca nova tentativa.

Um agente pode pedir trabalho a outro em dois casos: Analista → avaliação do Otimizador, e avaliação → execução do Otimizador.

## Travas

Ficam no banco (`20261227200000_orchestrator.sql`), no próprio efeito. Um erro no código do coordenador não passa por elas.

- **Permissões fixas:** a tela liga e desliga; nenhuma tela acrescenta uma permissão nova a um agente.
- **A central só restringe.** Os limites de orçamento, a validação da autonomia e a autorização de contato continuam em cada módulo.
- **Sem repetição:** a mesma tarefa não abre duas vezes, e a rotina do dia não se repete.
- **Dinheiro:** tarefa que altera campanha tem uma tentativa só. Se for interrompida, uma pessoa confere.
- **Três falhas seguidas** pausam o agente: naquele cliente, ou inteiro quando a tarefa não é de um cliente.
- **Parar todos os agentes** aciona também as paradas da prospecção e das campanhas. Religar a central não religa essas duas.
- **PARAR vale sempre:** o pedido de uma clínica é obedecido com o SDR desligado ou esperando aprovação.
- **SDR desligado ou no limite:** a conversa vai para uma pessoa.

Quem muda: só o dono altera modo, limite e permissões. Dono e administrador decidem tarefas, pausam por cliente e acionam a parada.

O modo "Pedir aprovação" vale para o trabalho que o agente começa sozinho. Botões como "Pesquisar agora" e o envio logo após registrar uma ligação já são decisão de uma pessoa. Desligar o agente, retirar a permissão ou parar tudo bloqueia esses também. "Analisar agora" e "Avaliar agora" pertencem à pessoa e só dependem da permissão dela.

## Registro

Cada tarefa tem um diário com situação, horário e quem decidiu. Mudanças de permissão, modo e pausa vão para a **Auditoria**. A tarefa guarda só identificadores, sem nome ou telefone. O servidor não consegue apagar nem reescrever o diário.

## Limites conhecidos

- No plano gratuito da Vercel, a rotina roda uma vez por dia no fim de semana e cinco nos dias úteis, com até uma hora de atraso. Uma nova tentativa espera a próxima rotina. Mensagens de clínicas são atendidas na hora.
- Cada rotina tem 60 segundos. O que não couber fica na fila.
- Os alertas aparecem no painel; não há aviso por e-mail ou WhatsApp.
- Só foi testada com serviços simulados.

## Configuração

1. Rode a migração `20261227200000_orchestrator.sql` depois da prospecção.
2. Preencha `CRON_SECRET`. A rota `/api/cron/orchestrator` substitui as duas rotinas anteriores.
