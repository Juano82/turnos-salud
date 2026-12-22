# Sistema de Turnos Medicos (React + Node)

Aplicacion full stack para gestionar turnos medicos.

## Tecnologias

- Frontend: React + Vite
- Backend: Node.js + Express
- Cliente HTTP: Axios
- Manejo de fechas: Day.js

## Estructura

- `client`: aplicacion React
- `server`: API REST para turnos
- `api/[...all].js`: API serverless para Vercel

En desarrollo, `server/data/store.json` guarda administrador, medicos y turnos.
En Vercel, la API usa memoria y `/tmp`; esos datos son temporales y pueden perderse al reiniciar o redesplegar.

## Requisitos

- Node.js 18 o superior

## Instalacion

1. Instalar dependencias del cliente:
   - `cd client`
   - `npm install`
2. Instalar dependencias del servidor:
   - `cd ../server`
   - `npm install`

## Ejecutar en desarrollo

1. Iniciar API:
   - `cd server`
   - `npm run dev`
2. Iniciar frontend:
   - `cd client`
   - `npm run dev`

La app web queda normalmente en `http://localhost:5173`.

## Paginas

- `/reservas`: formulario publico para pedir turnos
- `/admin`: panel privado para gestionar turnos y medicos
- `/admin/pagos`: revision de comprobantes y confirmacion de senias

Al reservar, el cliente transfiere una seña de **$16.000** al alias **espacio.fono1** y adjunta un comprobante JPG, PNG o WebP de hasta 2 MB. El turno queda pendiente y ocupa el horario hasta que un administrador confirme la seña o cancele el turno. Los comprobantes se consultan desde `/admin/pagos`.

En `/admin` tambien se puede:

- Crear medicos
- Asignar dias y horarios de atencion por medico
- Quitar dias de atencion

## Acceso administrador

- El administrador se crea una sola vez desde `/admin`.
- Para crear la cuenta se piden: email, usuario y contrasena.
- Si ya existe una cuenta, no se puede volver a crear: se usa `Restablecer acceso`.
- El restablecimiento exige el email registrado y permite definir nuevo usuario y contrasena.
- Para que el acceso sea estable en Vercel, configura `ADMIN_EMAIL`, `ADMIN_USER` y `ADMIN_PASSWORD` en **Vercel > Settings > Environment Variables** y vuelve a desplegar. No guardes la contrasena en GitHub. Usa una contrasena fuerte.
- Cuando esas variables estan configuradas, el cambio de credenciales se hace modificando las variables en Vercel y desplegando de nuevo; `Restablecer acceso` queda deshabilitado.

Opcionalmente puedes preconfigurar el admin local en `.env` con:

- `ADMIN_EMAIL`
- `ADMIN_USER`
- `ADMIN_PASSWORD`

## Endpoints principales

- `GET /api/health`: estado de la API
- `GET /api/doctors`: lista de medicos
- `GET /api/appointments/availability?doctorId=...&date=YYYY-MM-DD`: horas ya ocupadas
- `GET /api/appointments`: lista de turnos (requiere autenticacion)
- `POST /api/appointments`: crear solicitud (incluye `paymentProof` como data URL)
- `GET /api/appointments/:id/payment-proof`: consultar comprobante (requiere autenticacion)
- `PUT /api/appointments/:id/confirm-payment`: confirmar seña (requiere autenticacion)
- `DELETE /api/appointments/:id`: cancelar turno (requiere autenticacion)

Endpoints admin para medicos:

- `GET /api/admin/doctors`
- `POST /api/admin/doctors`
- `PUT /api/admin/doctors/:id/schedule`

## Campos para crear turno

```json
{
  "patientName": "Juan Perez",
  "patientPhone": "+54 11 5555 5555",
  "doctorId": "doc-1",
  "date": "2026-12-23",
  "time": "10:30",
  "notes": "Control general",
  "paymentProof": "data:image/jpeg;base64,..."
}
```
