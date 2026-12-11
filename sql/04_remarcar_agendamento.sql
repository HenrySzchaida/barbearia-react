-- Remarcação segura de agendamentos pelo painel administrativo.
-- Execute este arquivo no SQL Editor do Supabase.

CREATE OR REPLACE FUNCTION public.remarcar_agendamento(
    p_agendamento_id UUID,
    p_barbeiro_id UUID,
    p_data DATE,
    p_horario_inicio TIME
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_agendamento public.agendamentos%ROWTYPE;
    v_duracao INTEGER;
    v_horario_fim TIME;
    v_expediente public.expediente_barbeiros%ROWTYPE;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.perfis
        WHERE id = auth.uid() AND papel = 'admin'
    ) THEN
        RAISE EXCEPTION 'Apenas administradores podem remarcar agendamentos.';
    END IF;

    SELECT * INTO v_agendamento
    FROM public.agendamentos
    WHERE id = p_agendamento_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Agendamento não encontrado.';
    END IF;
    IF v_agendamento.status IN ('cancelado', 'concluido') THEN
        RAISE EXCEPTION 'Agendamentos cancelados ou concluídos não podem ser remarcados.';
    END IF;
    IF p_data IS NULL OR p_data < CURRENT_DATE OR p_horario_inicio IS NULL THEN
        RAISE EXCEPTION 'Escolha uma data e horário futuros válidos.';
    END IF;

    SELECT duracao_minutos INTO v_duracao
    FROM public.servicos
    WHERE id = v_agendamento.servico_id AND ativo = TRUE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'O serviço deste agendamento não está mais disponível.';
    END IF;

    PERFORM 1 FROM public.barbeiros
    WHERE id = p_barbeiro_id AND ativo = TRUE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Barbeiro indisponível.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.ausencias_barbeiros
        WHERE barbeiro_id = p_barbeiro_id
          AND p_data BETWEEN data_inicio AND data_fim
    ) THEN
        RAISE EXCEPTION 'Este profissional está de folga ou ausente nesta data.';
    END IF;

    SELECT * INTO v_expediente
    FROM public.expediente_barbeiros
    WHERE barbeiro_id = p_barbeiro_id
      AND dia_semana = EXTRACT(DOW FROM p_data)::SMALLINT
      AND ativo = TRUE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Este profissional não atende neste dia da semana.';
    END IF;

    v_horario_fim := p_horario_inicio + make_interval(mins => v_duracao);
    IF p_horario_inicio < v_expediente.hora_inicio
       OR v_horario_fim > v_expediente.hora_fim THEN
        RAISE EXCEPTION 'Horário fora do expediente deste profissional.';
    END IF;
    IF v_expediente.intervalo_inicio IS NOT NULL
       AND p_horario_inicio < v_expediente.intervalo_fim
       AND v_horario_fim > v_expediente.intervalo_inicio THEN
        RAISE EXCEPTION 'Este horário coincide com o intervalo do profissional.';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_barbeiro_id::TEXT || ':' || p_data::TEXT, 0)
    );

    IF EXISTS (
        SELECT 1 FROM public.agendamentos
        WHERE barbeiro_id = p_barbeiro_id
          AND data_agendamento = p_data
          AND id <> p_agendamento_id
          AND status <> 'cancelado'
          AND horario_inicio < v_horario_fim
          AND horario_fim > p_horario_inicio
    ) THEN
        RAISE EXCEPTION 'Este horário não está disponível.';
    END IF;

    UPDATE public.agendamentos
    SET barbeiro_id = p_barbeiro_id,
        data_agendamento = p_data,
        horario_inicio = p_horario_inicio,
        horario_fim = v_horario_fim
    WHERE id = p_agendamento_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remarcar_agendamento(UUID, UUID, DATE, TIME) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remarcar_agendamento(UUID, UUID, DATE, TIME) TO authenticated;
NOTIFY pgrst, 'reload schema';
