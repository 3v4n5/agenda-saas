/* Capa de datos de la agenda. Dos motores con la misma interfaz:
   · demo      → localStorage (sin servidor, para probar)
   · supabase  → PostgREST + Auth + Storage por fetch (sin librerías)
   Toda la lógica de horas se calcula en hora de Colombia (UTC-5, sin horario de verano). */
(() => {
  const C = window.CFG || {};
  /* ?demo=1 → demostración en el navegador (sin cuenta), aunque haya Supabase configurado */
  const FD = new URLSearchParams(location.search).has('demo');
  const SB = !!(C.supabaseUrl && C.supabaseKey) && !FD;
  const base = (C.supabaseUrl || '').replace(/\/$/, '');
  const TZ = 'America/Bogota', OFF = 5; // hora local = UTC-5
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
  const slugify = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'negocio';
  const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);

  /* ─────────── fechas en hora de Colombia ─────────── */
  const fDia = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const fHora = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
  const fLargo = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const fCorto = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
  const T = {
    TZ,
    dia: d => fDia.format(new Date(d)),                       // ISO → 'YYYY-MM-DD' local
    hoy: () => fDia.format(new Date()),
    hora: d => fHora.format(new Date(d)).replace(/\s/g, ' ').replace('a. m.', 'am').replace('p. m.', 'pm'),
    largo: d => fLargo.format(new Date(d)),
    corto: d => fCorto.format(new Date(d)).replace('.', ''),
    // 'YYYY-MM-DD' + 'HH:MM' local → instante ISO
    inst: (dia, hm) => { const [y, m, d] = dia.split('-').map(Number), [h, mi] = hm.split(':').map(Number); return new Date(Date.UTC(y, m - 1, d, h + OFF, mi)).toISOString(); },
    suma: (dia, n) => { const [y, m, d] = dia.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10); },
    dow: dia => { const [y, m, d] = dia.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay(); },
    hm: d => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)); return p === '24:00' ? '00:00' : p; },
    dur: m => m >= 60 ? (Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '')) : m + ' min',
    pesos: n => n == null ? '' : '$' + Number(n).toLocaleString('es-CO'),
  };
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

  async function procesar(file, max, q) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close && bmp.close();
    let blob = await new Promise(r => cv.toBlob(r, 'image/webp', q));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', q));
    return blob;
  }
  const aDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
  const ACTIVA = e => e === 'pendiente' || e === 'confirmada';
  const validar = (nombre, tel) => {
    nombre = String(nombre || '').trim(); tel = String(tel || '').trim();
    if (nombre.length < 2 || nombre.length > 80) throw new Error('Escribe tu nombre.');
    if (!/^[0-9+() -]{7,20}$/.test(tel)) throw new Error('Escribe un teléfono válido.');
    return [nombre, tel];
  };

  /* ─────────── MODO DEMO ─────────── */
  /* Avatares ilustrados (SVG) para quien aún no sube foto, y logo de ejemplo */
  const dataSvg = svg => 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  function avatar(seed) {
    let h = 0; for (const c of String(seed || 'x')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const pick = (a, k) => a[(h >> k) % a.length];
    const bg = pick(['#0f766e', '#6d28d9', '#c2410c', '#1d4ed8', '#be123c', '#4d7c0f'], 1), skin = pick(['#f3d2b3', '#e5b189', '#c68642', '#8d5524', '#f6dcc4'], 4),
      hair = pick(['#1f1a17', '#3b2a20', '#6b4423', '#111827', '#9ca3af'], 7), shirt = pick(['#1f2937', '#e5e7eb', '#334155', '#7f1d1d'], 10), st = (h >> 13) % 4, beard = ((h >> 16) % 2) === 0 || st === 3;
    const pelo = [
      `<path d="M19.5 26c-1.500-11 6-18 12.500-18 8 0 13.500 7 12 18-3-6-7-9-12-9s-9 3-12.500 9z" fill="${hair}"/>`,
      `<path d="M20 23c0-9 5-13 12-13s12 4 12 13c-3-4-7-6-12-6s-9 2-12 6z" fill="${hair}"/>`,
      `<g fill="${hair}"><circle cx="22" cy="21" r="7"/><circle cx="32" cy="15.500" r="8"/><circle cx="42" cy="21" r="7"/></g>`, ''][st];
    return dataSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/><path d="M6 64c0-14 11-20 26-20s26 6 26 20z" fill="${shirt}"/><rect x="27" y="36" width="10" height="11" rx="4" fill="${skin}"/><ellipse cx="32" cy="28" rx="12" ry="14" fill="${skin}"/>${beard ? `<path d="M20 29c1 12 6 17 12 17s11-5 12-17c-2 5-5 7-12 7s-10-2-12-7z" fill="${hair}" opacity=".9"/>` : ''}${pelo}<circle cx="27.500" cy="27" r="1.400" fill="#1f1a17"/><circle cx="36.500" cy="27" r="1.400" fill="#1f1a17"/><path d="M28.500 33.500q3.500 2.500 7 0" stroke="${beard ? '#f3d2b3' : '#7a4a32'}" stroke-width="1.300" fill="none" stroke-linecap="round"/></svg>`);
  }
  const logoBarber = () => dataSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="c"><rect x="25" y="12" width="14" height="40" rx="7"/></clipPath></defs><rect width="64" height="64" fill="#0f766e"/><g clip-path="url(#c)"><rect x="25" y="12" width="14" height="40" fill="#fff"/><g fill="#e11d48"><path d="M20 20l24 -8v7l-24 8z"/><path d="M20 34l24 -8v7l-24 8z"/><path d="M20 48l24 -8v7l-24 8z"/></g><g fill="#1d4ed8"><path d="M20 27l24 -8v3l-24 8z"/><path d="M20 41l24 -8v3l-24 8z"/></g></g><rect x="22" y="8" width="20" height="6" rx="3" fill="#fff"/><rect x="22" y="50" width="20" height="6" rx="3" fill="#fff"/></svg>');

  // Historial de ejemplo para que el panel de ingresos se vea vivo en la demo (determinista)
  const pasadas = (h, servicios, pros, mk) => {
    const out = []; let n = 100;
    const nom = ['Juan P.', 'Luis M.', 'Sergio T.', 'Camilo R.', 'David O.', 'Felipe A.', 'Jorge H.', 'Mauro S.'];
    for (let k = 1; k <= 20; k++) {
      const dia = T.suma(h, -k);
      pros.forEach((p, i) => {
        const cant = (k + i) % 3 === 0 ? 1 : 2 + ((k + i) % 2);
        for (let j = 0; j < cant; j++) {
          const srv = servicios[(k + i + j) % servicios.length];
          const est = (k * 7 + i * 3 + j) % 11 === 0 ? 'no_asistio' : (k * 5 + i + j) % 13 === 0 ? 'cancelada' : 'completada';
          out.push(mk(n++, dia, ['09:00', '11:00', '15:00'][j] , est, nom[(k + i + j) % nom.length], '3100000000', srv, p));
        }
      });
    }
    return out;
  };
  const KD = 'agenda-demo-v6';
  const semilla = () => {
    const h = T.hoy(), mk = (n, dia, hm, est, nom, tel, srv, pr) => ({ id: 'c' + n, prof_id: pr.id, prof_nombre: pr.nombre, servicio_id: srv.id, servicio_nombre: srv.nombre, duracion_min: srv.duracion_min, inicio: T.inst(dia, hm), fin: new Date(new Date(T.inst(dia, hm)).getTime() + (srv.duracion_min + 10) * 60000).toISOString(), cliente_nombre: nom, cliente_tel: tel, nota: '', estado: est, token: uid(), precio: srv.precio || 0 });
    const servicios = [
      { id: 's1', nombre: 'Corte clásico', foto: 'https://images.unsplash.com/photo-1735150949646-f998a2061b82?q=80&fm=jpg&fit=crop&auto=format&w=240&h=240', descripcion: 'Corte con máquina y tijera, lavado incluido.', duracion_min: 30, precio: 25000, activo: true, orden: 0 },
      { id: 's2', nombre: 'Corte + barba', foto: 'https://images.unsplash.com/photo-1673265871836-71ccdd4eabbe?q=80&fm=jpg&fit=crop&auto=format&w=240&h=240', descripcion: 'Corte y perfilado de barba con toalla caliente.', duracion_min: 45, precio: 38000, activo: true, orden: 1 },
      { id: 's3', nombre: 'Barba', foto: 'https://images.unsplash.com/photo-1559453252-1634e4c59f20?q=80&fm=jpg&fit=crop&auto=format&w=240&h=240', descripcion: 'Perfilado y afeitado.', duracion_min: 20, precio: 15000, activo: true, orden: 2 },
    ];
    const profesionales = [
      { id: 'p1', nombre: 'Carlos', cargo: 'Barbero senior', foto: 'https://images.unsplash.com/photo-1595152772835-219674b2a8a6?w=160&h=160&fit=crop&crop=faces&q=80&fm=jpg', activo: true, orden: 0 },
      { id: 'p2', nombre: 'Andrés', cargo: 'Barbero', foto: 'https://images.unsplash.com/photo-1607990281513-2c110a25bd8c?w=160&h=160&fit=crop&crop=faces&q=80&fm=jpg', activo: true, orden: 1 },
      { id: 'p3', nombre: 'Mateo', cargo: 'Especialista en barba', foto: 'https://images.unsplash.com/photo-1734830268394-6c4a1f165af1?w=160&h=160&fit=crop&crop=faces&q=80&fm=jpg', activo: true, orden: 2 },
    ];
    const d1 = T.suma(h, 1);
    return {
      sesion: false,
      negocio: { id: 'n1', slug: C.slug || 'demo', nombre: 'Barbería Demo', logo_url: logoBarber(), portada: 'https://images.unsplash.com/photo-1792735207211-a96ca7e6ea77?q=80&fm=jpg&fit=crop&auto=format&w=1200&h=600', descripcion: 'Cortes y barba en Cali. Reserva tu hora en un minuto, sin llamadas.', ciudad: 'Cali', direccion: 'Cra. 100 #5-20', telefono: '300 000 0000', whatsapp: '573000000000', color_marca: '', fuente: 'moderna', plan: 'prueba', activo_hasta: new Date(Date.now() + 12 * 864e5).toISOString(), paso_min: 30, descanso_min: 10, anticipacion_min: 60, dias_max: 30, auto_confirmar: false, publicado: true, ejemplo: true },
      servicios, profesionales,
      horarios: profesionales.flatMap((p, i) => [1, 2, 3, 4, 5, 6].filter(d => i < 2 || d !== 1).flatMap(d => [{ id: uid(), prof_id: p.id, dia: d, desde: i === 2 ? '10:00' : '09:00', hasta: '12:00' }, { id: uid(), prof_id: p.id, dia: d, desde: '14:00', hasta: i === 2 ? '19:00' : '18:00' }])),
      bloqueos: [],
      nivel: 'pro', equipo: [], comisiones: { p1: 40, p2: 40, p3: 35 },
      citas: [mk(1, d1, '10:00', 'confirmada', 'Carlos Ruiz', '3101112233', servicios[0], profesionales[0]), mk(2, d1, '15:00', 'pendiente', 'Andrés Mejía', '3205556677', servicios[1], profesionales[1])]
        .concat(pasadas(h, servicios, profesionales, mk)),
    };
  };
  const leerD = () => { try { return JSON.parse(localStorage.getItem(KD)) || semilla(); } catch { return semilla(); } };
  const guardarD = d => { try { localStorage.setItem(KD, JSON.stringify(d)); } catch { throw new Error('El navegador se quedó sin espacio de prueba.'); } };
  const sinSeg = x => (x || '').slice(0, 5);

  const profsD = d => (d.profesionales || []).filter(p => p.activo).sort((x, y) => x.orden - y.orden);
  function horasPro(d, s, dia, pid) {
    const n = d.negocio, out = [];
    const dur = (s.duracion_min + n.descanso_min) * 60000, ms = s.duracion_min * 60000;
    for (const h of d.horarios.filter(x => x.dia === T.dow(dia) && (x.prof_id || null) === (pid || null)).sort((a, b) => a.desde.localeCompare(b.desde))) {
      let t = new Date(T.inst(dia, sinSeg(h.desde))).getTime(); const fin = new Date(T.inst(dia, sinSeg(h.hasta))).getTime();
      while (t + ms <= fin) {
        const a = t, b = t + dur;
        if (a >= Date.now() + n.anticipacion_min * 60000
          && !d.bloqueos.some(x => new Date(x.desde) < b && new Date(x.hasta) > a)
          && !d.citas.some(c => ACTIVA(c.estado) && (c.prof_id || null) === (pid || null) && new Date(c.inicio) < b && new Date(c.fin) > a)) out.push(new Date(t).toISOString());
        t += n.paso_min * 60000;
      }
    }
    return out;
  }
  // prof: id concreto, o 'any' / vacío = primero disponible
  function horasD(d, servicioId, dia, prof) {
    const n = d.negocio, s = d.servicios.find(x => x.id === servicioId && x.activo); if (!n.publicado || !s) return [];
    const hoy = T.hoy(); if (dia < hoy || dia > T.suma(hoy, n.dias_max)) return [];
    const ps = profsD(d);
    if (!ps.length) return horasPro(d, s, dia, null);
    const lista = prof && prof !== 'any' ? ps.filter(p => p.id === prof) : ps;
    return [...new Set(lista.flatMap(p => horasPro(d, s, dia, p.id)))].sort();
  }
  const asignarProf = (d, servicioId, inicio, prof) => {
    const ps = profsD(d); if (!ps.length) return null;
    const dia = T.dia(inicio), iso = new Date(inicio).toISOString(), s = d.servicios.find(x => x.id === servicioId);
    const cand = prof && prof !== 'any' ? ps.filter(p => p.id === prof) : ps;
    return cand.find(p => horasPro(d, s, dia, p.id).includes(iso)) || null;
  };
  function citaD(d, { servicio, inicio, nombre, tel, nota, estado, pro }) {
    const s = d.servicios.find(x => x.id === servicio); const ini = new Date(inicio);
    return { id: uid(), prof_id: pro ? pro.id : null, prof_nombre: pro ? pro.nombre : '', servicio_id: s.id, servicio_nombre: s.nombre, duracion_min: s.duracion_min, inicio: ini.toISOString(), fin: new Date(ini.getTime() + (s.duracion_min + d.negocio.descanso_min) * 60000).toISOString(), cliente_nombre: nombre, cliente_tel: tel, nota: String(nota || '').slice(0, 300), estado, token: uid(), precio: s.precio || 0 };
  }

  // Validación de cita manual: cruces con otras citas (siempre), y horario/bloqueos (se puede forzar)
  function revisarManual({ n, s, ini, pid, citas, horarios, bloqueos, forzar }) {
    const a = ini.getTime(), b = a + (s.duracion_min + n.descanso_min) * 60000, ms = s.duracion_min * 60000;
    if (citas.some(c => ACTIVA(c.estado) && (c.prof_id || null) === (pid || null) && new Date(c.inicio).getTime() < b && new Date(c.fin).getTime() > a)) throw new Error('Ese horario se cruza con otra cita.');
    if (forzar) return;
    const dia = T.dia(ini.toISOString());
    const dentro = horarios.some(h => h.dia === T.dow(dia) && (h.prof_id || null) === (pid || null) && a >= new Date(T.inst(dia, sinSeg(h.desde))).getTime() && a + ms <= new Date(T.inst(dia, sinSeg(h.hasta))).getTime());
    if (!dentro) { const e = new Error('Esa hora está fuera del horario de atención.'); e.fuera = true; throw e; }
    if (bloqueos.some(x => new Date(x.desde).getTime() < b && new Date(x.hasta).getTime() > a)) { const e = new Error('Esa hora cae en un bloqueo (descanso o día cerrado).'); e.fuera = true; throw e; }
  }

  const demo = {
    modo: 'demo',
    async publico() { const d = leerD(); return { negocio: d.negocio, servicios: d.servicios.filter(s => s.activo).sort((a, b) => a.orden - b.orden), horarios: d.horarios, profesionales: profsD(d) }; },
    async horas(slug, servicioId, dia, prof) { return horasD(leerD(), servicioId, dia, prof); },
    async reservar({ slug, servicio, inicio, nombre, tel, nota, prof }) {
      const d = leerD(); [nombre, tel] = validar(nombre, tel);
      const pro = asignarProf(d, servicio, inicio, prof);
      if (profsD(d).length ? !pro : !horasD(d, servicio, T.dia(inicio)).includes(new Date(inicio).toISOString())) throw new Error('Esa hora ya no está disponible. Elige otra.');
      if (d.citas.filter(c => c.cliente_tel === tel && c.estado === 'pendiente' && new Date(c.inicio) > new Date()).length >= 3) throw new Error('Ya tienes varias citas pendientes con este negocio.');
      const c = citaD(d, { servicio, inicio, nombre, tel, nota, pro, estado: d.negocio.auto_confirmar ? 'confirmada' : 'pendiente' });
      d.citas.push(c); guardarD(d);
      return { id: c.id, token: c.token, estado: c.estado, inicio: c.inicio, servicio: c.servicio_nombre, duracion_min: c.duracion_min, prof: c.prof_nombre || '' };
    },
    async cancelarCliente(id, token) { const d = leerD(); const c = d.citas.find(x => x.id === id && x.token === token && ACTIVA(x.estado) && new Date(x.inicio) > new Date()); if (!c) return false; c.estado = 'cancelada'; guardarD(d); return true; },
    async sesion() { const d = leerD(); return d.sesion ? { email: d.sesionEmail || 'demo@agenda.local' } : null; },
    async entrar(email) { const d = leerD(); d.sesion = true; d.sesionEmail = String(email || '').trim().toLowerCase() || 'demo@agenda.local'; guardarD(d); return { email: d.sesionEmail }; },
    async salir() { const d = leerD(); d.sesion = false; guardarD(d); },
    // Rol: si el correo con que entró está asignado a un profesional, solo ve lo suyo
    async registrar(email) { return { confirmar: false, email, demo: true }; },
    async recuperar() { return true; },
    async pagar() { throw new Error('En la demostración no se cobra. En tu panel real este botón abre el pago seguro de Wompi.'); },
    async rol() {
      const d = leerD(); const nv = d.negocio.nivel || 'pro';
      const e = (d.equipo || []).find(x => x.email === d.sesionEmail); const p = e && (d.profesionales || []).find(x => x.id === e.prof_id);
      if (p && nv !== 'esencial') return { rol: 'staff', prof_id: p.id, prof_nombre: p.nombre, nivel: nv };
      if (p) return { rol: null, sin_acceso: true };
      return { rol: 'dueno', nivel: nv, nivel_base: nv, plan: 'demo' };
    },
    async cambiarNivelDemo(nv) { const d = leerD(); d.negocio.nivel = nv; guardarD(d); },
    async comisiones() { const d = leerD(); return Object.entries(d.comisiones || {}).map(([prof_id, pct]) => ({ prof_id, pct })); },
    async guardarComision(profId, pct) { const d = leerD(); d.comisiones = d.comisiones || {}; d.comisiones[profId] = Math.max(0, Math.min(100, Number(pct) || 0)); guardarD(d); },
    async ingresos(desde, hasta) {
      const r = await demo.rol(); if (!r.rol) throw new Error('Sin acceso.'); if (r.nivel === 'esencial') throw new Error('Los ingresos están disponibles desde el plan Negocio.');
      const d = leerD(), pro = r.nivel === 'pro', staff = r.rol === 'staff';
      const cs = d.citas.filter(c => (!staff || c.prof_id === r.prof_id) && T.dia(c.inicio) >= desde && T.dia(c.inicio) <= hasta);
      const pr = (d.profesionales || []).filter(p => !staff || p.id === r.prof_id);
      const por_prof = pr.map(p => {
        const x = cs.filter(c => c.prof_id === p.id), ok = x.filter(c => c.estado === 'completada'), ing = ok.reduce((a, c) => a + (c.precio || 0), 0), pct = pro ? ((d.comisiones || {})[p.id] || 0) : 0;
        return { prof_id: p.id, nombre: p.nombre, ingresos: ing, citas: ok.length, no_asistio: x.filter(c => c.estado === 'no_asistio').length, canceladas: x.filter(c => c.estado === 'cancelada').length,
          proyectado: x.filter(c => ACTIVA(c.estado) && new Date(c.inicio) > new Date()).reduce((a, c) => a + (c.precio || 0), 0), comision_pct: pct, comision: Math.round(ing * pct / 100) };
      }).sort((a, b) => b.ingresos - a.ingresos);
      const dias = {}; cs.filter(c => c.estado === 'completada').forEach(c => { const k = T.dia(c.inicio); dias[k] = dias[k] || { dia: k, ingresos: 0, citas: 0 }; dias[k].ingresos += c.precio || 0; dias[k].citas++; });
      const sum = k => por_prof.reduce((a, p) => a + p[k], 0);
      return { nivel: r.nivel, estimado: true, total: { ingresos: sum('ingresos'), citas: sum('citas'), proyectado: sum('proyectado'), comision: sum('comision') }, por_prof, por_dia: Object.values(dias).sort((a, b) => a.dia.localeCompare(b.dia)) };
    },
    async equipo() { return (leerD().equipo || []).slice(); },
    async guardarEquipo(profId, email) {
      if ((leerD().negocio.nivel || 'pro') === 'esencial') throw new Error('Las cuentas de equipo están disponibles desde el plan Negocio.');
      const d = leerD(); d.equipo = (d.equipo || []).filter(x => x.prof_id !== profId); email = String(email || '').trim().toLowerCase();
      if (email) {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Escribe un correo válido.');
        if (d.equipo.some(x => x.email === email)) throw new Error('Ese correo ya está asignado a otro profesional.');
        d.equipo.push({ id: uid(), prof_id: profId, email });
      }
      guardarD(d);
    },
    async miNegocio() { return leerD().negocio; },
    async guardarNegocio(n) { const d = leerD(); d.negocio = { ...d.negocio, ...n }; guardarD(d); return d.negocio; },
    async borrarNegocio() { localStorage.removeItem(KD); },
    async servicios() { return leerD().servicios.slice().sort((a, b) => a.orden - b.orden); },
    async guardarServicio(s) {
      const d = leerD(); const x = { ...s };
      if (!x.id) { x.id = uid(); x.orden = d.servicios.length ? Math.max(...d.servicios.map(o => o.orden)) + 1 : 0; x.activo = x.activo !== false; d.servicios.push(x); }
      else d.servicios = d.servicios.map(o => o.id === x.id ? { ...o, ...x } : o);
      guardarD(d); return x;
    },
    async borrarServicio(id) { const d = leerD(); d.servicios = d.servicios.filter(o => o.id !== id); guardarD(d); },
    async horarios(prof) { const r = await demo.rol(); let h = leerD().horarios; if (r.rol === 'staff') { h = h.filter(x => x.prof_id === r.prof_id); prof = r.prof_id; } return prof ? h.filter(x => x.prof_id === prof) : h; },
    async guardarHorarios(lista, prof) { const r = await demo.rol(); if (r.rol === 'staff') prof = r.prof_id; const d = leerD(); d.horarios = d.horarios.filter(x => prof ? x.prof_id !== prof : false).concat(lista.map(h => ({ id: uid(), prof_id: prof || null, dia: h.dia, desde: h.desde, hasta: h.hasta }))); guardarD(d); },
    async profesionales() { const r = await demo.rol(); return (leerD().profesionales || []).filter(p => r.rol !== 'staff' || p.id === r.prof_id).sort((a, b) => a.orden - b.orden); },
    async guardarProfesional(p) {
      const d = leerD(); d.profesionales = d.profesionales || []; const x = { ...p };
      if (!x.id) { const lim = { esencial: 3, negocio: 5, pro: 15 }[d.negocio.nivel || 'pro']; if (d.profesionales.length >= lim) throw new Error('Tu plan permite hasta ' + lim + ' profesional(es). Sube de plan para agregar más.'); x.id = uid(); x.orden = d.profesionales.length; x.activo = x.activo !== false; d.profesionales.push(x); d.horarios = d.horarios.concat([1, 2, 3, 4, 5].map(dia => ({ id: uid(), prof_id: x.id, dia, desde: '09:00', hasta: '18:00' }))); }
      else d.profesionales = d.profesionales.map(o => o.id === x.id ? { ...o, ...x } : o);
      guardarD(d); return x;
    },
    async borrarProfesional(id) { const d = leerD(); d.profesionales = d.profesionales.filter(o => o.id !== id); d.horarios = d.horarios.filter(h => h.prof_id !== id); guardarD(d); },
    async bloqueos() { const r = await demo.rol(); return leerD().bloqueos.filter(b => new Date(b.hasta) > new Date() && (r.rol !== 'staff' || !b.prof_id || b.prof_id === r.prof_id)).sort((a, b) => a.desde.localeCompare(b.desde)); },
    async guardarBloqueo(b) { const r = await demo.rol(); const d = leerD(); d.bloqueos.push({ id: uid(), ...b, prof_id: r.rol === 'staff' ? r.prof_id : (b.prof_id || null) }); guardarD(d); },
    async borrarBloqueo(id) { const r = await demo.rol(); const d = leerD(); d.bloqueos = d.bloqueos.filter(b => b.id !== id || (r.rol === 'staff' && b.prof_id !== r.prof_id)); guardarD(d); },
    async citas(desde, hasta) { const r = await demo.rol(); return leerD().citas.filter(c => c.inicio >= desde && c.inicio < hasta && (r.rol !== 'staff' || c.prof_id === r.prof_id)).sort((a, b) => a.inicio.localeCompare(b.inicio)); },
    async cambiarEstado(id, estado) { const r = await demo.rol(); const d = leerD(); const c = d.citas.find(x => x.id === id && (r.rol !== 'staff' || x.prof_id === r.prof_id)); if (c) c.estado = estado; guardarD(d); },
    async crearCita({ servicio, inicio, nombre, tel, nota, prof, forzar }) {
      const d = leerD(); [nombre, tel] = validar(nombre, tel);
      const r = await demo.rol(); if (r.rol === 'staff') prof = r.prof_id;
      const ps = profsD(d); const pro = ps.length ? (ps.find(p => p.id === prof) || ps[0]) : null;
      const s = d.servicios.find(x => x.id === servicio); if (!s) throw new Error('Servicio no encontrado.');
      revisarManual({ n: d.negocio, s, ini: new Date(inicio), pid: pro ? pro.id : null, citas: d.citas, horarios: d.horarios, bloqueos: d.bloqueos, forzar });
      const c = citaD(d, { servicio, inicio, nombre, tel, nota, pro, estado: 'confirmada' });
      d.citas.push(c); guardarD(d); return c;
    },
    async subirLogo(file) { return aDataUrl(await procesar(file, 320, .8)); },
    async subirPortada(file) { return aDataUrl(await procesar(file, 1400, .72)); },
    enlace() { return 'index.html?demo=1'; },
    reiniciar() { localStorage.removeItem(KD); },
  };

  /* ─────────── MODO SUPABASE ─────────── */
  const KS = 'agenda-sb-sesion';
  let ses = null; try { ses = JSON.parse(localStorage.getItem(KS)); } catch {}
  const guardarSes = s => { ses = s; s ? localStorage.setItem(KS, JSON.stringify(s)) : localStorage.removeItem(KS); };
  const H = (auth, extra) => ({ apikey: C.supabaseKey, Authorization: 'Bearer ' + (auth && ses ? ses.access_token : C.supabaseKey), ...extra });

  /* Enlaces de los correos (confirmar cuenta / recuperar clave): llegan con el token en el # de la URL */
  const volver = () => location.origin + location.pathname.replace(/[^/]*$/, '') + 'panel.html';
  let hashP = null, recup = false, recTok = null;
  (() => {
    const h = location.hash; if (!/access_token=|error_code=|token_hash=/.test(h)) return;
    const q = new URLSearchParams(h.slice(1)); history.replaceState(null, '', location.pathname + location.search);
    if (!q.get('access_token') && !q.get('token_hash')) { window.__authError = 'El enlace ya no es válido o venció. Pide uno nuevo desde «Olvidé mi contraseña» o vuelve a registrarte.'; return; }
    recup = q.get('type') === 'recovery';
    hashP = (async () => {
      try {
        if (q.get('token_hash')) { /* enlace propio del correo: se valida aquí, sin pasar por supabase.co */
          const v = await fetch(base + '/auth/v1/verify', { method: 'POST', headers: { apikey: C.supabaseKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: recup ? 'recovery' : 'email', token_hash: q.get('token_hash') }) });
          if (!v.ok) throw 0;
          const j = await v.json(); if (!j.access_token) throw 0;
          q.set('access_token', j.access_token); q.set('refresh_token', j.refresh_token || ''); q.set('expires_in', String(j.expires_in || 3600)); if (j.expires_at) q.set('expires_at', String(j.expires_at));
        }
        const t = q.get('access_token');
        const r = await fetch(base + '/auth/v1/user', { headers: { apikey: C.supabaseKey, Authorization: 'Bearer ' + t } });
        if (!r.ok) throw 0;
        const yo = await r.json(); /* desde el portal Mi cuenta (sso): si este panel ya tenía la sesión de esta misma persona, se conserva */
        if (!(q.get('sso') && ses && ses.refresh_token && ses.user && ses.user.id === yo.id)) guardarSes({ access_token: t, refresh_token: q.get('refresh_token') || '', expires_at: Number(q.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(q.get('expires_in') || 3600), token_type: 'bearer', user: yo });
        if (recup) recTok = t;
        if (recup) document.addEventListener('DOMContentLoaded', clavePide); if (recup && document.readyState !== 'loading') clavePide();
      } catch { window.__authError = 'El enlace ya no es válido o venció. Pide uno nuevo desde «Olvidé mi contraseña».'; setTimeout(() => { const e = document.getElementById('m'); if (e) e.textContent = window.__authError; }, 600); }
    })();
  })();
  document.addEventListener('DOMContentLoaded', () => { if (window.__authError) setTimeout(() => { const e = document.getElementById('m'); if (e) e.textContent = window.__authError; }, 400); });
  function clavePide() {
    if (document.getElementById('npw')) return;
    const d = document.createElement('dialog'); d.id = 'npw';
    d.style.cssText = 'border:0;border-radius:16px;padding:22px;max-width:360px;width:calc(100% - 32px);font:inherit';
    d.innerHTML = '<form method="dialog" style="display:grid;gap:12px"><h2 style="margin:0;font-size:20px">Crea tu nueva contraseña</h2><p style="margin:0;font-size:14px;opacity:.75">Escribe la contraseña con la que vas a entrar de ahora en adelante.</p><input id="npwIn" type="password" autocomplete="new-password" minlength="8" placeholder="Mínimo 8 caracteres" style="padding:12px;border:1px solid #8888;border-radius:10px;font:inherit;background:transparent;color:inherit"><div id="npwErr" style="color:#c0392b;font-size:13px;min-height:16px"></div><button id="npwGo" type="submit" style="padding:12px;border:0;border-radius:10px;background:#c0262d;color:#fff;font:inherit;font-weight:700;cursor:pointer">Guardar contraseña</button></form>';
    document.body.appendChild(d); d.addEventListener('cancel', e => e.preventDefault()); d.showModal();
    d.querySelector('form').onsubmit = async e => {
      e.preventDefault(); const p = document.getElementById('npwIn').value, er = document.getElementById('npwErr');
      if (p.length < 8) { er.textContent = 'Usa al menos 8 caracteres.'; return; }
      const tok = recTok || (ses && ses.access_token); if (!tok) { er.textContent = 'El enlace ya no es válido. Pide uno nuevo desde «Olvidé mi contraseña».'; return; }
      const b = document.getElementById('npwGo'); b.disabled = true; b.textContent = 'Guardando…';
      try {
        const r = await fetch(base + '/auth/v1/user', { method: 'PUT', headers: { apikey: C.supabaseKey, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) });
        if (!r.ok) { let m = ''; try { const j = await r.json(); m = j.msg || j.message || ''; } catch {} if (/different from the old/i.test(m)) m = 'Usa una contraseña distinta a la anterior.'; else if (m) m = 'No se pudo guardar: ' + m; er.textContent = m || 'No se pudo guardar. Pide un enlace nuevo.'; b.disabled = false; b.textContent = 'Guardar contraseña'; return; }
      } catch { er.textContent = 'Sin conexión. Inténtalo de nuevo.'; b.disabled = false; b.textContent = 'Guardar contraseña'; return; }
      recTok = null; d.querySelector('form').innerHTML = '<h2 style="margin:0;font-size:20px">Contraseña guardada</h2><p style="margin:0;font-size:14px;opacity:.75">Ya puedes entrar con tu correo y la nueva contraseña.</p><button type="button" id="npwOk" style="padding:12px;border:0;border-radius:10px;background:#c0262d;color:#fff;font:inherit;font-weight:700;cursor:pointer">Continuar</button>';
      document.getElementById('npwOk').onclick = () => { d.close(); d.remove(); location.reload(); };
    };
  }
  const traducir = m => ({
    'Invalid login credentials': 'Correo o contraseña incorrectos.',
    'Email not confirmed': 'Falta confirmar tu correo. Revisa tu bandeja de entrada.',
  }[m] || (/ag_sin_cruces|exclusion/i.test(m) ? 'Ese horario se cruza con otra cita.' : /ag_equipo_email|duplicate key/i.test(m) ? 'Ese correo ya está asignado a otro profesional.' : m));
  async function falla(r) {
    let m = ''; try { const j = await r.json(); m = j.msg || j.message || j.error_description || j.error || ''; } catch {}
    throw new Error(traducir(m) || 'Error ' + r.status);
  }
  async function refrescar() {
    if (!ses || !ses.refresh_token) return false;
    const r = await fetch(base + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: C.supabaseKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: ses.refresh_token }) });
    if (!r.ok) { guardarSes(null); return false; }
    guardarSes(await r.json()); return true;
  }
  async function api(path, o = {}, auth = true) {
    const hacer = () => fetch(base + path, { ...o, headers: H(auth, o.headers) });
    let r = await hacer();
    if (r.status === 401 && auth && await refrescar()) r = await hacer();
    if (!r.ok) await falla(r);
    return r.status === 204 ? null : r.headers.get('content-type')?.includes('json') ? r.json() : r;
  }
  const J = { 'Content-Type': 'application/json' }, REP = { ...J, Prefer: 'return=representation' };
  const rpc = (fn, args, auth = false) => api('/rest/v1/rpc/' + fn, { method: 'POST', headers: J, body: JSON.stringify(args) }, auth);
  const pub = p => `${base}/storage/v1/object/public/ag-fotos/${p}`;
  let miN = null;
  let rolC = null;
  const mio = async () => { const n = await sb.miNegocio(); if (!n) throw new Error('Primero crea tu negocio.'); return n; };

  const sb = {
    modo: 'supabase',
    async publico(slug) {
      const n = (await api('/rest/v1/ag_negocios?select=*&slug=eq.' + encodeURIComponent(slug) + '&publicado=eq.true&limit=1', {}, false))[0];
      if (!n) return { negocio: null, servicios: [], horarios: [], profesionales: [] };
      const [servicios, horarios, profesionales] = await Promise.all([
        api('/rest/v1/ag_servicios?select=*&activo=eq.true&order=orden.asc&negocio_id=eq.' + n.id, {}, false),
        api('/rest/v1/ag_horarios?select=*&negocio_id=eq.' + n.id, {}, false),
        api('/rest/v1/ag_profesionales?select=*&activo=eq.true&order=orden.asc&negocio_id=eq.' + n.id, {}, false)]);
      return { negocio: n, servicios, profesionales, horarios: horarios.map(h => ({ ...h, desde: sinSeg(h.desde), hasta: sinSeg(h.hasta) })) };
    },
    async profesionales() { const n = await mio(); return api('/rest/v1/ag_profesionales?select=*&order=orden.asc&negocio_id=eq.' + n.id); },
    async guardarProfesional(p) {
      const n = await mio(); const x = { nombre: p.nombre, cargo: p.cargo || '', foto: p.foto || '', activo: p.activo !== false };
      if (p.id) return (await api('/rest/v1/ag_profesionales?id=eq.' + p.id, { method: 'PATCH', headers: REP, body: JSON.stringify(x) }))[0];
      const l = await sb.profesionales(); x.negocio_id = n.id; x.orden = l.length ? Math.max(...l.map(o => o.orden)) + 1 : 0;
      const r = (await api('/rest/v1/ag_profesionales', { method: 'POST', headers: REP, body: JSON.stringify(x) }))[0];
      await api('/rest/v1/ag_horarios', { method: 'POST', headers: J, body: JSON.stringify([1, 2, 3, 4, 5].map(dia => ({ negocio_id: n.id, prof_id: r.id, dia, desde: '09:00', hasta: '18:00' }))) });
      return r;
    },
    async borrarProfesional(id) {
      const l = await sb.profesionales(); if (l.length <= 1) throw new Error('Debe quedar al menos un profesional.');
      await api('/rest/v1/ag_profesionales?id=eq.' + id, { method: 'DELETE' });
    },
    async horas(slug, servicioId, dia, prof) { return rpc('ag_horas', { p_slug: slug, p_servicio: servicioId, p_dia: dia, p_prof: prof && prof !== 'any' ? prof : null }); },
    async reservar({ slug, servicio, inicio, nombre, tel, nota, prof }) {
      return rpc('ag_reservar', { p_slug: slug, p_servicio: servicio, p_inicio: inicio, p_nombre: nombre, p_tel: tel, p_nota: nota || '', p_prof: prof && prof !== 'any' ? prof : null });
    },
    async cancelarCliente(id, token) { return rpc('ag_cancelar', { p_id: id, p_token: token }); },
    async sesion() { if (hashP) await hashP; if (!ses) return null; if (ses.expires_at && ses.expires_at * 1000 < Date.now() + 30000 && !(await refrescar())) return null; return ses ? { email: ses.user?.email || '' } : null; },
    async entrar(email, pass) {
      const r = await fetch(base + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: C.supabaseKey, ...J }, body: JSON.stringify({ email, password: pass }) });
      if (!r.ok) await falla(r); guardarSes(await r.json()); miN = null; rolC = null; return { email };
    },
    async salir() { if (!recTok) try { await api('/auth/v1/logout', { method: 'POST' }); } catch {} guardarSes(null); miN = null; rolC = null; },
    async registrar(email, pass, nombre) {
      const r = await fetch(base + '/auth/v1/signup?redirect_to=' + encodeURIComponent(volver()), { method: 'POST', headers: { apikey: C.supabaseKey, ...J }, body: JSON.stringify({ email, password: pass, data: { nombre: nombre || '' }, email_redirect_to: location.origin + location.pathname }) });
      if (!r.ok) await falla(r); const j = await r.json();
      if (j.access_token) { guardarSes(j); miN = null; rolC = null; return { confirmar: false, email }; }
      return { confirmar: true, email };
    },
    async recuperar(email) {
      const r = await fetch(base + '/auth/v1/recover?redirect_to=' + encodeURIComponent(volver()), { method: 'POST', headers: { apikey: C.supabaseKey, ...J }, body: JSON.stringify({ email }) });
      if (!r.ok) await falla(r); return true;
    },
    /* Pago con Wompi: la función de Supabase pone el precio y firma; aquí solo se abre el checkout */
    async pagar(slug, nivel, periodo) {
      const r = await fetch(base + '/functions/v1/wompi-firma', { method: 'POST', headers: { apikey: C.supabaseKey, Authorization: 'Bearer ' + C.supabaseKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ producto: 'agenda', slug, nivel, periodo }) });
      let j = {}; try { j = await r.json(); } catch {}
      if (!r.ok || !j.signature) throw new Error(j.error || 'No se pudo iniciar el pago. Inténtalo de nuevo.');
      const q = [['public-key', j.publicKey], ['currency', j.currency], ['amount-in-cents', String(j.amountInCents)], ['reference', j.reference], ['signature:integrity', j.signature], ['redirect-url', volver() + '?pago=1']];
      location.href = 'https://checkout.wompi.co/p/?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    },
    // 'dueno' | 'staff' (profesional con su propio usuario) | null (usuario nuevo sin negocio). Sin equipo.sql instalado se comporta como dueño.
    async rol() {
      if (rolC) return rolC;
      try { rolC = (await api('/rest/v1/rpc/ag_mi_rol', { method: 'POST', headers: J, body: '{}' })) || { rol: null }; } catch { rolC = { rol: 'dueno' }; }
      return rolC;
    },
    async comisiones() { const n = await mio(); return api('/rest/v1/ag_comisiones?select=prof_id,pct&negocio_id=eq.' + n.id); },
    async guardarComision(profId, pct) {
      const n = await mio(); pct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      await api('/rest/v1/ag_comisiones?on_conflict=prof_id', { method: 'POST', headers: { ...J, Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ prof_id: profId, negocio_id: n.id, pct }) });
    },
    async ingresos(desde, hasta) { return api('/rest/v1/rpc/ag_ingresos', { method: 'POST', headers: J, body: JSON.stringify({ p_desde: desde, p_hasta: hasta }) }); },
    async equipo() { const n = await mio(); return api('/rest/v1/ag_equipo?select=*&negocio_id=eq.' + n.id); },
    async guardarEquipo(profId, email) {
      const n = await mio(); email = String(email || '').trim().toLowerCase();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Escribe un correo válido.');
      await api('/rest/v1/ag_equipo?prof_id=eq.' + profId, { method: 'DELETE' });
      if (email) await api('/rest/v1/ag_equipo', { method: 'POST', headers: J, body: JSON.stringify({ negocio_id: n.id, prof_id: profId, email }) });
    },
    async miNegocio() {
      if (miN) return miN;
      const u = ses?.user?.id; if (!u) throw new Error('Sin sesión');
      const r = await sb.rol();
      if (r.rol === 'staff') { miN = (await api('/rest/v1/ag_negocios?select=*&id=eq.' + r.negocio_id + '&limit=1'))[0] || null; return miN; }
      miN = (await api('/rest/v1/ag_negocios?select=*&user_id=eq.' + u + '&limit=1'))[0] || null; return miN;
    },
    async guardarNegocio(n) {
      const actual = await sb.miNegocio().catch(() => null);
      if (!actual) {
        const slug = slugify(n.slug || n.nombre) + '-' + Math.random().toString(36).slice(2, 6);
        const r = await api('/rest/v1/ag_negocios', { method: 'POST', headers: REP, body: JSON.stringify({ user_id: ses.user.id, slug, ...n }) });
        return (miN = r[0]);
      }
      const r = await api('/rest/v1/ag_negocios?id=eq.' + actual.id, { method: 'PATCH', headers: REP, body: JSON.stringify(n) });
      return (miN = r[0]);
    },
    async borrarNegocio() { const n = await sb.miNegocio(); if (!n) return; await api('/rest/v1/ag_negocios?id=eq.' + n.id, { method: 'DELETE' }); await sb.salir(); },
    async servicios() { const n = await mio(); return api('/rest/v1/ag_servicios?select=*&order=orden.asc&negocio_id=eq.' + n.id); },
    async guardarServicio(s) {
      const n = await mio(); const x = { ...s, negocio_id: n.id };
      if (!x.id) { delete x.id; const l = await sb.servicios(); x.orden = l.length ? Math.max(...l.map(o => o.orden)) + 1 : 0; }
      const r = x.id
        ? await api('/rest/v1/ag_servicios?id=eq.' + x.id, { method: 'PATCH', headers: REP, body: JSON.stringify(x) })
        : await api('/rest/v1/ag_servicios', { method: 'POST', headers: REP, body: JSON.stringify(x) });
      return r[0];
    },
    async borrarServicio(id) { await api('/rest/v1/ag_servicios?id=eq.' + id, { method: 'DELETE' }); },
    async horarios(prof) { const n = await mio(); return (await api('/rest/v1/ag_horarios?select=*&negocio_id=eq.' + n.id + (prof ? '&prof_id=eq.' + prof : ''))).map(h => ({ ...h, desde: sinSeg(h.desde), hasta: sinSeg(h.hasta) })); },
    async guardarHorarios(lista, prof) {
      const n = await mio(); if (!prof) prof = (await sb.profesionales())[0]?.id;
      await api('/rest/v1/ag_horarios?prof_id=eq.' + prof, { method: 'DELETE' });
      if (lista.length) await api('/rest/v1/ag_horarios', { method: 'POST', headers: J, body: JSON.stringify(lista.map(h => ({ negocio_id: n.id, prof_id: prof, dia: h.dia, desde: h.desde, hasta: h.hasta }))) });
    },
    async bloqueos() { const n = await mio(); return api('/rest/v1/ag_bloqueos?select=*&order=desde.asc&hasta=gt.' + encodeURIComponent(new Date().toISOString()) + '&negocio_id=eq.' + n.id); },
    async guardarBloqueo(b) { const n = await mio(); const r = await sb.rol(); await api('/rest/v1/ag_bloqueos', { method: 'POST', headers: J, body: JSON.stringify({ negocio_id: n.id, ...b, prof_id: r.rol === 'staff' ? r.prof_id : (b.prof_id || null) }) }); },
    async borrarBloqueo(id) { await api('/rest/v1/ag_bloqueos?id=eq.' + id, { method: 'DELETE' }); },
    async citas(desde, hasta) { const n = await mio(); return api('/rest/v1/ag_citas?select=*&order=inicio.asc&negocio_id=eq.' + n.id + '&inicio=gte.' + encodeURIComponent(desde) + '&inicio=lt.' + encodeURIComponent(hasta)); },
    async cambiarEstado(id, estado) { await api('/rest/v1/ag_citas?id=eq.' + id, { method: 'PATCH', headers: J, body: JSON.stringify({ estado }) }); },
    async crearCita({ servicio, inicio, nombre, tel, nota, prof, forzar }) {
      const n = await mio(); [nombre, tel] = validar(nombre, tel);
      const s = (await sb.servicios()).find(x => x.id === servicio); const ini = new Date(inicio);
      const ps = await sb.profesionales(); const pr = ps.find(x => x.id === prof) || ps.find(x => x.activo) || ps[0];
      const d0 = new Date(ini.getTime() - 864e5).toISOString(), d1 = new Date(ini.getTime() + 864e5).toISOString();
      const [citas, horarios, bloqueos] = await Promise.all([
        api('/rest/v1/ag_citas?select=*&negocio_id=eq.' + n.id + '&prof_id=eq.' + pr.id + '&inicio=gte.' + encodeURIComponent(d0) + '&inicio=lt.' + encodeURIComponent(d1)),
        api('/rest/v1/ag_horarios?select=*&negocio_id=eq.' + n.id + '&prof_id=eq.' + pr.id),
        api('/rest/v1/ag_bloqueos?select=*&negocio_id=eq.' + n.id + '&hasta=gt.' + encodeURIComponent(d0)),
      ]);
      revisarManual({ n, s, ini, pid: pr.id, citas, horarios, bloqueos, forzar });
      const r = await api('/rest/v1/ag_citas', { method: 'POST', headers: REP, body: JSON.stringify({ negocio_id: n.id, prof_id: pr.id, prof_nombre: pr.nombre, servicio_id: s.id, servicio_nombre: s.nombre, duracion_min: s.duracion_min, inicio: ini.toISOString(), fin: new Date(ini.getTime() + (s.duracion_min + n.descanso_min) * 60000).toISOString(), cliente_nombre: nombre, cliente_tel: tel, nota: nota || '', estado: 'confirmada' }) });
      return r[0];
    },
    async subirLogo(file) {
      const n = await mio(); const b = await procesar(file, 320, .85); const ruta = `${n.id}/logo-${Date.now().toString(36)}.${b.type === 'image/webp' ? 'webp' : 'jpg'}`;
      await api('/storage/v1/object/ag-fotos/' + ruta, { method: 'POST', headers: { 'Content-Type': b.type }, body: b }); return pub(ruta);
    },
    async subirPortada(file) {
      const n = await mio(); const b = await procesar(file, 1600, .8); const ruta = `${n.id}/portada-${Date.now().toString(36)}.${b.type === 'image/webp' ? 'webp' : 'jpg'}`;
      await api('/storage/v1/object/ag-fotos/' + ruta, { method: 'POST', headers: { 'Content-Type': b.type }, body: b }); return pub(ruta);
    },
    enlace(slug) { return 'index.html?n=' + slug; },
  };

  window.Store = SB ? sb : demo;

  const MARCAS = [['#0e7c6b','Verde azulado'],['#1d4ed8','Azul'],['#7c3aed','Violeta'],['#db2777','Rosa'],['#dc2626','Rojo'],['#ea580c','Naranja'],['#a16207','Dorado'],['#3f3f46','Grafito']];
  const FUENTES = {
    moderna: { n: 'Moderna', d: 'Limpia, del sistema' },
    elegante: { n: 'Elegante', d: 'Títulos con serif', h: 'Playfair Display', b: 'Inter', g: 'Playfair+Display:wght@600;800&family=Inter:wght@400;500;600;700;800' },
    deportiva: { n: 'Deportiva', d: 'Fuerte y compacta', h: 'Oswald', b: 'Inter', g: 'Oswald:wght@500;700&family=Inter:wght@400;500;600;700;800' },
    clasica: { n: 'Clásica', d: 'Serif tradicional', h: 'Merriweather', b: 'Merriweather', g: 'Merriweather:wght@400;700;900' }
  };
  function rgb(h) { return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); }
  function hex(a) { return '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); }
  function lum(a) { const f = a.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; }
  function contr(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function mezcla(a, b, p) { return a.map((v, i) => v + (b[i] - v) * p); }
  function coloresMarca(h) {
    const base = rgb(h), blanco = [255, 255, 255], negro = [0, 0, 0], fondoOsc = [15, 18, 20];
    let l = base; for (let p = 0; contr(l, blanco) < 4.5 && p < 1; p += 0.04) l = mezcla(base, negro, p);
    let d = base; for (let p = 0; contr(d, fondoOsc) < 5 && p < 1; p += 0.04) d = mezcla(base, blanco, p);
    const ink = c => contr(c, blanco) >= contr(c, [17, 17, 17]) ? '#ffffff' : '#111111';
    return { l: hex(l), d: hex(d), il: ink(l), id: ink(d) };
  }
  function aplicarMarca(n) {
    n = n || {};
    let st = document.getElementById('marca-css');
    if (!st) { st = document.createElement('style'); st.id = 'marca-css'; document.head.appendChild(st); }
    let css = '';
    if (/^#[0-9a-f]{6}$/i.test(n.color_marca || '')) { const c = coloresMarca(n.color_marca); css += ':root{--acc:light-dark(' + c.l + ',' + c.d + ');--acc-ink:light-dark(' + c.il + ',' + c.id + ')}'; }
    const f = FUENTES[n.fuente];
    if (f && f.g) {
      let lk = document.getElementById('marca-font');
      if (!lk) { lk = document.createElement('link'); lk.id = 'marca-font'; lk.rel = 'stylesheet'; document.head.appendChild(lk); }
      lk.href = 'https://fonts.googleapis.com/css2?family=' + f.g + '&display=swap';
      css += "body,input,select,textarea{font-family:'" + f.b + "',system-ui,sans-serif}h1,h2,h3{font-family:'" + f.h + "',Georgia,serif}";
    }
    st.textContent = css;
  }
  window.Store.T = T; window.Store.DIAS = DIAS; 
  function vigencia(n, producto) {
    if (!n || !n.activo_hasta) return null;
    const dias = Math.ceil((new Date(n.activo_hasta) - Date.now()) / 864e5), prueba = n.plan !== 'activo';
    let estado, texto;
    if (n.plan === 'pausado' || dias <= -3) { estado = 'pausa'; texto = 'Tu página está en pausa por vencimiento. Tus datos están guardados y todo se reactiva apenas renueves.'; }
    else if (dias <= 0) { estado = 'gracia'; texto = 'Tu plan venció. Tu página se pausa en ' + (3 + dias) + (3 + dias === 1 ? ' día' : ' días') + ' si no renuevas.'; }
    else if (dias <= 7) { estado = 'pronto'; texto = (prueba ? 'Tu prueba gratis termina' : 'Tu plan vence') + ' en ' + dias + (dias === 1 ? ' día.' : ' días.'); }
    else if (prueba) { estado = 'prueba'; texto = 'Prueba gratis: te quedan ' + dias + ' días.'; }
    else return { estado: 'ok', dias };
    const wa = 'https://wa.me/' + ((C && C.contactoWa) || '573236803369') + '?text=' + encodeURIComponent('Hola, quiero renovar mi ' + producto + ' (' + (n.nombre || '') + ')');
    return { estado, dias, texto, wa };
  }
  window.Store.util = { slugify, num, avatar, logoBarber, aplicarMarca, vigencia, MARCAS, FUENTES };
})();
