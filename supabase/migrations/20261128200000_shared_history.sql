-- Interventi in cooperativa: an intervention made in a project shared with other people keeps the project's id, and
-- every member of that project can read it (the others' own interventions stay private). Only its author deletes it.
ALTER TABLE public.intervention_history ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS intervention_history_project ON public.intervention_history (project_id) WHERE project_id IS NOT NULL;
DROP POLICY IF EXISTS "project members read shared history" ON public.intervention_history;
CREATE POLICY "project members read shared history" ON public.intervention_history FOR SELECT TO authenticated
  USING (project_id IS NOT NULL AND public.project_role(project_id) IS NOT NULL);
