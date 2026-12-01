-- 003: شعار الجمعية
-- يُشغَّل مرة واحدة في Supabase SQL Editor (آمن لإعادة التشغيل)
alter table public.app_settings add column if not exists logo_path text;
alter table public.app_settings add column if not exists logo_on_contract boolean not null default true;

notify pgrst, 'reload schema';
