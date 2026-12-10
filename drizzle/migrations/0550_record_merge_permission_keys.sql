INSERT INTO public.permissions(key, module, resource, action, scope, label_pt, description, is_system) VALUES
 ('techsales.contacts.merge.workspace','techsales','contacts','merge','workspace','Mesclar Contatos','Mesclar registros semelhantes; move vínculos para o principal e permite desfazer por 30 dias.',true),
 ('techsales.companies.merge.workspace','techsales','companies','merge','workspace','Mesclar Empresas','Mesclar registros semelhantes; move vínculos para o principal e permite desfazer por 30 dias.',true),
 ('techsales.leads.merge.workspace','techsales','leads','merge','workspace','Mesclar Leads','Mesclar registros semelhantes; move vínculos para o principal e permite desfazer por 30 dias.',true),
 ('techsales.deals.merge.workspace','techsales','deals','merge','workspace','Mesclar Negócios','Mesclar registros semelhantes; move vínculos para o principal e permite desfazer por 30 dias.',true)
ON CONFLICT (key) DO NOTHING;