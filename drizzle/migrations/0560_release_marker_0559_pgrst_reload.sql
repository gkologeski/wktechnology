-- Release marker: dispara o executor oficial para aplicar a 0559_project_hours_rls_pagination (revisada na CI, run 48596511152).
-- Não repete o corpo da 0559; apenas recarrega o cache de schema da API.
NOTIFY pgrst, 'reload schema';