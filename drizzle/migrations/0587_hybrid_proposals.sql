-- Files live in the proposal's versioned variables. Only their ordered
-- manifest is copied into the sealed version and accepted contract metadata.
CREATE FUNCTION public.technical_file_manifest(files jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE f jsonb; payload bytea; total_size int:=0; manifest jsonb:='[]'; names text[]:='{}';
BEGIN
 IF files IS NULL THEN RETURN manifest; END IF;
 IF jsonb_typeof(files)<>'array' OR jsonb_array_length(files) NOT BETWEEN 1 AND 8 OR octet_length(files::text)>8400000 THEN RAISE EXCEPTION 'Limite de anexos excedido'; END IF;
 FOR f IN SELECT value FROM jsonb_array_elements(files) LOOP
  IF jsonb_typeof(f->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(f->'base64') IS DISTINCT FROM 'string'
    OR length(f->>'name')>150 OR (f->>'name') !~* '^[^/[:cntrl:]]+\.(pdf|docx|xlsx)$'
    OR lower(f->>'name')=ANY(names) THEN RAISE EXCEPTION 'Nome de documento inválido'; END IF;
  names:=array_append(names,lower(f->>'name'));
  payload:=decode(f->>'base64','base64');
  total_size:=total_size+octet_length(payload);
  IF total_size>6291456 OR octet_length(payload)<5 OR
    (CASE WHEN f->>'name' ~* '\.pdf$' THEN left(encode(payload,'hex'),10)<>'255044462d'
    ELSE left(encode(payload,'hex'),8)<>'504b0304' END) THEN RAISE EXCEPTION 'Arquivo incompatível'; END IF;
  manifest:=manifest||jsonb_build_array(jsonb_build_object('name',f->>'name','sha256',encode(extensions.digest(payload,'sha256'),'hex')));
 END LOOP;
 RETURN manifest;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.technical_file_manifest(jsonb) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.seal_technical_files() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE manifest jsonb;
BEGIN
 IF TG_OP='UPDATE' AND OLD.locked AND OLD.variables->'technical_files' IS DISTINCT FROM NEW.variables->'technical_files' THEN
  RAISE EXCEPTION 'Anexos da proposta publicada são imutáveis';
 END IF;
 IF NEW.variables ? 'technical_files' AND (TG_OP='INSERT' OR NOT OLD.locked) THEN
  manifest:=public.technical_file_manifest(NEW.variables->'technical_files');
  IF NEW.locked AND NEW.status::text='sent' THEN
   NEW.variables:=NEW.variables||jsonb_build_object('document_hash',encode(extensions.digest(jsonb_build_array(NEW.variables->>'document_hash',manifest)::text,'sha256'),'hex'));
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER zzzzz_technical_files BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.seal_technical_files();
--> statement-breakpoint
CREATE FUNCTION public.capture_technical_manifest() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE files jsonb;
BEGIN
 SELECT variables->'technical_files' INTO files FROM public.proposals WHERE id=NEW.proposal_id AND version=NEW.version AND workspace_id=NEW.workspace_id;
 IF files IS NOT NULL THEN
 NEW.document:=jsonb_set(NEW.document,'{proposal,technical_manifest}',public.technical_file_manifest(files));
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER capture_technical_manifest BEFORE INSERT ON public.proposal_document_versions FOR EACH ROW EXECUTE FUNCTION public.capture_technical_manifest();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.sales_public_decision(p_kind text,p_token text,p_action text,p_signature text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE q quotes;p proposals;ts timestamptz:=clock_timestamp();BEGIN
 IF length(p_token) NOT BETWEEN 16 AND 128 OR p_action NOT IN('accept','decline') THEN RAISE EXCEPTION 'Solicitação inválida.';END IF;
 IF p_kind='quotes' THEN
  SELECT * INTO q FROM quotes WHERE public_token=p_token FOR UPDATE;
  IF q.id IS NULL OR q.status::text NOT IN('published','sent') OR (q.valid_until IS NOT NULL AND q.valid_until<(ts AT TIME ZONE 'America/Sao_Paulo')::date) THEN RAISE EXCEPTION 'Cotação indisponível ou já respondida.' USING ERRCODE='42501';END IF;
  UPDATE quotes SET status=CASE WHEN p_action='accept' THEN 'accepted'::quote_status ELSE 'declined'::quote_status END,accepted_at=CASE WHEN p_action='accept' THEN ts END,declined_at=CASE WHEN p_action='decline' THEN ts END,signature_name=CASE WHEN p_action='accept' THEN nullif(left(trim(p_signature),255),'') END WHERE id=q.id;
 ELSIF p_kind='proposals' THEN
  SELECT * INTO p FROM proposals WHERE public_token=p_token FOR UPDATE;
  IF p.id IS NULL OR p.status::text<>'sent' OR NOT p.locked OR p.sent_at IS NULL OR (p.expires_at IS NOT NULL AND (p.expires_at AT TIME ZONE 'UTC')::date<(ts AT TIME ZONE 'America/Sao_Paulo')::date) THEN RAISE EXCEPTION 'Proposta indisponível ou já respondida.' USING ERRCODE='42501';END IF;
  IF p_action='accept' AND p.variables ? 'technical_files' THEN
   IF p_signature IS DISTINCT FROM 'technical-v'||p.version::text OR NOT EXISTS(
     SELECT FROM public.proposal_document_versions v WHERE v.workspace_id=p.workspace_id AND v.proposal_id=p.id AND v.version=p.version
     AND v.document#>'{proposal,technical_manifest}'=public.technical_file_manifest(p.variables->'technical_files')
   ) THEN RAISE EXCEPTION 'Confira a versão e aceite a proposta com os documentos técnicos.'; END IF;
  END IF;
  UPDATE proposals SET status=CASE WHEN p_action='accept' THEN 'accepted'::proposal_status ELSE 'rejected'::proposal_status END,decided_at=ts WHERE id=p.id;
 ELSE RAISE EXCEPTION 'Documento inválido.';END IF;
 RETURN jsonb_build_object('ok',true);
END $$;
