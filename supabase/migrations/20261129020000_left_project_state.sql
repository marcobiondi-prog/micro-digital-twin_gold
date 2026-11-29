-- Ritrova l'area di lavoro, as a copy of one's own (asked "Una copia tua"): who left a project reads its whole
-- simulation state (place, area, interventions) to copy it into their own work; the project itself stays the admin's.
DROP FUNCTION IF EXISTS public.left_project_info(uuid);
CREATE FUNCTION public.left_project_info(p uuid) RETURNS TABLE (name text, kind text, owner_name text, location jsonb, area jsonb, state jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT pr.name, pr.kind, coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)),
         pr.state->'location', pr.state->'area', pr.state
  FROM public.projects pr JOIN auth.users u ON u.id = pr.owner
  WHERE pr.id = p AND EXISTS (SELECT 1 FROM public.project_left l WHERE l.project_id = p AND l.user_id = auth.uid())
$$;
REVOKE EXECUTE ON FUNCTION public.left_project_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.left_project_info(uuid) TO authenticated;
