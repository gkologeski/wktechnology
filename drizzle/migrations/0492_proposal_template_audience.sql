-- Sales and supplier purchasing use distinct document audiences. Existing rows
-- and frozen versions are preserved; no catalogue, role, grant or business data changes.
CREATE OR REPLACE FUNCTION public.proposal_sales_template_visibility_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE selecting boolean:=TG_OP='INSERT';
BEGIN
 IF NEW.proposal_template_id IS NULL THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN selecting:=NEW.proposal_template_id IS DISTINCT FROM OLD.proposal_template_id;END IF;
 -- Do not even plan a catalogue read when retaining a current pointer. This
 -- preserves sealed decisions and users without catalogue SELECT privileges.
 IF NOT selecting THEN RETURN NEW;END IF;
 IF NOT EXISTS(
  SELECT 1 FROM public.proposal_templates t WHERE t.id=NEW.proposal_template_id AND t.workspace_id=NEW.workspace_id
 ) THEN RAISE EXCEPTION 'Modelo de proposta indisponível neste workspace.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.proposal_sales_template_visibility_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zzzv_proposal_sales_template_visibility BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_sales_template_visibility_guard();

CREATE OR REPLACE FUNCTION public.proposal_sales_template_audience_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE verify_audience boolean:=TG_OP='INSERT';linked uuid;audience text;
BEGIN
 IF NEW.proposal_template_id IS NULL THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN
  verify_audience:=(NEW.proposal_template_id,NEW.variables->'service_scope') IS DISTINCT FROM (OLD.proposal_template_id,OLD.variables->'service_scope')
   OR (NEW.status::text='sent' AND OLD.status::text IS DISTINCT FROM 'sent');
 END IF;
 IF NOT verify_audience THEN RETURN NEW;END IF;
 SELECT t.contract_template_id INTO linked FROM public.proposal_templates t WHERE t.id=NEW.proposal_template_id AND t.workspace_id=NEW.workspace_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Modelo de proposta indisponível neste workspace.' USING ERRCODE='42501';END IF;
 IF linked IS NULL THEN RETURN NEW;END IF;
 SELECT t.role::text INTO audience FROM public.contract_templates t WHERE t.id=linked AND t.workspace_id=NEW.workspace_id;
 IF audience='client' THEN
  RAISE EXCEPTION 'Modelo de compra de fornecedora não pode ser usado em proposta de venda ao cliente. Utilize o contrato de compra.' USING ERRCODE='23514';
 END IF;
 IF audience IS DISTINCT FROM 'provider' THEN RAISE EXCEPTION 'Audiência do modelo indisponível para proposta de venda.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.proposal_sales_template_audience_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zzzw_proposal_sales_template_audience BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_sales_template_audience_guard();
