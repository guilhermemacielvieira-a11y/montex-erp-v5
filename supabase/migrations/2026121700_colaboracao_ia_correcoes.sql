-- ============================================================
-- Colaboração & IA — correções (17/12/2026)
-- ============================================================
-- 1) Bucket `uploads` (anexos do Mural/Tarefas, mídias da produção, chat de
--    projetos). O app enviava para um bucket que NÃO existia; o erro virava um
--    endereço blob: local gravado como anexo (só abria na aba de quem enviou).
--    Público para leitura (o app usa getPublicUrl; nome do arquivo leva um UUID,
--    não é adivinhável); escrita/remoção só por usuário logado. Limite 20 MB.
-- 2) tarefas: o índice único (origem, origem_ref) era PARCIAL
--    (WHERE origem_ref IS NOT NULL) → o upsert ON CONFLICT (origem, origem_ref)
--    do motor de automações falhava sempre com 42P10 (ação "Criar tarefa").
--    Índice cheio é equivalente: NULL nunca conflita.
-- 3) tarefas.id: padrão 'TAR-' || epoch(now()) repetia o MESMO id para todas as
--    linhas de um INSERT em lote (now() é fixo na transação) → duplicate key.
--    Agora usa clock_timestamp() + sufixo aleatório.
-- 4) Realtime para relatorios_historico e relatorios_agendamentos (Histórico e
--    "Última execução" atualizam sozinhos quando o motor roda).
-- ============================================================

-- 1) Bucket de anexos
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', true, 20971520)
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit;

drop policy if exists "uploads_select_publico" on storage.objects;
create policy "uploads_select_publico" on storage.objects
  for select using (bucket_id = 'uploads');

drop policy if exists "uploads_insert_auth" on storage.objects;
create policy "uploads_insert_auth" on storage.objects
  for insert to authenticated with check (bucket_id = 'uploads');

drop policy if exists "uploads_update_auth" on storage.objects;
create policy "uploads_update_auth" on storage.objects
  for update to authenticated using (bucket_id = 'uploads') with check (bucket_id = 'uploads');

drop policy if exists "uploads_delete_auth" on storage.objects;
create policy "uploads_delete_auth" on storage.objects
  for delete to authenticated using (bucket_id = 'uploads');

-- 2) Índice único cheio para o ON CONFLICT do motor
drop index if exists public.uq_tarefas_origem;
create unique index uq_tarefas_origem on public.tarefas (origem, origem_ref);

-- 3) id único mesmo em INSERT em lote
alter table public.tarefas
  alter column id set default ('TAR-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS') || '-' || substr(md5(random()::text), 1, 6));

-- 4) Realtime dos relatórios
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'relatorios_historico') then
    alter publication supabase_realtime add table public.relatorios_historico;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'relatorios_agendamentos') then
    alter publication supabase_realtime add table public.relatorios_agendamentos;
  end if;
end $$;
