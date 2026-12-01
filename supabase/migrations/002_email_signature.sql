-- =====================================================================
--  ترحيل 002: البريد الإلكتروني + خيارات موضع التوقيع
--  شغّله مرة واحدة من Supabase → SQL Editor (آمن لإعادة التشغيل)
-- =====================================================================

-- 1) البريد الإلكتروني للموظف ونسخته في العقد الموقّع
alter table public.employees add column if not exists email text;
alter table public.contracts add column if not exists email text;

-- 2) موضع التوقيع في قوالب المحرر:
--    table = داخل جدول بيانات الموظف (أو مكان {{التوقيع}} في النص)
--    free  = موضع حر تحدده الإدارة بالسحب على الصفحة الأخيرة (signature_box)
alter table public.contract_templates
  add column if not exists signature_placement text not null default 'table';
alter table public.contract_templates
  add column if not exists signature_size int not null default 90; -- ارتفاع التوقيع بالبكسل
do $$ begin
  alter table public.contract_templates
    add constraint contract_templates_sig_placement_chk check (signature_placement in ('table', 'free'));
exception when duplicate_object then null; end $$;

-- 3) إضافة البريد إلى عرض حالة التوقيع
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
  e.email
from public.employees e
left join public.job_roles r on r.id = e.role_id
left join public.app_settings s on s.id = 1
left join public.contracts c
  on c.employee_id = e.id
 and c.status = 'signed'
 and c.contract_year = s.contract_year;

-- تحديث ذاكرة PostgREST
notify pgrst, 'reload schema';
