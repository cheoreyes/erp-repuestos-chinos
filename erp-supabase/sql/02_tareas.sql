-- ERP Repuestos Chinos en Supabase — tareas programadas (Supabase Cron).
-- Tasa BCV automática todos los días a las 7:00 a. m. de Venezuela (11:00 UTC).
-- Llama al servidor (Edge Function «erp») con la operación tasaDiariaAutomatica: si ese día ya hay tasa automática
-- no hace nada. Al pasar a otro proyecto, cambiar la dirección del servidor.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'erp-tasa-bcv';
select cron.schedule('erp-tasa-bcv', '0 11 * * *', $$
  select net.http_post(
    url := 'https://mpmuukivziyovqqfqxmz.supabase.co/functions/v1/erp',
    body := '{"fn":"tasaDiariaAutomatica","args":[]}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);
