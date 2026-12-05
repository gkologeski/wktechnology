INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system)
VALUES
  ('techprojects.task_comments.view.own','techprojects','task_comments','view','own','Visualizar comentários — próprios',NULL,true),
  ('techprojects.task_comments.view.team','techprojects','task_comments','view','team','Visualizar comentários — equipe',NULL,true),
  ('techprojects.task_comments.view.workspace','techprojects','task_comments','view','workspace','Visualizar comentários — workspace',NULL,true),
  ('techprojects.task_comments.create.own','techprojects','task_comments','create','own','Comentar em tarefas — próprios',NULL,true),
  ('techprojects.task_comments.create.team','techprojects','task_comments','create','team','Comentar em tarefas — equipe',NULL,true),
  ('techprojects.task_comments.create.workspace','techprojects','task_comments','create','workspace','Comentar em tarefas — workspace',NULL,true),
  ('techprojects.task_comments.update.own','techprojects','task_comments','update','own','Editar próprios comentários',NULL,true),
  ('techprojects.task_comments.update.workspace','techprojects','task_comments','update','workspace','Editar comentários — workspace',NULL,true),
  ('techprojects.task_comments.delete.own','techprojects','task_comments','delete','own','Excluir próprios comentários',NULL,true),
  ('techprojects.task_comments.delete.workspace','techprojects','task_comments','delete','workspace','Excluir comentários — workspace',NULL,true)
ON CONFLICT(key) DO NOTHING;

CREATE TABLE public.project_task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id)
);

GRANT SELECT, INSERT, UPDATE ON public.project_task_comments TO authenticated;
GRANT ALL ON public.project_task_comments TO service_role;

ALTER TABLE public.project_task_comments ENABLE ROW LEVEL SECURITY;

CREATE INDEX project_task_comments_task_created_idx
  ON public.project_task_comments(task_id, created_at, id)
  WHERE deleted_at IS NULL;
CREATE INDEX project_task_comments_workspace_idx
  ON public.project_task_comments(workspace_id, task_id)
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.work_context_access(c jsonb,w uuid,r text,a text,responsibles uuid[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT coalesce(c->>'workspace'=w::text AND c->>'actor' IS NOT NULL
 AND r IN ('techcontracts.defaults','techcontracts.audit','techcontracts.imports','techcontracts.links','techcontracts.esign','techcontracts.approvals','techcontracts.contracts','techcontracts.financials','techservice.financials','techprojects.members','techprojects.list_templates','techprojects.custom_fields','techprojects.statuses','techprojects.clockify_import','techprojects.jibble_import','techprojects.reconciliation','techprojects.delivery','techprojects.time_policy','techprojects.approvers','techprojects.delivery_templates','techprojects.operations','techprojects.time_tags','techprojects.milestone_billing','techprojects.profitability','techprojects.rates','techprojects.billing_config','techprojects.measurements','techprojects.measurement_finance','techprojects.measurement_reverse','techprojects.alerts','techprojects.risk_rules','techprojects.projects','techprojects.tasks','techprojects.task_comments','techservice.services','techcontracts.contract_templates','techprojects.spaces','techprojects.folders','techprojects.lists','techprojects.milestones','techprojects.project_updates')
 AND a IN('view','create','update','delete','export','assign','manage','approve','transition','activate','send','cancel','share')
 AND (a='view' OR NOT (c->>'read_only')::boolean)
 AND (c->'keys' ? (work_action_prefix(r,a)||'.workspace')
 OR (c->'keys' ? (work_action_prefix(r,a)||'.own') AND (c->>'actor')::uuid=ANY(responsibles))
 OR (c->'keys' ? (work_action_prefix(r,a)||'.team') AND EXISTS(SELECT 1 FROM unnest(responsibles)x WHERE c->'team' ? x::text))),false)
$$;

CREATE OR REPLACE FUNCTION public.project_task_comment_access(p_task uuid,p_action text,p_author uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid;s uuid[];BEGIN
 IF p_action NOT IN('view','create','update','delete') OR p_author IS NULL THEN RETURN false;END IF;
 SELECT workspace_id,array_append(coalesce(assignee_ids,'{}'),assignee_id)
 INTO w,s FROM public.project_tasks WHERE id=p_task;
 IF w IS NULL OR NOT public.work_context_access(c,w,'techprojects.task_comments',p_action,s)
   OR NOT public.work_record_access('techprojects.tasks',p_task,'view') THEN RETURN false;END IF;
 IF p_action='create' AND p_author<>(c->>'actor')::uuid THEN RETURN false;END IF;
 IF p_action IN('update','delete') AND p_author<>(c->>'actor')::uuid
   AND NOT (c->'keys' ? ('techprojects.task_comments.'||p_action||'.workspace')) THEN RETURN false;END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.project_task_comment_access(uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_task_comment_access(uuid,text,uuid) TO authenticated,service_role;

CREATE POLICY project_task_comments_select ON public.project_task_comments
FOR SELECT TO authenticated
USING(deleted_at IS NULL AND public.project_task_comment_access(task_id,'view',author_id));
CREATE POLICY project_task_comments_insert ON public.project_task_comments
FOR INSERT TO authenticated
WITH CHECK(deleted_at IS NULL AND author_id=auth.uid() AND public.project_task_comment_access(task_id,'create',author_id));
CREATE POLICY project_task_comments_update ON public.project_task_comments
FOR UPDATE TO authenticated
USING(deleted_at IS NULL AND (
  public.project_task_comment_access(task_id,'update',author_id)
  OR public.project_task_comment_access(task_id,'delete',author_id)
))
WITH CHECK(
  (deleted_at IS NULL AND public.project_task_comment_access(task_id,'update',author_id))
  OR (deleted_at IS NOT NULL AND deleted_by=auth.uid() AND public.project_task_comment_access(task_id,'delete',author_id))
);

CREATE OR REPLACE FUNCTION public.project_task_comment_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF new.workspace_id<>old.workspace_id OR new.task_id<>old.task_id OR new.author_id<>old.author_id
   OR new.created_at<>old.created_at OR old.deleted_at IS NOT NULL OR new.deleted_at<old.deleted_at THEN
   RAISE EXCEPTION 'Identidade e histórico do comentário são imutáveis.' USING ERRCODE='23514';
 END IF;
 IF new.deleted_at IS NULL AND char_length(btrim(new.body)) NOT BETWEEN 1 AND 5000 THEN
   RAISE EXCEPTION 'Comentário deve ter entre 1 e 5000 caracteres.' USING ERRCODE='23514';
 END IF;
 IF new.deleted_at IS NOT NULL THEN new.deleted_by:=auth.uid();END IF;
 new.updated_at:=now();
 RETURN new;
END $$;
CREATE TRIGGER project_task_comments_guard
BEFORE UPDATE ON public.project_task_comments
FOR EACH ROW EXECUTE FUNCTION public.project_task_comment_guard();

CREATE OR REPLACE FUNCTION public.project_task_comment_remove(p_comment uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c public.project_task_comments%ROWTYPE;BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticação obrigatória.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.project_task_comments WHERE id=p_comment AND deleted_at IS NULL;
 IF c.id IS NULL OR NOT public.project_task_comment_access(c.task_id,'delete',c.author_id) THEN
   RAISE EXCEPTION 'Comentário indisponível ou sem permissão.' USING ERRCODE='42501';
 END IF;
 UPDATE public.project_task_comments SET deleted_at=now(),deleted_by=auth.uid() WHERE id=c.id AND deleted_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.project_task_comment_remove(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_task_comment_remove(uuid) TO authenticated,service_role;

COMMENT ON TABLE public.project_task_comments IS 'Comentários de tarefas; exclusão lógica preserva auditoria. Acesso por permissões task_comments e visibilidade da tarefa.';
NOTIFY pgrst,'reload schema';