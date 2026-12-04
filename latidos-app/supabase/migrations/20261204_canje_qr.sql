-- Canje de bonos por QR
-- Ejecutar una vez en Supabase > SQL Editor.
--
-- Cada canje guarda un identificador aleatorio (qr_token), el comercio y el usuario.
-- La función canjear_qr valida y marca el canje en una sola operación atómica,
-- así que un mismo QR no puede usarse dos veces ni en otro comercio ni para otro usuario.

alter table public.transactions
  add column if not exists comercio_id bigint references public.comercios(id) on delete set null,
  add column if not exists qr_token    uuid,
  add column if not exists expires_at  timestamptz,
  add column if not exists canjeado_at timestamptz;

create unique index if not exists transactions_qr_token_key
  on public.transactions (qr_token);

create or replace function public.canjear_qr(
  p_token       uuid,
  p_comercio_id bigint,
  p_user_id     bigint,
  p_importe     numeric
)
returns public.transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.transactions;
begin
  if p_token is null or p_comercio_id is null or p_user_id is null then
    raise exception 'QR_INCOMPLETO';
  end if;
  if p_importe is null or p_importe <= 0 then
    raise exception 'IMPORTE_INVALIDO';
  end if;

  -- Canje atómico: solo una petición puede pasar de pendiente a canjeado.
  update public.transactions
     set importe_compra = p_importe,
         canjeado_at    = now()
   where qr_token    = p_token
     and comercio_id = p_comercio_id
     and user_id     = p_user_id
     and canjeado_at is null
     and importe_compra is null
     and coalesce(latidos_usados, 0) > 0
     and expires_at > now()
  returning * into v_tx;

  if found then
    return v_tx;
  end if;

  -- No se pudo canjear: averiguar el motivo para mostrarlo en el panel.
  select * into v_tx from public.transactions where qr_token = p_token;

  if not found then
    raise exception 'QR_NO_ENCONTRADO';
  elsif v_tx.user_id <> p_user_id then
    raise exception 'QR_USUARIO_NO_COINCIDE';
  elsif v_tx.comercio_id is distinct from p_comercio_id then
    raise exception 'QR_OTRO_COMERCIO';
  elsif v_tx.canjeado_at is not null or coalesce(v_tx.importe_compra, 0) > 0 then
    raise exception 'QR_YA_CANJEADO';
  elsif coalesce(v_tx.latidos_usados, 0) = 0 or v_tx.importe_compra is not null then
    raise exception 'QR_CANCELADO';
  elsif v_tx.expires_at is null or v_tx.expires_at <= now() then
    raise exception 'QR_CADUCADO';
  else
    raise exception 'QR_NO_VALIDO';
  end if;
end;
$$;

revoke all on function public.canjear_qr(uuid, bigint, bigint, numeric) from public;
grant execute on function public.canjear_qr(uuid, bigint, bigint, numeric) to anon, authenticated;
