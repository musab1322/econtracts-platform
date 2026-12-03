-- 006: العنوان الوطني المختصر + اعتماد عقود غير المسجلين
-- يُشغَّل مرة واحدة في Supabase SQL Editor (آمن لإعادة التشغيل، ولا يحذف بيانات)

alter table public.employees add column if not exists national_address text;   -- مثال: RRRD2929
alter table public.contracts add column if not exists national_address text;

-- عقد من رقم هوية غير مسجل لدى الإدارة يبقى "بانتظار الاعتماد" حتى توافق الإدارة
alter table public.contracts add column if not exists approval_status text not null default 'approved';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_approval_status_chk') then
    alter table public.contracts
      add constraint contracts_approval_status_chk check (approval_status in ('approved', 'pending'));
  end if;
end $$;
create index if not exists contracts_approval_idx on public.contracts(approval_status) where approval_status = 'pending';

create or replace view public.employee_status
with (security_invoker = true) as
select
  e.id,
  e.full_name,
  e.national_id,
  e.phone,
  e.role_id,
  r.name        as role_name,
  r.folder_name as folder_name,
  e.invite_token,
  e.source,
  e.reminders_sent,
  e.last_reminded_at,
  e.created_at,
  c.id          as contract_id,
  c.signed_at,
  c.pdf_path,
  c.image_path,
  c.file_name,
  c.whatsapp_status,
  (c.id is not null) as is_signed,
  e.email,
  e.national_address,
  c.approval_status
from public.employees e
left join public.job_roles r on r.id = e.role_id
left join public.app_settings s on s.id = 1
left join public.contracts c
  on c.employee_id = e.id
 and c.status = 'signed'
 and c.contract_year = s.contract_year;

notify pgrst, 'reload schema';
