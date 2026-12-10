# DESCONTO-ESCOPO — Desconto sem estouro e respostas do escopo no lugar do texto padrão

Estimativa total: Porte M, 2,5–3,5 h (parte 1: P, 30–45 min; parte 2: M, 2–2,5 h). Dependências: nenhuma externa.

## 1. Desconto do item de linha (erro "numeric field overflow")
- Campo de desconto em % aceita só 0 a 100; acima disso mostra aviso "Para desconto em dinheiro, alterne para R$" e não grava.
- Antes de gravar, o valor em % é limitado a 0–100 (defesa no salvamento do item).
- Se o banco ainda recusar por tamanho de número, a tela mostra mensagem em português em vez do texto técnico.

## 2. Proposta 3757c1a4 (CT/Brooks/Sergio/Pacote 100 horas) e modelo "Venda/CT/Pacote de Horas"
Hoje: as páginas 02 Diagnóstico, 03 Metodologia, 04 Entregáveis e 05 Cronograma e Equipe trazem texto padrão e as respostas do formulário (objetivo, entregáveis, aceite, responsabilidades do cliente, resultado esperado, exclusões, prazo, atividades, metodologia, participação) entram em páginas extras no final.

Depois:
- As páginas 02–05 do modelo passam a ser "substituíveis pelo escopo". Quando a proposta tem respostas, elas somem e, no lugar delas (entre a Capa e o Investimento), entram páginas com cada pergunta como título e a resposta como texto.
- As novas páginas mantêm a formatação visual do modelo: etiqueta numerada em azul ("02 / OBJETIVO"…), filete azul, títulos e textos com as mesmas fontes, cores e cabeçalho/rodapé.
- Capa e Investimento permanecem iguais. Sem respostas, o modelo mostra o texto padrão como hoje.
- Vale para tela da proposta, link público e PDF (mesma fonte única do documento).
- Aplicado ao modelo original e à proposta 3757c1a4 (que copiou o desenho do modelo). Outras propostas e modelos não mudam.

## Detalhes técnicos
- Parte 1: `DiscountField` (`line-item-fields.tsx`) com min/max e aviso; clamp em `use-line-items.ts` antes de INSERT/UPDATE; `errorMessage` mapeia `22003`/"numeric field overflow"; teste do clamp (1000 → recusa, 100 → aceita, -5 → 0).
- Parte 2: flag opcional `scopeSlot: true` em `VisualPage` (`visual-design.ts`, parser tolerante). `appendServiceScopePages` em `proposal-service-scope-renderer.ts`: se houver páginas com `scopeSlot` e seções, remove-as e insere as páginas de escopo na posição da primeira; senão, comportamento atual (anexar ao final). Estilo das páginas geradas copia a etiqueta/filete/heading da primeira página substituída (fonte, cor, tamanho), com a mesma paginação determinística e limite de 40 páginas.
- Dados: marcar `scopeSlot` nas páginas 02–05 de `design_json` do modelo e da proposta 3757c1a4 (UPDATE pontual, só esse campo). Proposta travada usa snapshot e não é alterada.
- Testes: renderer (substitui no lugar, mantém Capa/Investimento, sem respostas mantém padrão, sem flag anexa ao final); Playwright abrindo a proposta e o PDF.
- Ajuda: atualizar artigo de modelos de proposta (bump de versão); `permissions:check`, `help:coverage`, build.
- Sem mudança de permissões, RLS ou schema.
