// Converte uma data para YYYY-MM-DD usando o calendário local.
export function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Gera horários de 10h às 20h em intervalos de 30 minutos.
export function getTimeSlots(startTime = '10:00', endTime = '20:00') {
  const slots = [];
  const [startHour, startMinute] = String(startTime || '10:00').slice(0, 5).split(':').map(Number);
  const [endHour, endMinute] = String(endTime || '20:00').slice(0, 5).split(':').map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  for (let minutes = start; minutes < end; minutes += 30) {
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  }
  return slots;
}

// Verifica sobreposição entre dois atendimentos do mesmo barbeiro.
export function hasConflict(bookings, barberId, date, start, duration, ignoreId = null) {
  const startMinutes = toMinutes(start);
  const endMinutes = startMinutes + Number(duration);
  return bookings.some((booking) => {
    if (booking.id === ignoreId || booking.barberId !== barberId || booking.date !== date || booking.status === "Cancelado") return false;
    const otherStart = toMinutes(booking.time);
    const otherEnd = otherStart + Number(booking.duration);
    return startMinutes < otherEnd && endMinutes > otherStart;
  });
}
export function toMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}
export function money(value) {
  return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}