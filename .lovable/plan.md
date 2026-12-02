# Contato criado a partir do Lead sem e-mail/telefones

## O que já foi verificado (somente leitura)
- Contato "Pedro Gama" (criado em 30/11/2026, 1 s após o Lead) **tem no banco** e-mail igual ao do Lead, celular e WhatsApp preenchidos; só o campo "Telefone" ficou vazio (o número do Lead foi gravado como celular/WhatsApp).
- A ficha do Contato lê pela visão protegida de campos, que **esconde e-mail e telefone** quando a pessoa tem uma regra de campo "mascarado" (hoje existe para o conjunto "TechSales Viewer" — Head de RH, Financeiro, QA e 1 usuário direto).
- Logo, a tela da imagem pode estar vazia por **mascaramento para quem visualiza** (ex.: "Ver como"), e não por falha de cópia. Isso precisa ser confirmado antes de alterar código.
- Lacuna real no código: os três caminhos que criam Contato a partir do Lead (`lead-convert.ts`, `lead-relations.ts` e o diálogo "Criar negócio a partir do Lead") copiam só e-mail e telefone principal; **celular, WhatsApp, ramal e LinkedIn não são copiados**.

## Passos (Porte P, ~30–45 min)
1. Confirmar quem estava vendo a ficha (conta ou "Ver como") e se tem a regra de mascaramento; se sim, a correção é de permissão (liberar campo), sem código.
2. Criar um mapeamento único Lead → Contato (e-mail, telefone, celular, WhatsApp, ramal, LinkedIn, cargo) usando as regras de telefone E.164 existentes (sem inventar país).
3. Usar esse mapeamento nos três caminhos de criação.
4. Quando a pessoa não pode ver um campo mascarado, mostrar "Oculto pela sua permissão" em vez de "—", para não parecer dado perdido.
5. Testes unitários do mapeamento (cada campo transportado; telefone inválido não bloqueia) e validação no navegador com Playwright.
6. Contatos já criados sem os dados: oferecer correção pontual (copiar do Lead só quando o campo do Contato estiver vazio), mediante sua confirmação.

## Detalhes técnicos
- Sem mudança de schema, RLS ou grants. Leitura segue pela visão `shared_fields_contacts`.
- Escritas pelo cliente do usuário (RLS + guarda de campos compartilhados).
- Contrato em `permission-contracts.json` atualizado para os arquivos alterados; `permissions:check` antes dos testes.
