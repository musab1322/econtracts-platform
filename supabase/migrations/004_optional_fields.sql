-- 004: السماح ببيانات موظف ناقصة (الجوال/البريد/الوظيفة) تُستكمل لاحقاً من الموظف
-- يُشغَّل مرة واحدة في Supabase SQL Editor (آمن لإعادة التشغيل)
alter table public.employees alter column phone drop not null;

notify pgrst, 'reload schema';
