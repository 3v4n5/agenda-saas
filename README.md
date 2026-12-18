# Agenda de citas (SaaS para pymes)

Página pública de reservas + panel de gestión para barberías, salones, consultorios y cualquier negocio que atienda por cita.
HTML/JS estático (GitHub Pages) + Supabase. Sin librerías ni servidor propio.

- `index.html` — el cliente elige servicio, día y hora, deja nombre y celular. Puede cancelar desde el mismo dispositivo.
- `panel.html` — el negocio ve su agenda, confirma/cancela/completa citas, crea citas manuales, edita servicios, horario semanal, bloqueos y datos del negocio.
- `store.js` — capa de datos. Sin `supabaseUrl` en `config.js` corre en **modo demostración** (localStorage).
- `config.js` — URL y clave pública (anon) de Supabase y el `slug` del negocio.
- `schema.sql` — tablas `ag_*`, seguridad por fila (RLS), funciones de disponibilidad y reserva, y bucket de logos.

## Seguridad
- Las horas libres se calculan en el servidor (`ag_horas`) en hora de Colombia.
- Una restricción de exclusión en la base de datos impide dos citas cruzadas aunque dos clientes reserven a la vez.
- El público solo reserva por funciones `SECURITY DEFINER` (`ag_reservar`, `ag_cancelar`); no puede leer citas de nadie.
- Límites antiabuso: máx. 3 citas pendientes por celular y 300 por negocio.
- La clave `anon` es pública por diseño. Nunca pongas la `service_role` en el sitio.

## Puesta en marcha
1. En Supabase → SQL Editor, ejecuta el contenido de `schema.sql`.
2. Authentication → crea el usuario del negocio (correo + contraseña).
3. Rellena `config.js` con la URL y la clave anon del proyecto y el `slug` del negocio.
4. Entra a `panel.html`, inicia sesión y completa «Mi negocio», «Servicios» y «Horario».
5. Comparte el enlace de reservas (pestaña «Mi negocio»).
