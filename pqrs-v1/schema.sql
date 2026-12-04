-- Ejecutar en proyecto Supabase NUEVO. No modifica tablas existentes.
create extension if not exists pgcrypto;
create table public.pq_orgs(id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null, notification_email text);
create table public.pq_members(org_id uuid references public.pq_orgs, user_id uuid references auth.users, role text not null check(role in ('admin','staff','council')), primary key(org_id,user_id));
create table public.pq_cases(id uuid primary key default gen_random_uuid(), org_id uuid not null references public.pq_orgs, radicado bigint generated always as identity unique, token_hash text not null, created_at timestamptz default now(), name text not null, email text not null, phone text, tower text not null, apartment text not null, category text not null, kind text not null, description text not null, source text, consent_at timestamptz not null default now(), status text not null default 'Recibida' check(status in ('Recibida','En gestión','Resuelta','Cerrada')), response text, assigned_to uuid, due_at timestamptz);
create table public.pq_events(id bigint generated always as identity primary key, case_id uuid not null references public.pq_cases, actor uuid, created_at timestamptz default now(), status text not null, response text);
create table public.pq_mail(id bigint generated always as identity primary key, case_id uuid references public.pq_cases, created_at timestamptz default now(), recipient text not null, subject text not null, state text not null, detail text);
alter table public.pq_orgs enable row level security; alter table public.pq_members enable row level security; alter table public.pq_cases enable row level security; alter table public.pq_events enable row level security; alter table public.pq_mail enable row level security;
-- Todas las operaciones de datos pasan por funciones servidor. Ningún acceso directo de clientes.
revoke all on public.pq_orgs,public.pq_members,public.pq_cases,public.pq_events,public.pq_mail from anon,authenticated;
create function public.pq_audit() returns trigger language plpgsql set search_path=public as $$ begin insert into pq_events(case_id, status,response) values(new.id,new.status,new.response); return new; end $$;
create trigger pq_audit_insert after insert on public.pq_cases for each row execute function public.pq_audit();
create function public.pq_update(p_id uuid,p_org uuid,p_actor uuid,p_status text,p_response text,p_due timestamptz,p_assigned uuid) returns void language plpgsql set search_path=public as $$ begin
if not exists(select 1 from pq_members where org_id=p_org and user_id=p_actor and role in ('admin','staff')) then raise exception 'No autorizado'; end if;
if p_assigned is not null and not exists(select 1 from pq_members where org_id=p_org and user_id=p_assigned and role in ('admin','staff')) then raise exception 'Responsable inválido'; end if;
update pq_cases set status=p_status,response=p_response,due_at=p_due,assigned_to=p_assigned where id=p_id and org_id=p_org;
if not found then raise exception 'Caso no encontrado'; end if;
insert into pq_events(case_id,actor,status,response) values(p_id,p_actor,p_status,p_response);
end $$;
revoke all on function public.pq_update(uuid,uuid,uuid,text,text,timestamptz,uuid) from public,anon,authenticated; grant execute on function public.pq_update(uuid,uuid,uuid,text,text,timestamptz,uuid) to service_role;
insert into public.pq_orgs(slug,name) values('arboleda','Conjunto Residencial Arboleda del Parque');
-- Después de crear el usuario en Authentication > Users, ejecutar (reemplazar correo):
-- insert into public.pq_members(org_id,user_id,role) select o.id,u.id,'admin' from public.pq_orgs o cross join auth.users u where o.slug='arboleda' and u.email='ADMIN@EJEMPLO.COM';
-- update public.pq_orgs set notification_email='ADMIN@EJEMPLO.COM' where slug='arboleda';
