import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';
import { localDateString, getTimeSlots, money } from './utils';

// Converte os registros do Supabase para o formato utilizado pelos componentes React.
function mapService(row) {
  return { id: row.id, name: row.nome, price: Number(row.preco), duration: row.duracao_minutos, image: '/assets/corte1.png' };
}
function mapBarber(row) {
  return { id: row.id, name: row.nome };
}
function mapBooking(row) {
  return {
    id: row.id,
    name: row.cliente_nome,
    phone: row.cliente_telefone,
    barberId: row.barbeiro_id,
    serviceId: row.servico_id,
    serviceName: row.servicos?.nome || 'Serviço',
    price: Number(row.servicos?.preco || 0),
    duration: row.servicos?.duracao_minutos || 30,
    barberName: row.barbeiros?.nome || '—',
    date: row.data_agendamento,
    time: String(row.horario_inicio).slice(0, 5),
    endTime: String(row.horario_fim).slice(0, 5),
    status: ({ pendente: 'Pendente', confirmado: 'Confirmado', concluido: 'Concluído', cancelado: 'Cancelado' })[row.status] || row.status,
  };
}

export default function App() {
  const [page, setPage] = useState(window.location.hash === '#admin' ? 'admin' : 'home');
  const [services, setServices] = useState([]);
  const [allServices, setAllServices] = useState([]);
  const [barbers, setBarbers] = useState([]);
  const [allBarbers, setAllBarbers] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [absences, setAbsences] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [user, setUser] = useState(null);
  const [adminProfile, setAdminProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  const notify = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 5000);
  };

  async function loadCatalog() {
    const [serviceResult, barberResult, scheduleResult, absenceResult] = await Promise.all([
      supabase.from('servicos').select('*').order('nome'),
      supabase.from('barbeiros').select('*').order('nome'),
      supabase.from('expediente_barbeiros').select('*'),
      supabase.from('ausencias_barbeiros').select('*'),
    ]);
    if (serviceResult.error) throw serviceResult.error;
    if (barberResult.error) throw barberResult.error;
    if (scheduleResult.error) throw scheduleResult.error;
    if (absenceResult.error) throw absenceResult.error;
    setAllServices(serviceResult.data || []);
    setServices((serviceResult.data || []).filter((item) => item.ativo).map(mapService));
    setAllBarbers(barberResult.data || []);
    setBarbers((barberResult.data || []).filter((item) => item.ativo).map(mapBarber));
    setSchedules(scheduleResult.data || []);
    setAbsences(absenceResult.data || []);
  }

  async function loadAdminData(currentUser) {
    if (!currentUser) {
      setAdminProfile(null);
      setBookings([]);
      return;
    }
    const { data: profile, error: profileError } = await supabase
      .from('perfis').select('id,nome,papel').eq('id', currentUser.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.papel !== 'admin') {
      setAdminProfile(null);
      setBookings([]);
      return;
    }
    setAdminProfile(profile);
    const { data, error } = await supabase
      .from('agendamentos')
      .select('id,cliente_nome,cliente_telefone,barbeiro_id,servico_id,data_agendamento,horario_inicio,horario_fim,status,servicos(nome,preco,duracao_minutos),barbeiros(nome)')
      .order('data_agendamento', { ascending: true })
      .order('horario_inicio', { ascending: true });
    if (error) throw error;
    setBookings((data || []).map(mapBooking));
  }

  useEffect(() => {
    let alive = true;
    async function initialize() {
      try {
        await loadCatalog();
        const { data: { session } } = await supabase.auth.getSession();
        if (alive) {
          setUser(session?.user || null);
          if (session?.user) await loadAdminData(session.user);
        }
      } catch (error) {
        if (alive) notify(`Não foi possível carregar os dados: ${error.message}`);
      } finally {
        if (alive) setLoading(false);
      }
    }
    initialize();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
      if (!session?.user) {
        setAdminProfile(null);
        setBookings([]);
      } else {
        // A consulta do perfil ocorre fora do callback para evitar bloqueios do Auth.
        setTimeout(() => loadAdminData(session.user).catch((error) => notify(error.message)), 0);
      }
    });
    const sync = () => setPage(window.location.hash === '#admin' ? 'admin' : 'home');
    window.addEventListener('hashchange', sync);
    return () => { alive = false; subscription.unsubscribe(); window.removeEventListener('hashchange', sync); };
  }, []);

  const go = (next) => {
    window.location.hash = next === 'admin' ? 'admin' : '';
    setPage(next);
    window.scrollTo(0, 0);
  };

  async function createBooking(data) {
    const { error } = await supabase.rpc('criar_agendamento', {
      p_cliente_nome: data.name,
      p_cliente_telefone: data.phone,
      p_barbeiro_id: data.barberId,
      p_servico_id: data.serviceId,
      p_data: data.date,
      p_horario_inicio: data.time,
    });
    if (error) return { ok: false, message: error.message.includes('horário') || error.message.includes('horario') ? error.message : `Não foi possível reservar: ${error.message}` };
    if (user && adminProfile) await loadAdminData(user);
    return { ok: true, message: 'Solicitação de agendamento registrada! Aguarde a confirmação da barbearia.' };
  }

  async function login(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const { data: profile, error: profileError } = await supabase
      .from('perfis').select('id,nome,papel').eq('id', data.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.papel !== 'admin') {
      await supabase.auth.signOut();
      throw new Error('Este usuário não possui perfil de administrador.');
    }
    setUser(data.user);
    setAdminProfile(profile);
    await loadAdminData(data.user);
  }

  async function logout() {
    const { error } = await supabase.auth.signOut();
    if (error) notify(error.message);
    setAdminProfile(null);
    setBookings([]);
  }

  async function updateBooking(id, changes) {
    const status = ({ Pendente: 'pendente', Confirmado: 'confirmado', Concluído: 'concluido', Cancelado: 'cancelado' })[changes.status];
    const { error } = await supabase.from('agendamentos').update({ status }).eq('id', id);
    if (error) throw error;
    await loadAdminData(user);
  }
  async function deleteBooking(id) {
    const { error } = await supabase.from('agendamentos').delete().eq('id', id);
    if (error) throw error;
    await loadAdminData(user);
  }
  async function addService(service) {
    const { error } = await supabase.from('servicos').insert({ nome: service.name, descricao: service.description || '', preco: service.price, duracao_minutos: service.duration, ativo: true });
    if (error) throw error;
    await loadCatalog();
  }
  async function deactivateService(id) {
    const { error } = await supabase.from('servicos').update({ ativo: false }).eq('id', id);
    if (error) throw error;
    await loadCatalog();
  }
  async function updateService(id, service) {
    const { error } = await supabase.from('servicos').update({ nome: service.name, descricao: service.description || '', preco: service.price, duracao_minutos: service.duration, ativo: service.active }).eq('id', id);
    if (error) throw error;
    await loadCatalog();
  }
  async function addBarber(name) {
    const { error } = await supabase.from('barbeiros').insert({ nome: name, ativo: true });
    if (error) throw error;
    await loadCatalog();
  }
  async function updateBarber(id, changes) {
    const { error } = await supabase.from('barbeiros').update({ nome: changes.name, ativo: changes.active }).eq('id', id);
    if (error) throw error;
    await loadCatalog();
  }
  async function deactivateBarber(id) {
    await updateBarber(id, { name: allBarbers.find((item) => item.id === id)?.nome || '', active: false });
  }
  async function saveSchedule(schedule) {
    const { error } = await supabase.from('expediente_barbeiros').upsert(schedule, { onConflict: 'barbeiro_id,dia_semana' });
    if (error) throw error;
    await loadCatalog();
  }
  async function addAbsence(absence) {
    const { error } = await supabase.from('ausencias_barbeiros').insert(absence);
    if (error) throw error;
    await loadCatalog();
  }
  async function removeAbsence(id) {
    const { error } = await supabase.from('ausencias_barbeiros').delete().eq('id', id);
    if (error) throw error;
    await loadCatalog();
  }

  if (loading) return <div className="admin-login"><div className="login-card"><h2>Carregando barbearia...</h2></div></div>;

  return <>
    {notice && <div className="toast" role="status">{notice}</div>}
    {page === 'admin' ? (
      <Admin bookings={bookings} services={services} allServices={allServices} barbers={barbers} allBarbers={allBarbers} schedules={schedules} absences={absences} user={user} profile={adminProfile}
        onLogin={login} onLogout={logout} onBack={() => go('home')}
        onUpdate={async (id, changes) => { try { await updateBooking(id, changes); } catch (e) { notify(e.message); } }}
        onReschedule={async (id, changes) => { try { const { error } = await supabase.rpc('remarcar_agendamento', { p_agendamento_id: id, p_barbeiro_id: changes.barberId, p_data: changes.date, p_horario_inicio: changes.time }); if (error) throw error; await loadAdminData(user); notify('Agendamento remarcado com sucesso.'); } catch (e) { notify(e.message || 'Não foi possível remarcar o agendamento.'); throw e; } }}
        onDelete={async (id) => { try { await deleteBooking(id); } catch (e) { notify(e.message); } }}
        onAddService={async (item) => { try { await addService(item); notify('Serviço cadastrado.'); } catch (e) { notify(e.message); throw e; } }}
        onDeleteService={async (id) => { try { await deactivateService(id); notify('Serviço desativado.'); } catch (e) { notify(e.message); } }}
        onUpdateService={async (id, item) => { try { await updateService(id, item); notify('Serviço atualizado.'); } catch (e) { notify(e.message); throw e; } }}
        onAddBarber={async (name) => { try { await addBarber(name); notify('Barbeiro cadastrado.'); } catch (e) { notify(e.message); } }}
        onDeleteBarber={async (id) => { try { await deactivateBarber(id); notify('Barbeiro desativado.'); } catch (e) { notify(e.message); } }}
        onUpdateBarber={async (id, item) => { try { await updateBarber(id, item); notify('Profissional atualizado.'); } catch (e) { notify(e.message); throw e; } }}
        onSaveSchedule={async (item) => { try { await saveSchedule(item); notify('Expediente atualizado.'); } catch (e) { notify(e.message); } }}
        onAddAbsence={async (item) => { try { await addAbsence(item); notify('Folga/ausência cadastrada.'); } catch (e) { notify(e.message); } }}
        onRemoveAbsence={async (id) => { try { await removeAbsence(id); notify('Ausência removida.'); } catch (e) { notify(e.message); } }} />
    ) : (
      <Home services={services} barbers={barbers} schedules={schedules} absences={absences} onBook={createBooking} onAdmin={() => go('admin')} />
    )}
  </>;
}

function Home({ services, barbers, schedules, absences, onBook, onAdmin }) {
  const [showBooking, setShowBooking] = useState(false);
  const openBooking = () => setShowBooking(true);
  return <main>
    <section className="hero-wrap" id="inicio">
      <header className="topbar container">
        <a href="#inicio" className="brand"><img src="/assets/logo.svg" alt="Logo da barbearia" /></a>
        <nav><a href="#sobre">Sobre</a><a href="#servicos">Serviços</a><a href="#localizacao">Localização</a></nav>
        <button className="btn btn-outline" onClick={openBooking}>Agendar horário</button>
      </header>
      <div className="hero container">
        <span className="eyebrow">SEU ESTILO, NOSSA ESPECIALIDADE</span>
        <h1>CORTESIA E ESTILO: EXPRESSÕES DA SUA ATITUDE E IDENTIDADE</h1>
        <p>Seu próximo visual começa com um horário reservado.</p>
        <button className="btn btn-primary btn-large" onClick={openBooking}>Agendar meu horário <span>→</span></button>
        <div className="opening"><span className="status-dot" /> Atendimento de segunda a sábado, das 10h às 20h</div>
      </div>
    </section>
    <section className="about section" id="sobre"><div className="container about-grid"><div className="about-art"><img src="/assets/images.svg" alt="Ilustração da barbearia" /></div><div><span className="eyebrow">TRADIÇÃO E PERSONALIDADE</span><h2>Mais que um corte.<br/><em>Uma experiência.</em></h2><p>Um espaço pensado para cuidar do seu visual, com atenção aos detalhes e respeito ao seu estilo.</p><p className="muted">Escolha o serviço, encontre um horário disponível e venha renovar seu visual.</p><button className="btn btn-primary" onClick={openBooking}>Encontrar um horário</button></div></div></section>
    <section className="services section" id="servicos"><div className="container"><div className="section-heading"><span className="eyebrow">CUIDADO EM CADA DETALHE</span><h2>Nossos serviços</h2><p>Escolha o cuidado ideal para você.</p></div>
      {services.length ? <div className="service-grid">{services.map((service) => <article className="service-card" key={service.id}><img src={service.image} alt={service.name}/><div className="service-info"><div><h3>{service.name}</h3><p>{service.duration} minutos</p></div><strong>{money(service.price)}</strong></div><button className="service-book" onClick={openBooking}>Agendar serviço <span>↗</span></button></article>)}</div> : <p className="empty-slots">Os serviços serão cadastrados em breve.</p>}
    </div></section>
    <section className="booking-banner"><div className="container banner-inner"><div><span className="eyebrow">SEM FILAS, SEM COMPLICAÇÃO</span><h2>Reserve seu momento.</h2><p>Consulte os horários e agende em poucos passos.</p></div><button className="btn btn-primary btn-large" onClick={openBooking}>Fazer agendamento →</button></div></section>
    <section className="location section" id="localizacao"><div className="container"><div className="section-heading"><span className="eyebrow">VENHA NOS VISITAR</span><h2>Estamos esperando por você</h2></div><div className="map-frame"><iframe title="Mapa da barbearia" src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3601.3309845672807!2d-54.553987023781424!3d-25.494005735428846!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x94f69be78219fe3f%3A0x552075398bac966a!2sLancaster%20Barbearia%20%26%20Tattoo!5e0!3m2!1spt-BR!2sbr!4v1692493264294!5m2!1spt-BR!2sbr" loading="lazy" /></div></div></section>
    <footer className="footer"><img src="/assets/logo.svg" alt="Logo da barbearia"/><p>© {new Date().getFullYear()} Barbearia. Todos os direitos reservados.</p><button className="admin-link" onClick={onAdmin}>Área administrativa</button></footer>
    {showBooking && <BookingModal services={services} barbers={barbers} schedules={schedules} absences={absences} onClose={() => setShowBooking(false)} onBook={onBook}/>}
  </main>;
}

function BookingModal({ services, barbers, schedules, absences, onClose, onBook }) {
  const today = localDateString(new Date());
  const [serviceId, setServiceId] = useState(services[0]?.id || '');
  const [barberId, setBarberId] = useState(barbers[0]?.id || '');
  const [date, setDate] = useState(today);
  const [time, setTime] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [review, setReview] = useState(false);
  const [occupied, setOccupied] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const selectedService = services.find((item) => item.id === serviceId);

  useEffect(() => {
    let alive = true;
    async function loadOccupied() {
      if (!barberId || !date) { setOccupied([]); return; }
      setLoadingSlots(true);
      const { data, error: rpcError } = await supabase.rpc('horarios_ocupados', { p_barbeiro_id: barberId, p_data: date });
      if (alive) {
        if (rpcError) setError(`Não foi possível consultar os horários: ${rpcError.message}`);
        else setOccupied(data || []);
        setLoadingSlots(false);
      }
    }
    loadOccupied();
    return () => { alive = false; };
  }, [barberId, date]);

  const selectedDate = new Date(`${date}T12:00:00`);
  const weekday = selectedDate.getDay();
  const schedule = schedules.find((item) => item.barbeiro_id === barberId && Number(item.dia_semana) === weekday);
  const absence = absences.some((item) => item.barbeiro_id === barberId && date >= item.data_inicio && date <= item.data_fim);
  const slots = useMemo(() => getTimeSlots(schedule?.hora_inicio, schedule?.hora_fim).filter((slot) => {
    if (!selectedService || !schedule?.ativo || absence) return false;
    const [h, m] = slot.split(':').map(Number);
    const start = h * 60 + m;
    const end = start + Number(selectedService.duration);
    const open = Number(String(schedule.hora_inicio).slice(0, 2)) * 60 + Number(String(schedule.hora_inicio).slice(3, 5));
    const close = Number(String(schedule.hora_fim).slice(0, 2)) * 60 + Number(String(schedule.hora_fim).slice(3, 5));
    if (start < open || end > close) return false;
    if (schedule.intervalo_inicio && schedule.intervalo_fim) {
      const breakStart = Number(String(schedule.intervalo_inicio).slice(0, 2)) * 60 + Number(String(schedule.intervalo_inicio).slice(3, 5));
      const breakEnd = Number(String(schedule.intervalo_fim).slice(0, 2)) * 60 + Number(String(schedule.intervalo_fim).slice(3, 5));
      if (start < breakEnd && end > breakStart) return false;
    }
    if (date === today && start <= new Date().getHours() * 60 + new Date().getMinutes()) return false;
    return !occupied.some((booking) => {
      const [sh, sm] = String(booking.horario_inicio).slice(0, 5).split(':').map(Number);
      const [eh, em] = String(booking.horario_fim).slice(0, 5).split(':').map(Number);
      return start < eh * 60 + em && end > sh * 60 + sm;
    });
  }), [occupied, date, selectedService, today, schedule, absence]);

  async function submit(event) {
    event.preventDefault(); setError(''); setSuccess('');
    if (!name.trim() || !phone.trim() || !time || !serviceId || !barberId) { setError('Preencha todos os campos para continuar.'); return; }
    setReview(true);
  }

  async function confirmBooking() {
    setError('');
    setSubmitting(true);
    const result = await onBook({ name: name.trim(), phone: phone.trim(), serviceId, barberId, date, time });
    setSubmitting(false);
    if (result.ok) setSuccess(result.message); else { setError(result.message); setReview(false); }
  }

  // Número fictício usado somente para demonstrar o link de WhatsApp no portfólio.
  const whatsappNumber = '5545999999999';
  const selectedBarber = barbers.find((item) => item.id === barberId);
  const whatsappMessage = [
    'Olá! Gostaria de confirmar meu agendamento:',
    `Nome: ${name.trim()}`,
    `Telefone: ${phone.trim()}`,
    `Serviço: ${selectedService?.name || 'Não informado'}`,
    `Profissional: ${selectedBarber?.name || 'Não informado'}`,
    `Data: ${date.split('-').reverse().join('/')}`,
    `Horário: ${time}`,
    `Valor: ${money(selectedService?.price || 0)}`,
  ].join('\n');
  const whatsappLink = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(whatsappMessage)}`;

  return <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><section className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="booking-title"><button className="modal-close" onClick={onClose} aria-label="Fechar">×</button>
    {!success ? (!review ? <><span className="eyebrow">RESERVA ONLINE</span><h2 id="booking-title">Agende seu horário</h2><p className="modal-intro">Preencha os dados e escolha um horário disponível.</p>
      {(!services.length || !barbers.length) ? <p className="empty-slots">Ainda não há serviços ou barbeiros ativos para agendamento.</p> : <form onSubmit={submit} className="booking-form">
        <label>Serviço<select value={serviceId} onChange={(e) => {setServiceId(e.target.value); setTime('');}} required>{services.map((s) => <option key={s.id} value={s.id}>{s.name} — {money(s.price)} ({s.duration} min)</option>)}</select></label>
        <label>Barbeiro<select value={barberId} onChange={(e) => {setBarberId(e.target.value); setTime('');}} required>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label>Data<input type="date" min={today} value={date} onChange={(e) => {setDate(e.target.value); setTime('');}} required /></label>
        <div className="field-label">Horários disponíveis</div>
        {absence ? <p className="empty-slots">Este profissional está de folga/ausente nesta data.</p> : !schedule?.ativo ? <p className="empty-slots">Este profissional não atende neste dia da semana.</p> : loadingSlots ? <p className="empty-slots">Consultando horários...</p> : slots.length ? <div className="time-grid">{slots.map((slot) => <button type="button" key={slot} className={`time-option ${time === slot ? 'selected' : ''}`} onClick={() => setTime(slot)}>{slot}</button>)}</div> : <p className="empty-slots">Não há horários disponíveis nesta data. Escolha outro dia.</p>}
        <label>Seu nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo" required maxLength="100"/></label>
        <label>WhatsApp<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(00) 00000-0000" required maxLength="20"/></label>
        {selectedService && <div className="booking-summary"><span>{selectedService.name} · {selectedService.duration} min</span><strong>{money(selectedService.price)}</strong></div>}
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary submit-booking" type="submit" disabled={!slots.length || !time || submitting}>{submitting ? 'Enviando...' : 'Revisar agendamento'}</button>
      </form>}
    </> : <div className="review-state"><span className="eyebrow">CONFIRA OS DADOS</span><h2>Resumo do agendamento</h2><p className="modal-intro">Confira se está tudo certo antes de enviar sua solicitação.</p><div className="review-details"><div><small>CLIENTE</small><strong>{name.trim()}</strong></div><div><small>WHATSAPP</small><strong>{phone.trim()}</strong></div><div><small>SERVIÇO</small><strong>{selectedService?.name || '—'}</strong></div><div><small>PROFISSIONAL</small><strong>{selectedBarber?.name || '—'}</strong></div><div><small>DATA</small><strong>{date.split('-').reverse().join('/')}</strong></div><div><small>HORÁRIO</small><strong>{time} · {selectedService?.duration || 0} minutos</strong></div><div className="review-total"><small>VALOR</small><strong>{money(selectedService?.price || 0)}</strong></div></div>{error && <p className="form-error">{error}</p>}<button className="btn btn-primary submit-booking" onClick={confirmBooking} disabled={submitting}>{submitting ? 'Confirmando...' : 'Confirmar e solicitar horário'}</button><button className="btn btn-outline review-back" onClick={() => setReview(false)} disabled={submitting}>Voltar e editar</button></div>) : <div className="success-state"><div className="success-icon">✓</div><span className="eyebrow">SOLICITAÇÃO ENVIADA</span><h2>Horário solicitado!</h2><p>{success}</p><div className="success-details"><strong>{name}</strong><span>{selectedService?.name}</span><span>{date.split('-').reverse().join('/')} às {time}</span></div><a className="btn btn-primary" href={whatsappLink} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginBottom: '12px' }}>Abrir WhatsApp (demonstração)</a><p style={{ fontSize: '10px', color: '#a15a28', margin: '0 0 16px' }}>Número fictício: o link demonstra a mensagem, mas não envia para uma barbearia real.</p><button className="btn btn-outline" style={{ color: '#171a1d', borderColor: '#cbd1d6' }} onClick={onClose}>Concluir</button></div>}
  </section></div>;
}


function whatsappUrl(phone, message) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (digits.length < 12 || digits.length > 13) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function NotificationsPanel({ bookings }) {
  const today = localDateString(new Date());
  const end = new Date();
  end.setDate(end.getDate() + 7);
  const endDate = localDateString(end);
  const activeBookings = bookings
    .filter((item) => !['Cancelado', 'Concluído'].includes(item.status))
    .filter((item) => item.date >= today && item.date <= endDate)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const pending = bookings.filter((item) => item.status === 'Pendente');
  const todayBookings = activeBookings.filter((item) => item.date === today);
  const messageFor = (booking, type) => {
    const date = booking.date.split('-').reverse().join('/');
    if (type === 'confirm') return `Olá, ${booking.name}!\n\nRecebemos sua solicitação de agendamento.\nServiço: ${booking.serviceName}\nProfissional: ${booking.barberName}\nData: ${date} às ${booking.time}\n\nNossa equipe vai confirmar seu horário em breve. Obrigado!`;
    if (type === 'reminder') return `Olá, ${booking.name}! Passando para lembrar do seu horário na barbearia: ${date} às ${booking.time}, com ${booking.barberName}, para ${booking.serviceName}. Até breve!`;
    return `Olá, ${booking.name}! Precisamos conversar sobre seu agendamento de ${booking.serviceName} previsto para ${date} às ${booking.time}. Entre em contato conosco, por favor.`;
  };
  const renderContact = (booking, type, label) => {
    const url = whatsappUrl(booking.phone, messageFor(booking, type));
    return url
      ? <a className="btn btn-primary notification-contact" href={url} target="_blank" rel="noopener noreferrer">{label} pelo WhatsApp</a>
      : <span className="notification-no-phone">Telefone inválido ou sem DDD</span>;
  };
  return <section className="admin-panel notification-panel">
    <div className="panel-heading"><div><h2>Central de notificações</h2><p>Acompanhe solicitações e prepare mensagens para os clientes.</p></div></div>
    <div className="stats-grid notification-stats">
      <article className="stat-card"><span>Solicitações pendentes</span><strong>{pending.length}</strong><small>Precisam de confirmação</small></article>
      <article className="stat-card"><span>Atendimentos hoje</span><strong>{todayBookings.length}</strong><small>Agendamentos ativos</small></article>
      <article className="stat-card"><span>Próximos 7 dias</span><strong>{activeBookings.length}</strong><small>Confirmados ou pendentes</small></article>
    </div>
    <div className="notification-notice"><strong>Como funciona:</strong> ao clicar, o sistema abre o WhatsApp com a mensagem pronta para o número cadastrado do cliente. Você ainda precisa conferir e tocar em <strong>Enviar</strong>. Nenhuma mensagem é enviada automaticamente.</div>
    <h3 className="notification-heading">Solicitações aguardando confirmação</h3>
    {pending.length ? <div className="notification-list">{pending.map((booking) => <article className="notification-item" key={booking.id}><div className="notification-info"><span className="status status-pendente">Pendente</span><strong>{booking.name}</strong><small>{booking.serviceName} · {booking.barberName}</small><small>{booking.date.split('-').reverse().join('/')} às {booking.time} · {booking.phone}</small></div><div className="notification-actions"><span className="notification-tip">Altere o status na aba Agendamentos.</span>{renderContact(booking, 'confirm', 'Enviar atualização')}</div></article>)}</div> : <p className="report-empty">Nenhuma solicitação pendente.</p>}
    <h3 className="notification-heading">Lembretes dos próximos 7 dias</h3>
    {activeBookings.length ? <div className="notification-list">{activeBookings.map((booking) => <article className="notification-item" key={`reminder-${booking.id}`}><div className="notification-info"><span className={`status status-${booking.status.toLowerCase()}`}>{booking.status}</span><strong>{booking.name}</strong><small>{booking.serviceName} · {booking.barberName}</small><small>{booking.date.split('-').reverse().join('/')} às {booking.time} · {booking.phone}</small></div><div className="notification-actions">{renderContact(booking, 'reminder', 'Enviar lembrete')}</div></article>)}</div> : <p className="report-empty">Não há atendimentos ativos nos próximos 7 dias.</p>}
  </section>;
}

function Admin({ bookings, services, allServices, barbers, allBarbers, schedules, absences, user, profile, onLogin, onLogout, onBack, onUpdate, onReschedule, onDelete, onAddService, onDeleteService, onUpdateService, onAddBarber, onDeleteBarber, onUpdateBarber, onSaveSchedule, onAddAbsence, onRemoveAbsence }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('Todos');
  const [searchBooking, setSearchBooking] = useState('');
  const [filterBarber, setFilterBarber] = useState('Todos');
  const [filterDate, setFilterDate] = useState('');
  const [rescheduleBooking, setRescheduleBooking] = useState(null);
  const [rescheduleData, setRescheduleData] = useState({ barberId: '', date: '', time: '' });
  const [rescheduleBusy, setRescheduleBusy] = useState(false);
  const [rescheduleError, setRescheduleError] = useState('');
  const [tab, setTab] = useState('dashboard');
  const [payments, setPayments] = useState([]);
  const [paymentBusy, setPaymentBusy] = useState('');
  const [paymentForms, setPaymentForms] = useState({});
  const [paymentError, setPaymentError] = useState('');
  const todayForReport = localDateString(new Date());
  const [reportStart, setReportStart] = useState(`${todayForReport.slice(0, 7)}-01`);
  const [reportEnd, setReportEnd] = useState(todayForReport);
  const [reportBarber, setReportBarber] = useState('Todos');
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClientPhone, setSelectedClientPhone] = useState('');
  const [newService, setNewService] = useState({ name: '', description: '', price: '', duration: '30' });
  const [editingService, setEditingService] = useState(null);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [newBarber, setNewBarber] = useState('');
  const [editingBarber, setEditingBarber] = useState(null);
  const [barberBusy, setBarberBusy] = useState(false);
  const [scheduleBarber, setScheduleBarber] = useState(barbers[0]?.id || '');
  const [scheduleDay, setScheduleDay] = useState('1');
  const [scheduleForm, setScheduleForm] = useState({ ativo: true, hora_inicio: '10:00', hora_fim: '20:00', intervalo_inicio: '', intervalo_fim: '' });
  const [absenceForm, setAbsenceForm] = useState({ barbeiro_id: barbers[0]?.id || '', data_inicio: '', data_fim: '', motivo: '' });
  const sorted = [...bookings].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const clients = Object.values(bookings.reduce((acc, booking) => {
    const key = (booking.phone || '').replace(/\D/g, '') || booking.name.toLocaleLowerCase('pt-BR');
    if (!acc[key]) acc[key] = { key, name: booking.name, phone: booking.phone, bookings: [] };
    acc[key].bookings.push(booking);
    return acc;
  }, {})).map((client) => ({ ...client, bookings: [...client.bookings].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const filteredClients = clients.filter((client) => {
    const term = clientSearch.trim().toLocaleLowerCase('pt-BR');
    return !term || client.name.toLocaleLowerCase('pt-BR').includes(term) || (client.phone || '').includes(term) || (client.phone || '').replace(/\D/g, '').includes(term.replace(/\D/g, ''));
  });
  const selectedClient = clients.find((client) => client.key === selectedClientPhone);
  useEffect(() => {
    if (tab !== 'financeiro' || !user) return;
    let active = true;
    (async () => {
      setPaymentError('');
      const { data, error } = await supabase.from('pagamentos').select('*');
      if (!active) return;
      if (error) setPaymentError(error.message);
      else {
        setPayments(data || []);
        setPaymentForms(Object.fromEntries((data || []).map((p) => [p.agendamento_id, { status: p.status, forma_pagamento: p.forma_pagamento || 'pix', valor: String(p.valor), data_pagamento: p.data_pagamento ? p.data_pagamento.slice(0, 10) : new Date().toISOString().slice(0, 10) }])));
      }
    })();
    return () => { active = false; };
  }, [tab, user]);
  async function savePayment(booking) {
    const form = paymentForms[booking.id] || { status: 'pendente', forma_pagamento: 'pix', valor: String(booking.price), data_pagamento: new Date().toISOString().slice(0, 10) };
    setPaymentBusy(booking.id); setPaymentError('');
    const payload = { agendamento_id: booking.id, valor: Number(form.valor), status: form.status, forma_pagamento: form.forma_pagamento, data_pagamento: form.status === 'pago' ? new Date(`${form.data_pagamento}T12:00:00`).toISOString() : null };
    const { error } = await supabase.from('pagamentos').upsert(payload, { onConflict: 'agendamento_id' });
    if (error) setPaymentError(error.message);
    else { const { data } = await supabase.from('pagamentos').select('*'); setPayments(data || []); }
    setPaymentBusy('');
  }
  const paidTotal = payments.filter((p) => p.status === 'pago').reduce((sum, p) => sum + Number(p.valor), 0);
  const pendingTotal = payments.filter((p) => p.status === 'pendente').reduce((sum, p) => sum + Number(p.valor), 0);
  const bookingById = Object.fromEntries(bookings.map((booking) => [booking.id, booking]));
  const reportPayments = payments.map((payment) => ({ ...payment, booking: bookingById[payment.agendamento_id] }))
    .filter((payment) => payment.booking && (reportBarber === 'Todos' || payment.booking.barberId === reportBarber));
  const paidInReport = reportPayments.filter((payment) => payment.status === 'pago' && payment.data_pagamento)
    .filter((payment) => { const date = payment.data_pagamento.slice(0, 10); return date >= reportStart && date <= reportEnd; });
  const pendingInReport = reportPayments.filter((payment) => payment.status === 'pendente')
    .filter((payment) => payment.booking.date >= reportStart && payment.booking.date <= reportEnd);
  const reportReceived = paidInReport.reduce((sum, payment) => sum + Number(payment.valor), 0);
  const methodLabels = { dinheiro: 'Dinheiro', pix: 'Pix', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', outro: 'Outro' };
  const methodTotals = Object.entries(paidInReport.reduce((acc, payment) => { const key = payment.forma_pagamento || 'outro'; acc[key] = (acc[key] || 0) + Number(payment.valor); return acc; }, {})).sort((a, b) => b[1] - a[1]);
  const barberTotals = Object.entries(paidInReport.reduce((acc, payment) => { const key = payment.booking.barberName || 'Não informado'; acc[key] = (acc[key] || 0) + Number(payment.valor); return acc; }, {})).sort((a, b) => b[1] - a[1]);
  const dailyTotals = Object.entries(paidInReport.reduce((acc, payment) => { const key = payment.data_pagamento.slice(0, 10); acc[key] = (acc[key] || 0) + Number(payment.valor); return acc; }, {})).sort((a, b) => b[0].localeCompare(a[0]));
  const visible = sorted.filter((b) => {
    const term = searchBooking.trim().toLocaleLowerCase('pt-BR');
    const phoneTerm = term.replace(/\D/g, '');
    const matchesStatus = filter === 'Todos' || b.status === filter;
    const matchesBarber = filterBarber === 'Todos' || b.barberId === filterBarber;
    const matchesDate = !filterDate || b.date === filterDate;
    const matchesSearch = !term || b.name.toLocaleLowerCase('pt-BR').includes(term) || b.serviceName.toLocaleLowerCase('pt-BR').includes(term) || (phoneTerm.length > 0 && b.phone.replace(/\D/g, '').includes(phoneTerm));
    return matchesStatus && matchesBarber && matchesDate && matchesSearch;
  });

  async function submitLogin(event) {
    event.preventDefault(); setBusy(true); setLoginError('');
    try { await onLogin(email.trim(), password); }
    catch (error) { setLoginError(error.message || 'Não foi possível entrar.'); }
    finally { setBusy(false); }
  }
  async function submitService(event) {
    event.preventDefault();
    if (!newService.name.trim() || Number(newService.price) < 0 || !Number(newService.duration)) return;
    try {
      await onAddService({ name: newService.name.trim(), description: newService.description.trim(), price: Number(newService.price), duration: Number(newService.duration) });
      setNewService({ name: '', description: '', price: '', duration: '30' });
    } catch (error) {
      window.alert(error.message || 'Não foi possível cadastrar o serviço.');
    }
  }
  async function submitBarber(event) {
    event.preventDefault(); if (!newBarber.trim()) return;
    await onAddBarber(newBarber.trim()); setNewBarber('');
  }
  useEffect(() => {
    if (!scheduleBarber && barbers[0]?.id) setScheduleBarber(barbers[0].id);
    if (!absenceForm.barbeiro_id && barbers[0]?.id) setAbsenceForm((old) => ({ ...old, barbeiro_id: barbers[0].id }));
  }, [barbers, scheduleBarber, absenceForm.barbeiro_id]);
  useEffect(() => {
    const current = schedules.find((item) => item.barbeiro_id === scheduleBarber && Number(item.dia_semana) === Number(scheduleDay));
    setScheduleForm(current ? { ativo: current.ativo, hora_inicio: String(current.hora_inicio).slice(0,5), hora_fim: String(current.hora_fim).slice(0,5), intervalo_inicio: current.intervalo_inicio ? String(current.intervalo_inicio).slice(0,5) : '', intervalo_fim: current.intervalo_fim ? String(current.intervalo_fim).slice(0,5) : '' } : { ativo: false, hora_inicio: '10:00', hora_fim: '20:00', intervalo_inicio: '', intervalo_fim: '' });
  }, [schedules, scheduleBarber, scheduleDay]);
  async function submitSchedule(event) {
    event.preventDefault();
    if (!scheduleBarber) return;
    if (scheduleForm.ativo && scheduleForm.hora_inicio >= scheduleForm.hora_fim) { window.alert('O horário de abertura deve ser anterior ao fechamento.'); return; }
    if (!!scheduleForm.intervalo_inicio !== !!scheduleForm.intervalo_fim || (scheduleForm.intervalo_inicio && scheduleForm.intervalo_inicio >= scheduleForm.intervalo_fim)) { window.alert('Confira o intervalo. Informe início e fim válidos.'); return; }
    await onSaveSchedule({ barbeiro_id: scheduleBarber, dia_semana: Number(scheduleDay), ...scheduleForm, intervalo_inicio: scheduleForm.intervalo_inicio || null, intervalo_fim: scheduleForm.intervalo_fim || null });
  }
  async function submitAbsence(event) {
    event.preventDefault();
    if (!absenceForm.barbeiro_id || !absenceForm.data_inicio || !absenceForm.data_fim || absenceForm.data_fim < absenceForm.data_inicio) { window.alert('Informe um período válido.'); return; }
    await onAddAbsence({ ...absenceForm, motivo: absenceForm.motivo.trim() || 'Folga/ausência' });
    setAbsenceForm({ ...absenceForm, data_inicio: '', data_fim: '', motivo: '' });
  }

  if (!user || !profile) return <div className="admin-login"><button className="back-link" onClick={onBack}>← Voltar ao site</button><form className="login-card" onSubmit={submitLogin}><span className="eyebrow">ÁREA RESTRITA</span><h1>Painel administrativo</h1><p>Entre com o e-mail e a senha cadastrados no Supabase.</p><label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="seu@email.com" required autoComplete="username" /></label><label>Senha<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Sua senha" required autoComplete="current-password" /></label>{loginError && <p className="form-error">{loginError}</p>}<button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Entrando...' : 'Entrar no painel'}</button></form></div>;

  return <div className="admin-page"><header className="admin-header"><button className="back-link" onClick={onBack}>← Ver site</button><div><span className="eyebrow">GESTÃO DA BARBEARIA</span><h1>Painel administrativo</h1><small>{profile.nome || user.email}</small></div><button className="btn btn-outline" onClick={onLogout}>Sair</button></header>
    <div className="admin-content">
      <div className="admin-tabs">
        <button className={tab === 'dashboard' ? 'active' : ''} onClick={() => setTab('dashboard')}>Visão geral</button>
        <button className={tab === 'agenda' ? 'active' : ''} onClick={() => setTab('agenda')}>Agendamentos</button>
        <button className={tab === 'servicos' ? 'active' : ''} onClick={() => setTab('servicos')}>Serviços</button>
        <button className={tab === 'equipe' ? 'active' : ''} onClick={() => setTab('equipe')}>Barbeiros</button>
        <button className={tab === 'clientes' ? 'active' : ''} onClick={() => { setTab('clientes'); setSelectedClientPhone(''); }}>Clientes</button>
        <button className={tab === 'expediente' ? 'active' : ''} onClick={() => setTab('expediente')}>Expediente e folgas</button>
        <button className={tab === 'financeiro' ? 'active' : ''} onClick={() => setTab('financeiro')}>Financeiro</button>
        <button className={tab === 'notificacoes' ? 'active' : ''} onClick={() => setTab('notificacoes')}>Notificações</button>
      </div>
      {tab === 'dashboard' && <Dashboard bookings={bookings} services={services} barbers={barbers} onOpenAgenda={() => setTab('agenda')} />}
      {tab === 'notificacoes' && <NotificationsPanel bookings={bookings} />}
      {tab === 'agenda' && <section className="admin-panel"><div className="panel-heading"><div><h2>Agenda de atendimentos</h2><p>Pesquise clientes e refine a agenda por status, profissional ou data.</p></div><span className="agenda-count">{visible.length} de {bookings.length} agendamentos</span></div>
        <div className="agenda-filters"><label>Buscar cliente, telefone ou serviço<input type="search" value={searchBooking} onChange={(e) => setSearchBooking(e.target.value)} placeholder="Ex.: João ou 45999999999" /></label><label>Status<select value={filter} onChange={(e) => setFilter(e.target.value)}><option>Todos</option><option>Pendente</option><option>Confirmado</option><option>Concluído</option><option>Cancelado</option></select></label><label>Profissional<select value={filterBarber} onChange={(e) => setFilterBarber(e.target.value)}><option value="Todos">Todos</option>{barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.name}</option>)}</select></label><label>Data<input type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} /></label><button className="agenda-clear" onClick={() => { setSearchBooking(''); setFilter('Todos'); setFilterBarber('Todos'); setFilterDate(''); }}>Limpar filtros</button></div>
        {visible.length ? <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>Serviço</th><th>Profissional</th><th>Data e hora</th><th>Status</th><th>Ações</th></tr></thead><tbody>{visible.map((b) => <tr key={b.id}><td><strong>{b.name}</strong><small>{b.phone}</small></td><td>{b.serviceName}<small>{money(b.price)}</small></td><td>{b.barberName}</td><td>{b.date.split('-').reverse().join('/')}<small>{b.time}</small></td><td><span className={`status status-${b.status.toLowerCase()}`}>{b.status}</span></td><td className="actions"><select aria-label="Alterar status" value={b.status} onChange={(e) => onUpdate(b.id, { status: e.target.value })}><option>Pendente</option><option>Confirmado</option><option>Concluído</option>{b.status === 'Cancelado' && <option>Cancelado</option>}</select>{!['Cancelado', 'Concluído'].includes(b.status) && <><button className="reschedule-btn" onClick={() => { setRescheduleBooking(b); setRescheduleData({ barberId: b.barberId, date: b.date, time: b.time }); setRescheduleError(''); }}>Remarcar</button><button className="cancel-booking-btn" onClick={() => { if (window.confirm(`Deseja realmente cancelar o agendamento de ${b.name} em ${b.date.split('-').reverse().join('/')} às ${b.time}? O horário será liberado para novos clientes.`)) onUpdate(b.id, { status: 'Cancelado' }); }}>Cancelar</button></>}<button className="delete-btn" onClick={() => { if (window.confirm('Excluir este agendamento permanentemente? Esta ação não poderá ser desfeita.')) onDelete(b.id); }}>Excluir</button></td></tr>)}</tbody></table></div> : <div className="empty-admin">Nenhum agendamento encontrado.</div>}
      </section>}
      {tab === 'servicos' && <section className="admin-panel"><div className="panel-heading"><div><h2>Gerenciamento de serviços</h2><p>Cadastre, edite, ative ou desative os serviços oferecidos.</p></div></div><form className="service-admin-form" onSubmit={submitService}><label>Nome do serviço<input placeholder="Ex.: Corte masculino" value={newService.name} onChange={(e) => setNewService({ ...newService, name: e.target.value })} required /></label><label>Descrição<input placeholder="Descreva brevemente o serviço" value={newService.description} onChange={(e) => setNewService({ ...newService, description: e.target.value })} /></label><div className="service-admin-fields"><label>Preço (R$)<input type="number" min="0" step="0.01" placeholder="35,00" value={newService.price} onChange={(e) => setNewService({ ...newService, price: e.target.value })} required /></label><label>Duração (minutos)<input type="number" min="15" step="5" placeholder="30" value={newService.duration} onChange={(e) => setNewService({ ...newService, duration: e.target.value })} required /></label></div><button className="btn btn-primary" type="submit">Adicionar serviço</button></form><h3 className="service-list-title">Serviços cadastrados ({allServices.length})</h3><div className="simple-list">{allServices.map((s) => <div className="service-admin-row" key={s.id}><span><strong>{s.nome}</strong><small>{s.duracao_minutos} minutos · {money(Number(s.preco))} · {s.ativo ? 'Ativo' : 'Inativo'}</small>{s.descricao && <small>{s.descricao}</small>}</span><div className="service-actions"><button className="reschedule-btn" onClick={() => setEditingService({ id: s.id, name: s.nome, description: s.descricao || '', price: String(s.preco), duration: String(s.duracao_minutos), active: !!s.ativo })}>Editar</button><button className={s.ativo ? 'delete-btn' : 'activate-btn'} onClick={() => s.ativo ? onDeleteService(s.id) : onUpdateService(s.id, { name: s.nome, description: s.descricao || '', price: Number(s.preco), duration: Number(s.duracao_minutos), active: true })}>{s.ativo ? 'Desativar' : 'Reativar'}</button></div></div>)}{!allServices.length && <div className="empty-admin">Nenhum serviço cadastrado.</div>}</div></section>}
      {tab === 'clientes' && <section className="admin-panel"><div className="panel-heading"><div><h2>Clientes e histórico</h2><p>Os clientes são identificados pelo telefone informado nos agendamentos. O histórico é preservado mesmo quando uma reserva é cancelada.</p></div><span className="agenda-count">{clients.length} clientes</span></div><div className="agenda-filters"><label>Buscar por nome ou telefone<input type="search" value={clientSearch} onChange={(e) => setClientSearch(e.target.value)} placeholder="Ex.: Carlos ou 45999999999" /></label></div>{selectedClient ? <><button className="agenda-clear" onClick={() => setSelectedClientPhone('')}>← Voltar para clientes</button><div className="client-detail"><h3>{selectedClient.name}</h3><p>{selectedClient.phone || 'Telefone não informado'} · {selectedClient.bookings.length} agendamento(s)</p><h3>Histórico de atendimentos</h3><div className="table-wrap"><table><thead><tr><th>Data</th><th>Serviço</th><th>Profissional</th><th>Horário</th><th>Status</th></tr></thead><tbody>{selectedClient.bookings.map((b) => <tr key={b.id}><td>{b.date.split('-').reverse().join('/')}</td><td>{b.serviceName}</td><td>{b.barberName}</td><td>{b.time}</td><td><span className={`status status-${b.status.toLowerCase()}`}>{b.status}</span></td></tr>)}</tbody></table></div></div></> : <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>Telefone</th><th>Agendamentos</th><th>Último agendamento</th><th>Ação</th></tr></thead><tbody>{filteredClients.map((client) => <tr key={client.key}><td><strong>{client.name}</strong></td><td>{client.phone || '—'}</td><td>{client.bookings.length}</td><td>{client.bookings[0].date.split('-').reverse().join('/')} às {client.bookings[0].time}</td><td><button className="reschedule-btn" onClick={() => setSelectedClientPhone(client.key)}>Ver histórico</button></td></tr>)}</tbody></table>{!filteredClients.length && <div className="empty-admin">Nenhum cliente encontrado. Os clientes aparecerão aqui após realizarem um agendamento.</div>}</div>}</section>}
      {tab === 'equipe' && <section className="admin-panel"><div className="panel-heading"><div><h2>Equipe de barbeiros</h2><p>Cadastre, edite e controle os profissionais que aparecem no agendamento.</p></div></div><form className="inline-form" onSubmit={submitBarber}><input placeholder="Nome do barbeiro" value={newBarber} onChange={(e) => setNewBarber(e.target.value)} required/><button className="btn btn-primary">Adicionar profissional</button></form><h3 className="service-list-title">Profissionais cadastrados ({allBarbers.length})</h3><div className="simple-list">{allBarbers.map((b) => <div className="service-admin-row" key={b.id}><span><strong>{b.nome}</strong><small>{b.ativo ? 'Ativo — aparece para os clientes' : 'Inativo — oculto no agendamento'}</small></span><div className="service-actions"><button className="reschedule-btn" onClick={() => setEditingBarber({ id: b.id, name: b.nome, active: !!b.ativo })}>Editar</button><button className={b.ativo ? 'delete-btn' : 'activate-btn'} onClick={() => b.ativo ? onDeleteBarber(b.id) : onUpdateBarber(b.id, { name: b.nome, active: true })}>{b.ativo ? 'Desativar' : 'Reativar'}</button></div></div>)}{!allBarbers.length && <div className="empty-admin">Nenhum profissional cadastrado.</div>}</div></section>}
      {tab === 'financeiro' && <section className="admin-panel"><div className="panel-heading"><div><h2>Financeiro e pagamentos</h2><p>Registre os recebimentos dos atendimentos. Apenas pagamentos marcados como pagos entram no total recebido.</p></div></div><div className="stats-grid"><article className="stat-card"><span>Total recebido</span><strong>{money(paidTotal)}</strong></article><article className="stat-card"><span>Em aberto</span><strong>{money(pendingTotal)}</strong></article><article className="stat-card"><span>Pagamentos registrados</span><strong>{payments.length}</strong></article></div>
        <section className="report-panel"><div className="panel-heading"><div><h3>Relatórios financeiros</h3><p>Considere apenas pagamentos efetivamente marcados como pagos no faturamento recebido.</p></div></div>
          <div className="report-filters"><label>Data inicial<input type="date" value={reportStart} max={reportEnd} onChange={(e) => setReportStart(e.target.value)} /></label><label>Data final<input type="date" value={reportEnd} min={reportStart} onChange={(e) => setReportEnd(e.target.value)} /></label><label>Barbeiro<select value={reportBarber} onChange={(e) => setReportBarber(e.target.value)}><option value="Todos">Todos os barbeiros</option>{allBarbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.nome}</option>)}</select></label></div>
          <div className="report-summary"><article><span>Recebido no período</span><strong>{money(reportReceived)}</strong></article><article><span>Em aberto no período</span><strong>{money(pendingInReport.reduce((sum, payment) => sum + Number(payment.valor), 0))}</strong></article><article><span>Pagamentos recebidos</span><strong>{paidInReport.length}</strong></article></div>
          <div className="report-columns"><div className="report-subpanel"><h4>Por forma de pagamento</h4>{methodTotals.length ? <div className="ranking-list">{methodTotals.map(([method, total]) => <div className="ranking-item" key={method}><div><strong>{methodLabels[method] || methodLabels.outro}</strong><small>{money(total)}</small></div><span>{paidInReport.length ? `${Math.round(total / reportReceived * 100) || 0}%` : '0%'}</span></div>)}</div> : <p className="report-empty">Nenhum recebimento no período.</p>}</div>
          <div className="report-subpanel"><h4>Faturamento por barbeiro</h4>{barberTotals.length ? <div className="ranking-list">{barberTotals.map(([barber, total]) => <div className="ranking-item" key={barber}><div><strong>{barber}</strong><small>{money(total)}</small></div></div>)}</div> : <p className="report-empty">Nenhum recebimento no período.</p>}</div></div>
          <div className="report-subpanel report-daily"><h4>Recebimentos por dia</h4>{dailyTotals.length ? <div className="table-wrap"><table><thead><tr><th>Data</th><th>Quantidade</th><th>Total recebido</th></tr></thead><tbody>{dailyTotals.map(([date, total]) => <tr key={date}><td>{date.split('-').reverse().join('/')}</td><td>{paidInReport.filter((payment) => payment.data_pagamento.slice(0, 10) === date).length}</td><td><strong>{money(total)}</strong></td></tr>)}</tbody></table></div> : <p className="report-empty">Os recebimentos aparecerão aqui quando houver pagamentos pagos no período selecionado.</p>}</div>
        </section>{paymentError && <p className="form-error">Não foi possível carregar/salvar pagamentos: {paymentError}</p>}<div className="table-wrap"><table><thead><tr><th>Cliente / serviço</th><th>Valor (R$)</th><th>Status</th><th>Forma</th><th>Data do pagamento</th><th>Ação</th></tr></thead><tbody>{bookings.filter((b) => b.status !== 'Cancelado').map((b) => { const saved = payments.find((p) => p.agendamento_id === b.id); const form = paymentForms[b.id] || { status: saved?.status || 'pendente', forma_pagamento: saved?.forma_pagamento || 'pix', valor: String(saved?.valor ?? b.price), data_pagamento: saved?.data_pagamento?.slice(0,10) || new Date().toISOString().slice(0,10) }; return <tr key={b.id}><td><strong>{b.name}</strong><small>{b.serviceName} · {b.date.split('-').reverse().join('/')} às {b.time}</small></td><td><input aria-label="Valor do pagamento" type="number" min="0" step="0.01" value={form.valor} onChange={(e) => setPaymentForms((old) => ({ ...old, [b.id]: { ...form, valor: e.target.value } }))} /></td><td><select value={form.status} onChange={(e) => setPaymentForms((old) => ({ ...old, [b.id]: { ...form, status: e.target.value } }))}><option value="pendente">Pendente</option><option value="pago">Pago</option></select></td><td><select value={form.forma_pagamento} onChange={(e) => setPaymentForms((old) => ({ ...old, [b.id]: { ...form, forma_pagamento: e.target.value } }))}><option value="dinheiro">Dinheiro</option><option value="pix">Pix</option><option value="cartao_credito">Cartão crédito</option><option value="cartao_debito">Cartão débito</option><option value="outro">Outro</option></select></td><td><input type="date" value={form.data_pagamento} disabled={form.status !== 'pago'} onChange={(e) => setPaymentForms((old) => ({ ...old, [b.id]: { ...form, data_pagamento: e.target.value } }))} /></td><td><button className="reschedule-btn" disabled={paymentBusy === b.id} onClick={() => savePayment(b)}>{paymentBusy === b.id ? 'Salvando...' : saved ? 'Atualizar' : 'Registrar'}</button></td></tr>; })}</tbody></table>{!bookings.length && <div className="empty-admin">Ainda não existem agendamentos para registrar pagamentos.</div>}</div></section>}
      {tab === 'expediente' && <section className="schedule-admin"><section className="admin-panel"><div className="panel-heading"><div><h2>Expediente semanal</h2><p>Configure horários de trabalho e intervalo de cada profissional.</p></div></div>{barbers.length ? <form className="schedule-form" onSubmit={submitSchedule}><label>Barbeiro<select value={scheduleBarber} onChange={(e) => setScheduleBarber(e.target.value)}>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label>Dia da semana<select value={scheduleDay} onChange={(e) => setScheduleDay(e.target.value)}>{['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'].map((day, index) => <option key={index} value={index}>{day}</option>)}</select></label><label className="schedule-toggle"><input type="checkbox" checked={scheduleForm.ativo} onChange={(e) => setScheduleForm({ ...scheduleForm, ativo: e.target.checked })}/> Atende neste dia</label><div className="schedule-fields"><label>Início<input type="time" value={scheduleForm.hora_inicio} disabled={!scheduleForm.ativo} onChange={(e) => setScheduleForm({ ...scheduleForm, hora_inicio: e.target.value })}/></label><label>Fim<input type="time" value={scheduleForm.hora_fim} disabled={!scheduleForm.ativo} onChange={(e) => setScheduleForm({ ...scheduleForm, hora_fim: e.target.value })}/></label><label>Início do intervalo<input type="time" value={scheduleForm.intervalo_inicio} disabled={!scheduleForm.ativo} onChange={(e) => setScheduleForm({ ...scheduleForm, intervalo_inicio: e.target.value })}/></label><label>Fim do intervalo<input type="time" value={scheduleForm.intervalo_fim} disabled={!scheduleForm.ativo} onChange={(e) => setScheduleForm({ ...scheduleForm, intervalo_fim: e.target.value })}/></label></div><button className="btn btn-primary">Salvar expediente</button></form> : <div className="empty-admin">Cadastre um barbeiro primeiro.</div>}</section><section className="admin-panel"><h2>Folgas, férias e ausências</h2><p className="schedule-help">Bloqueie um período específico para impedir novos agendamentos.</p><form className="schedule-form" onSubmit={submitAbsence}><label>Barbeiro<select value={absenceForm.barbeiro_id} onChange={(e) => setAbsenceForm({ ...absenceForm, barbeiro_id: e.target.value })}>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label><div className="schedule-fields"><label>Data inicial<input type="date" value={absenceForm.data_inicio} onChange={(e) => setAbsenceForm({ ...absenceForm, data_inicio: e.target.value })} required/></label><label>Data final<input type="date" value={absenceForm.data_fim} onChange={(e) => setAbsenceForm({ ...absenceForm, data_fim: e.target.value })} required/></label></div><label>Motivo<input value={absenceForm.motivo} onChange={(e) => setAbsenceForm({ ...absenceForm, motivo: e.target.value })} placeholder="Ex.: férias, folga ou compromisso"/></label><button className="btn btn-primary">Cadastrar ausência</button></form><div className="simple-list">{absences.map((a) => <div key={a.id}><span><strong>{barbers.find((b) => b.id === a.barbeiro_id)?.name || 'Profissional'}</strong><small>{a.data_inicio.split('-').reverse().join('/')} até {a.data_fim.split('-').reverse().join('/')} · {a.motivo}</small></span><button className="delete-btn" onClick={() => onRemoveAbsence(a.id)}>Remover</button></div>)}</div></section></section>}
    </div>
    {editingBarber && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !barberBusy) setEditingBarber(null); }}><section className="reschedule-modal" role="dialog" aria-modal="true" aria-labelledby="edit-barber-title"><button className="modal-close" onClick={() => setEditingBarber(null)} disabled={barberBusy} aria-label="Fechar">×</button><span className="eyebrow">GESTÃO DA EQUIPE</span><h2 id="edit-barber-title">Editar profissional</h2><form className="reschedule-form" onSubmit={async (event) => { event.preventDefault(); setBarberBusy(true); try { await onUpdateBarber(editingBarber.id, { name: editingBarber.name.trim(), active: editingBarber.active }); setEditingBarber(null); } catch (error) { window.alert(error.message || 'Não foi possível atualizar o profissional.'); } finally { setBarberBusy(false); } }}><label>Nome do profissional<input value={editingBarber.name} onChange={(e) => setEditingBarber({ ...editingBarber, name: e.target.value })} required /></label><label className="schedule-toggle"><input type="checkbox" checked={editingBarber.active} onChange={(e) => setEditingBarber({ ...editingBarber, active: e.target.checked })}/> Profissional ativo e disponível para agendamentos</label><button className="btn btn-primary" type="submit" disabled={barberBusy}>{barberBusy ? 'Salvando...' : 'Salvar alterações'}</button></form></section></div>}
    {editingService && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !serviceBusy) setEditingService(null); }}><section className="reschedule-modal" role="dialog" aria-modal="true" aria-labelledby="edit-service-title"><button className="modal-close" onClick={() => setEditingService(null)} disabled={serviceBusy} aria-label="Fechar">×</button><span className="eyebrow">CATÁLOGO DA BARBEARIA</span><h2 id="edit-service-title">Editar serviço</h2><form className="reschedule-form" onSubmit={async (event) => { event.preventDefault(); setServiceBusy(true); try { await onUpdateService(editingService.id, { ...editingService, name: editingService.name.trim(), price: Number(editingService.price), duration: Number(editingService.duration) }); setEditingService(null); } catch (error) { window.alert(error.message || 'Não foi possível atualizar o serviço.'); } finally { setServiceBusy(false); } }}><label>Nome<input value={editingService.name} onChange={(e) => setEditingService({ ...editingService, name: e.target.value })} required /></label><label>Descrição<input value={editingService.description} onChange={(e) => setEditingService({ ...editingService, description: e.target.value })} /></label><label>Preço (R$)<input type="number" min="0" step="0.01" value={editingService.price} onChange={(e) => setEditingService({ ...editingService, price: e.target.value })} required /></label><label>Duração (minutos)<input type="number" min="15" step="5" value={editingService.duration} onChange={(e) => setEditingService({ ...editingService, duration: e.target.value })} required /></label><button className="btn btn-primary" type="submit" disabled={serviceBusy}>{serviceBusy ? 'Salvando...' : 'Salvar alterações'}</button></form></section></div>}
    {rescheduleBooking && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !rescheduleBusy) setRescheduleBooking(null); }}><section className="reschedule-modal" role="dialog" aria-modal="true" aria-labelledby="reschedule-title"><button className="modal-close" onClick={() => setRescheduleBooking(null)} disabled={rescheduleBusy} aria-label="Fechar">×</button><span className="eyebrow">GESTÃO DA AGENDA</span><h2 id="reschedule-title">Remarcar atendimento</h2><p className="modal-intro">{rescheduleBooking.name} · {rescheduleBooking.serviceName}</p><form className="reschedule-form" onSubmit={async (event) => { event.preventDefault(); setRescheduleBusy(true); setRescheduleError(''); try { await onReschedule(rescheduleBooking.id, rescheduleData); setRescheduleBooking(null); } catch (error) { setRescheduleError(error.message || 'Não foi possível remarcar.'); } finally { setRescheduleBusy(false); } }}><label>Profissional<select value={rescheduleData.barberId} onChange={(event) => setRescheduleData({ ...rescheduleData, barberId: event.target.value })} required>{barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.name}</option>)}</select></label><label>Nova data<input type="date" min={localDateString(new Date())} value={rescheduleData.date} onChange={(event) => setRescheduleData({ ...rescheduleData, date: event.target.value })} required /></label><label>Novo horário<input type="time" value={rescheduleData.time} onChange={(event) => setRescheduleData({ ...rescheduleData, time: event.target.value })} required /></label><p className="reschedule-hint">O sistema verificará expediente, folgas, intervalos e conflitos antes de salvar.</p>{rescheduleError && <p className="form-error">{rescheduleError}</p>}<button className="btn btn-primary" type="submit" disabled={rescheduleBusy}>{rescheduleBusy ? 'Salvando...' : 'Salvar nova data e horário'}</button></form></section></div>}
  </div>;
}


// Painel resumido com indicadores calculados a partir dos agendamentos carregados do Supabase.
function Dashboard({ bookings, services, barbers, onOpenAgenda }) {
  const today = localDateString(new Date());
  const activeBookings = bookings.filter((item) => item.status !== 'Cancelado');
  const todayBookings = activeBookings.filter((item) => item.date === today);
  const pending = bookings.filter((item) => item.status === 'Pendente');
  const confirmed = bookings.filter((item) => item.status === 'Confirmado');
  const cancelled = bookings.filter((item) => item.status === 'Cancelado');
  // Faturamento realizado: somente serviços concluídos.
  const revenue = bookings.filter((item) => item.status === 'Concluído').reduce((sum, item) => sum + Number(item.price || 0), 0);
  // Faturamento estimado: atendimentos futuros pendentes ou confirmados.
  const estimatedRevenue = activeBookings.filter((item) => item.date >= today && ['Pendente', 'Confirmado'].includes(item.status)).reduce((sum, item) => sum + Number(item.price || 0), 0);
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = localDateString(date);
    return {
      key,
      label: date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''),
      count: activeBookings.filter((item) => item.date === key).length,
    };
  });
  const maxWeek = Math.max(1, ...week.map((item) => item.count));
  const serviceRanking = services.map((service) => ({
    ...service,
    count: bookings.filter((item) => item.serviceId === service.id && item.status !== 'Cancelado').length,
  })).sort((a, b) => b.count - a.count).slice(0, 4);
  const upcoming = activeBookings.filter((item) => item.date >= today).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 5);
  const formatDate = (date) => date ? date.split('-').reverse().join('/') : '—';

  return <div className="dashboard-view">
    <div className="dashboard-welcome">
      <div><span className="eyebrow">RESUMO DA OPERAÇÃO</span><h2>Visão geral</h2><p>Acompanhe os principais números da barbearia.</p></div>
      <button className="btn btn-primary" onClick={onOpenAgenda}>Ver agendamentos <span aria-hidden="true">→</span></button>
    </div>
    <div className="stats-grid dashboard-stats">
      <article className="stat-card"><div className="stat-icon">▦</div><span>Agendamentos de hoje</span><strong>{todayBookings.length}</strong><small>{todayBookings.filter((item) => item.status === 'Confirmado').length} confirmados</small></article>
      <article className="stat-card"><div className="stat-icon">◷</div><span>Aguardando confirmação</span><strong>{pending.length}</strong><small>Reservas pendentes</small></article>
      <article className="stat-card"><div className="stat-icon">✓</div><span>Agendamentos confirmados</span><strong>{confirmed.length}</strong><small>Em toda a agenda</small></article>
      <article className="stat-card"><div className="stat-icon">R$</div><span>Faturamento realizado</span><strong>{money(revenue)}</strong><small>Somente serviços concluídos</small></article>
      <article className="stat-card"><div className="stat-icon">↗</div><span>Faturamento estimado</span><strong>{money(estimatedRevenue)}</strong><small>Atendimentos futuros pendentes ou confirmados</small></article>
      <article className="stat-card"><div className="stat-icon">×</div><span>Agendamentos cancelados</span><strong>{cancelled.length}</strong><small>Cancelamentos no histórico</small></article>
    </div>
    <div className="dashboard-grid">
      <section className="admin-panel chart-panel">
        <div className="panel-heading"><div><h2>Movimento dos últimos 7 dias</h2><p>Quantidade de agendamentos, sem contar cancelamentos.</p></div><span className="chart-total">{week.reduce((sum, item) => sum + item.count, 0)} reservas</span></div>
        <div className="weekly-chart" role="img" aria-label="Gráfico de agendamentos dos últimos sete dias">
          {week.map((item) => <div className="chart-column" key={item.key} title={`${formatDate(item.key)}: ${item.count} agendamentos`}><strong>{item.count || ''}</strong><div className="chart-track"><span style={{ height: `${Math.max(item.count ? 10 : 3, item.count / maxWeek * 100)}%` }} /></div><small>{item.label}</small></div>)}
        </div>
      </section>
      <section className="admin-panel ranking-panel">
        <div className="panel-heading"><div><h2>Serviços mais procurados</h2><p>Reservas não canceladas.</p></div></div>
        {serviceRanking.length ? <div className="ranking-list">{serviceRanking.map((service) => <div className="ranking-item" key={service.id}><div><strong>{service.name}</strong><small>{money(service.price)} · {service.duration} min</small></div><span>{service.count}</span></div>)}</div> : <div className="empty-admin">Cadastre serviços para acompanhar este indicador.</div>}
      </section>
    </div>
    <section className="admin-panel upcoming-panel">
      <div className="panel-heading"><div><h2>Próximos atendimentos</h2><p>Os cinco próximos horários da agenda.</p></div><button className="text-action" onClick={onOpenAgenda}>Ver agenda completa</button></div>
      {upcoming.length ? <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>Serviço</th><th>Profissional</th><th>Data</th><th>Horário</th><th>Status</th></tr></thead><tbody>{upcoming.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.serviceName}</td><td>{item.barberName}</td><td>{formatDate(item.date)}</td><td>{item.time}</td><td><span className={`status status-${item.status.toLowerCase()}`}>{item.status}</span></td></tr>)}</tbody></table></div> : <div className="empty-admin">Ainda não há próximos atendimentos.</div>}
    </section>
    <div className="dashboard-footnote">Equipe ativa: <strong>{barbers.length}</strong> · Serviços ativos: <strong>{services.length}</strong> · Total histórico: <strong>{bookings.length}</strong> agendamentos</div>
  </div>;
}
