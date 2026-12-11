-- Controle financeiro: um registro de pagamento por agendamento.
-- Execute no Supabase > SQL Editor usando o usuário proprietário do projeto.

CREATE TABLE IF NOT EXISTS public.pagamentos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agendamento_id UUID NOT NULL UNIQUE REFERENCES public.agendamentos(id) ON DELETE CASCADE,
  valor NUMERIC(10,2) NOT NULL CHECK (valor >= 0),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','pago')),
  forma_pagamento TEXT CHECK (forma_pagamento IN ('dinheiro','pix','cartao_credito','cartao_debito','outro')),
  data_pagamento TIMESTAMPTZ,
  observacao TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pagamento_pago_tem_data CHECK (status <> 'pago' OR data_pagamento IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS pagamentos_status_idx ON public.pagamentos(status);
CREATE INDEX IF NOT EXISTS pagamentos_data_pagamento_idx ON public.pagamentos(data_pagamento);

ALTER TABLE public.pagamentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins gerenciam pagamentos" ON public.pagamentos;
CREATE POLICY "Admins gerenciam pagamentos"
ON public.pagamentos
FOR ALL
TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.perfis p WHERE p.id = auth.uid() AND p.papel = 'admin')
)
WITH CHECK (
  EXISTS (SELECT 1 FROM public.perfis p WHERE p.id = auth.uid() AND p.papel = 'admin')
);

COMMENT ON TABLE public.pagamentos IS 'Controle de pagamentos dos agendamentos da barbearia.';
NOTIFY pgrst, 'reload schema';
