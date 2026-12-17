-- ============================================================
-- IA assíncrona (17/12/2026): ia_jobs
-- ============================================================
-- A análise do Insights leva ~80 s; no iPad/5G a conexão parada era derrubada
-- e a resposta (já paga) se perdia ("Sem conexão com o servidor de IA").
-- Agora ia-copiloto com { async: true } cria um pedido aqui, responde na hora
-- com o id e processa em segundo plano (EdgeRuntime.waitUntil); o navegador
-- consulta o pedido até ficar 'ok' ou 'erro'. Cada usuário só vê os seus.
-- ============================================================
create table if not exists public.ia_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  modo text not null,
  status text not null default 'processando' check (status in ('processando','ok','erro')),
  resultado jsonb,
  erro text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ia_jobs_user on public.ia_jobs (user_id, created_at desc);
alter table public.ia_jobs enable row level security;
drop policy if exists ia_jobs_select_own on public.ia_jobs;
create policy ia_jobs_select_own on public.ia_jobs for select to authenticated using (user_id = auth.uid());
drop policy if exists ia_jobs_insert_own on public.ia_jobs;
create policy ia_jobs_insert_own on public.ia_jobs for insert to authenticated with check (user_id = auth.uid());
drop policy if exists ia_jobs_update_own on public.ia_jobs;
create policy ia_jobs_update_own on public.ia_jobs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.ia_jobs to authenticated;
drop policy if exists ia_jobs_delete_own on public.ia_jobs;
create policy ia_jobs_delete_own on public.ia_jobs for delete to authenticated using (user_id = auth.uid());
grant delete on public.ia_jobs to authenticated;
