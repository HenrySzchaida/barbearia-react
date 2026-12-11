-- Retorna os intervalos já reservados para um barbeiro em uma data.
-- O cliente pode consultar horários, mas não recebe dados pessoais de ninguém.
CREATE OR REPLACE FUNCTION public.horarios_ocupados(
    p_barbeiro_id UUID,
    p_data DATE
)
RETURNS TABLE (
    horario_inicio TIME,
    horario_fim TIME
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT a.horario_inicio, a.horario_fim
    FROM public.agendamentos AS a
    WHERE a.barbeiro_id = p_barbeiro_id
      AND a.data_agendamento = p_data
      AND a.status <> 'cancelado';
$$;

REVOKE ALL ON FUNCTION public.horarios_ocupados(UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.horarios_ocupados(UUID, DATE) TO anon, authenticated;
