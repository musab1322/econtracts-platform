-- 005: تعديل بيانات الموظفين بعد التوقيع
--  - طلبات تعديل يرفعها الموظف وتعتمدها الإدارة
--  - رابط تعديل مباشر (لمرة واحدة) ترسله الإدارة للموظف
-- يُشغَّل مرة واحدة في Supabase SQL Editor (آمن لإعادة التشغيل)

create table if not exists public.edit_requests (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid not null references public.employees(id) on delete cascade,
  contract_id        uuid references public.contracts(id) on delete set null,
  source             text not null default 'request' check (source in ('request', 'link')),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  old_data           jsonb not null default '{}'::jsonb,   -- {full_name, phone, email}
  new_data           jsonb not null default '{}'::jsonb,
  employee_note      text,
  admin_note         text,
  upload_secret_hash text,                                 -- لتحديث ملف العقد من متصفح الموظف (رابط التعديل)
  created_at         timestamptz not null default now(),
  decided_at         timestamptz,
  decided_by         uuid
);
create index if not exists edit_requests_status_idx on public.edit_requests(status, created_at desc);
create index if not exists edit_requests_employee_idx on public.edit_requests(employee_id);

alter table public.employees add column if not exists edit_token uuid unique;
alter table public.employees add column if not exists edit_token_expires_at timestamptz;

alter table public.edit_requests enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'edit_requests' and policyname = 'edit_requests_admin_all') then
    create policy edit_requests_admin_all on public.edit_requests
      for all to authenticated using (public.is_admin()) with check (public.is_admin());
  end if;
  begin
    alter publication supabase_realtime add table public.edit_requests;
  exception when duplicate_object then null; when undefined_object then null;
  end;
end $$;

notify pgrst, 'reload schema';
