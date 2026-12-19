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

## Prueba gratis, vigencia y avisos (SQL Editor de Supabase)
Cada negocio nuevo recibe 30 días de prueba (`plan = 'prueba'`). Al vencer hay 3 días de gracia; después la página pública se pausa y la agenda deja de aceptar reservas. El panel del dueño sigue abierto y sus datos se conservan. Una prueba por usuario y producto: borrar y recrear la cuenta no la reinicia.

1. Ejecuta `vigencia.sql` (después del esquema del producto). Es idempotente.
2. Ejecuta `avisos.sql` para programar los correos diarios (9:00 am Colombia): a 7 días, a 2 días, el día del vencimiento y al pausarse.
3. Crea una cuenta en Resend, genera una API key y guárdala **tú mismo** en el SQL Editor (nunca en el chat ni en el sitio):
   `select vault.create_secret('re_xxx', 'resend_key');`
4. Verifica el dominio remitente en Resend (registros DNS) y ajusta `saas_ajustes` (`remitente`, `copia`, `contacto_wa`, `precio`).

Operación (solo desde el SQL Editor; el público no tiene acceso a estas funciones):
- Activar o renovar tras un pago: `select public.saas_activar('agenda', 'slug-del-negocio', 30);` (usa `'catalogo'` para el catálogo).
- Resumen de clientes y días restantes: `select * from public.saas_resumen();`

Pendiente: cobro automático (webhook de Wompi/Mercado Pago que llame a `saas_activar`) y aviso por WhatsApp automático (requiere la API de Meta).

## Cuentas para barberos (equipo)

Cada profesional puede entrar al mismo panel con su propio correo y ver **solo lo suyo** (sus citas, su horario y sus bloqueos); no ve servicios, ajustes, apariencia, suscripción ni a los demás.

1. Ejecuta `equipo.sql` una vez en el SQL Editor de Supabase (después de `schema.sql` y `vigencia.sql`).
2. En **Authentication → Providers → Email** deja activado *Confirm email* (es lo que impide que alguien se haga pasar por un barbero) y permitido el registro.
3. El dueño abre **Equipo → Editar** y escribe el correo del barbero.
4. El barbero abre `panel.html`, pulsa **Soy del equipo: crear mi cuenta**, usa ese mismo correo, confirma el mensaje que le llega y entra.

Un correo = un profesional. Quitar el correo en Equipo le quita el acceso al instante.

## Planes e ingresos

Cada negocio tiene un **nivel** (`esencial`, `negocio`, `pro`) y el panel muestra u oculta funciones según él. Durante los 30 días de prueba el negocio tiene todo (como Pro).

| | Esencial | Negocio | Pro |
|---|---|---|---|
| Reservas, sin cruces, marca, panel | ✓ | ✓ | ✓ |
| Profesionales | hasta 3 | hasta 5 | hasta 15 |
| Cuenta propia por profesional | – | ✓ | ✓ |
| Ingresos (dueño: total y por profesional; cada uno: los suyos) | – | ✓ | ✓ |
| Comisión por profesional y exportar a CSV | – | – | ✓ |

Instalación: ejecuta `planes.sql` en el SQL Editor (después de `schema.sql`, `vigencia.sql` y `equipo.sql`).

Operación (solo tú, desde el SQL Editor; el dueño no puede cambiar su nivel):

```sql
select public.saas_nivel('barberia-x', 'negocio');                 -- cambia el nivel
select public.saas_activar('agenda', 'barberia-x', 30, 'negocio'); -- cobra: suma 30 días y fija el nivel
select * from public.saas_resumen();                               -- incluye la columna nivel
```

Los ingresos son **estimados**: suman el precio (congelado al crear la cita) de las citas marcadas como *Completada*. No incluyen propinas ni descuentos. Si un negocio baja a Esencial, sus profesionales pierden el acceso propio y el dueño deja de ver ingresos, sin borrar datos.
