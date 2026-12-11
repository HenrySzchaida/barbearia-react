-- ============================================================
-- EXPEDIENTE SEMANAL, INTERVALOS E AUSÊNCIAS DOS BARBEIROS
-- Execute este arquivo no SQL Editor do Supabase.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.expediente_barbeiros (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    barbeiro_id UUID NOT NULL REFERENCES public.barbeiros(id) ON DELETE CASCADE,
    dia_semana SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    hora_inicio TIME NOT NULL DEFAULT '10:00',
    hora_fim TIME NOT NULL DEFAULT '20:00',
    intervalo_inicio TIME,
    intervalo_fim TIME,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT expediente_horario_valido CHECK (hora_inicio < hora_fim),
    CONSTRAINT expediente_intervalo_valido CHECK (
        (intervalo_inicio IS NULL AND intervalo_fim IS NULL)
        OR (
            intervalo_inicio IS NOT NULL
            AND intervalo_fim IS NOT NULL
            AND intervalo_inicio < intervalo_fim
            AND intervalo_inicio >= hora_inicio
            AND intervalo_fim <= hora_fim
        )
    ),
    CONSTRAINT expediente_barbeiro_dia_unico UNIQUE (barbeiro_id, dia_semana)
);

CREATE TABLE IF NOT EXISTS public.ausencias_barbeiros (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    barbeiro_id UUID NOT NULL REFERENCES public.barbeiros(id) ON DELETE CASCADE,
    data_inicio DATE NOT NULL,
    data_fim DATE NOT NULL,
    motivo TEXT NOT NULL DEFAULT 'Folga/ausência',
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ausencia_periodo_valido CHECK (data_inicio <= data_fim)
);

CREATE INDEX IF NOT EXISTS idx_expediente_barbeiro_dia
    ON public.expediente_barbeiros (barbeiro_id, dia_semana);
CREATE INDEX IF NOT EXISTS idx_ausencias_barbeiro_periodo
    ON public.ausencias_barbeiros (barbeiro_id, data_inicio, data_fim);

-- Cria um expediente inicial para os barbeiros já cadastrados:
-- segunda a sábado, 10h às 20h; domingo fechado.
INSERT INTO public.expediente_barbeiros
    (barbeiro_id, dia_semana, ativo, hora_inicio, hora_fim)
SELECT b.id, d.dia,
       (d.dia BETWEEN 1 AND 6),
       TIME '10:00', TIME '20:00'
FROM public.barbeiros b
CROSS JOIN generate_series(0, 6) AS d(dia)
ON CONFLICT (barbeiro_id, dia_semana) DO NOTHING;

ALTER TABLE public.expediente_barbeiros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ausencias_barbeiros ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.expediente_barbeiros, public.ausencias_barbeiros TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.expediente_barbeiros, public.ausencias_barbeiros TO authenticated;

DROP POLICY IF EXISTS "Publico consulta expediente" ON public.expediente_barbeiros;
CREATE POLICY "Publico consulta expediente"
ON public.expediente_barbeiros FOR SELECT TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS "Admin gerencia expediente" ON public.expediente_barbeiros;
CREATE POLICY "Admin gerencia expediente"
ON public.expediente_barbeiros FOR ALL TO authenticated
USING (EXISTS (
    SELECT 1 FROM public.perfis p
    WHERE p.id = auth.uid() AND p.papel = 'admin'
))
WITH CHECK (EXISTS (
    SELECT 1 FROM public.perfis p
    WHERE p.id = auth.uid() AND p.papel = 'admin'
));

DROP POLICY IF EXISTS "Publico consulta ausencias" ON public.ausencias_barbeiros;
CREATE POLICY "Publico consulta ausencias"
ON public.ausencias_barbeiros FOR SELECT TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS "Admin gerencia ausencias" ON public.ausencias_barbeiros;
CREATE POLICY "Admin gerencia ausencias"
ON public.ausencias_barbeiros FOR ALL TO authenticated
USING (EXISTS (
    SELECT 1 FROM public.perfis p
    WHERE p.id = auth.uid() AND p.papel = 'admin'
))
WITH CHECK (EXISTS (
    SELECT 1 FROM public.perfis p
    WHERE p.id = auth.uid() AND p.papel = 'admin'
));

-- Atualiza a função de criação para respeitar expediente, intervalo e ausências.
CREATE OR REPLACE FUNCTION public.criar_agendamento(
    p_cliente_nome TEXT,
    p_cliente_telefone TEXT,
    p_barbeiro_id UUID,
    p_servico_id UUID,
    p_data DATE,
    p_horario_inicio TIME
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_duracao INTEGER;
    v_horario_fim TIME;
    v_agendamento_id UUID;
    v_expediente public.expediente_barbeiros%ROWTYPE;
BEGIN
    IF p_cliente_nome IS NULL OR LENGTH(TRIM(p_cliente_nome)) < 2 THEN
        RAISE EXCEPTION 'Informe um nome válido.';
    END IF;
    IF p_cliente_telefone IS NULL OR LENGTH(TRIM(p_cliente_telefone)) < 8 THEN
        RAISE EXCEPTION 'Informe um telefone válido.';
    END IF;
    IF p_data IS NULL OR p_data < CURRENT_DATE THEN
        RAISE EXCEPTION 'Escolha uma data válida.';
    END IF;

    SELECT duracao_minutos INTO v_duracao
    FROM public.servicos
    WHERE id = p_servico_id AND ativo = TRUE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Serviço indisponível.';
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
          AND status <> 'cancelado'
          AND horario_inicio < v_horario_fim
          AND horario_fim > p_horario_inicio
    ) THEN
        RAISE EXCEPTION 'Este horário não está disponível.';
    END IF;

    INSERT INTO public.agendamentos (
        cliente_nome, cliente_telefone, barbeiro_id, servico_id,
        data_agendamento, horario_inicio, horario_fim, status
    ) VALUES (
        TRIM(p_cliente_nome), TRIM(p_cliente_telefone), p_barbeiro_id,
        p_servico_id, p_data, p_horario_inicio, v_horario_fim, 'pendente'
    ) RETURNING id INTO v_agendamento_id;

    RETURN v_agendamento_id;
END;
$$;

REVOKE ALL ON FUNCTION public.criar_agendamento(TEXT, TEXT, UUID, UUID, DATE, TIME) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.criar_agendamento(TEXT, TEXT, UUID, UUID, DATE, TIME) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Garante expediente inicial também para barbeiros cadastrados futuramente.
CREATE OR REPLACE FUNCTION public.criar_expediente_padrao_barbeiro()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.expediente_barbeiros
        (barbeiro_id, dia_semana, ativo, hora_inicio, hora_fim)
    SELECT NEW.id, d.dia, (d.dia BETWEEN 1 AND 6), TIME '10:00', TIME '20:00'
    FROM generate_series(0, 6) AS d(dia)
    ON CONFLICT (barbeiro_id, dia_semana) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_expediente_padrao_barbeiro ON public.barbeiros;
CREATE TRIGGER trigger_expediente_padrao_barbeiro
AFTER INSERT ON public.barbeiros
FOR EACH ROW EXECUTE FUNCTION public.criar_expediente_padrao_barbeiro();

NOTIFY pgrst, 'reload schema';
