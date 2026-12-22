const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 8
const TMP_DATA_FILE = '/tmp/turnos-store.json'
const BUNDLED_DATA_FILE = path.join(process.cwd(), 'server', 'data', 'store.json')
const MAX_REQUEST_BYTES = 3.5 * 1024 * 1024
const MAX_PROOF_BYTES = 2 * 1024 * 1024
const DEPOSIT_AMOUNT = 16000

const defaultDoctors = [
	{ id: 'doc-1', name: 'Dra. Ana Perez', specialty: 'Clinica Medica', office: 'Consultorio 101', schedule: [{ day: 1, start: '09:00', end: '14:00' }, { day: 3, start: '09:00', end: '14:00' }, { day: 5, start: '09:00', end: '14:00' }] },
	{ id: 'doc-2', name: 'Dr. Carlos Gomez', specialty: 'Cardiologia', office: 'Consultorio 202', schedule: [{ day: 2, start: '10:00', end: '17:00' }, { day: 4, start: '10:00', end: '17:00' }] },
	{ id: 'doc-3', name: 'Dra. Sofia Martinez', specialty: 'Pediatria', office: 'Consultorio 303', schedule: [{ day: 1, start: '08:00', end: '13:00' }, { day: 2, start: '08:00', end: '13:00' }, { day: 3, start: '08:00', end: '13:00' }, { day: 4, start: '08:00', end: '13:00' }] },
]

function cloneData(value) { return JSON.parse(JSON.stringify(value)) }
function generateId() {
	if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()
	return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}
function parseDateTime(date, time) { return new Date(`${date}T${time}:00`) }
function isValidTime(value) { return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value) }
function toMinutes(value) { const [hour, minute] = value.split(':').map(Number); return hour * 60 + minute }
function normalizeSchedule(input) {
	if (!Array.isArray(input)) return null
	const normalized = []
	for (const item of input) {
		const day = Number(item?.day), start = `${item?.start || ''}`, end = `${item?.end || ''}`
		if (!Number.isInteger(day) || day < 0 || day > 6 || !isValidTime(start) || !isValidTime(end) || toMinutes(start) >= toMinutes(end)) return null
		normalized.push({ day, start, end })
	}
	return normalized.sort((a, b) => a.day - b.day || toMinutes(a.start) - toMinutes(b.start))
}
function isValidEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) }
function getEnvAdminAccount() {
	const email = `${process.env.ADMIN_EMAIL || ''}`.trim().toLowerCase()
	const username = `${process.env.ADMIN_USER || ''}`.trim()
	const password = `${process.env.ADMIN_PASSWORD || ''}`.trim()
	return email && username && password ? { email, username, password } : null
}
function readPersistedState() {
	for (const candidate of [TMP_DATA_FILE, BUNDLED_DATA_FILE]) {
		if (!fs.existsSync(candidate)) continue
		try {
			const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'))
			return { adminAccount: parsed?.adminAccount || null, doctors: Array.isArray(parsed?.doctors) ? parsed.doctors : cloneData(defaultDoctors), appointments: Array.isArray(parsed?.appointments) ? parsed.appointments : [] }
		} catch (_) { continue }
	}
	return { adminAccount: null, doctors: cloneData(defaultDoctors), appointments: [] }
}
function getState() {
	if (!globalThis.__turnosState) {
		const initial = readPersistedState()
		globalThis.__turnosState = { adminAccount: getEnvAdminAccount() || initial.adminAccount, doctors: initial.doctors, appointments: initial.appointments, adminSessions: new Map() }
	}
	return globalThis.__turnosState
}
function saveState(state) {
	const payload = { adminAccount: getEnvAdminAccount() || state.adminAccount, doctors: state.doctors, appointments: state.appointments, updatedAt: new Date().toISOString() }
	try { fs.writeFileSync(TMP_DATA_FILE, JSON.stringify(payload, null, 2), 'utf8') } catch (_) {}
}
function json(res, status, payload) {
	res.statusCode = status
	res.setHeader('Content-Type', 'application/json; charset=utf-8')
	res.end(JSON.stringify(payload))
}
function parseBody(req) {
	return new Promise((resolve) => {
		if (req.method === 'GET' || req.method === 'DELETE') return resolve({})
		let raw = '', tooLarge = false
		req.on('data', (chunk) => {
			if (tooLarge) return
			raw += chunk
			if (Buffer.byteLength(raw) > MAX_REQUEST_BYTES) { tooLarge = true; raw = '' }
		})
		req.on('end', () => {
			if (tooLarge) return resolve({ __tooLarge: true })
			if (!raw.trim()) return resolve({})
			try { resolve(JSON.parse(raw)) } catch (_) { resolve({ __invalidJson: true }) }
		})
	})
}
function createAdminSession(state) {
	const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS
	const signature = crypto.createHmac('sha256', state.adminAccount.password).update(`${expiresAt}`).digest('base64url')
	const token = `${expiresAt}.${signature}`
	state.adminSessions.set(token, expiresAt)
	return { token, expiresAt }
}
function isValidAdminToken(token, password) {
	const [expiresText, signature, ...extra] = `${token || ''}`.split('.')
	const expiresAt = Number(expiresText)
	if (extra.length || !signature || !Number.isSafeInteger(expiresAt) || expiresAt < Date.now()) return false
	const expected = crypto.createHmac('sha256', password).update(`${expiresAt}`).digest('base64url')
	const actualBytes = Buffer.from(signature), expectedBytes = Buffer.from(expected)
	return actualBytes.length === expectedBytes.length && crypto.timingSafeEqual(actualBytes, expectedBytes)
}
function requireAdminAuth(req, state) {
	const header = req.headers.authorization || ''
	const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null
	if (!token) return { ok: false, status: 401, message: 'No autorizado.' }
	const expiresAt = state.adminSessions.get(token)
	if (expiresAt && expiresAt >= Date.now()) return { ok: true }
	if (expiresAt) state.adminSessions.delete(token)
	if (state.adminAccount && isValidAdminToken(token, state.adminAccount.password)) return { ok: true }
	return { ok: false, status: 401, message: 'Sesion invalida o expirada.' }
}
function findDoctorById(state, id) { return state.doctors.find((doctor) => doctor.id === id) }
function hasConflict(state, doctorId, date, time) { return state.appointments.some((item) => item.doctorId === doctorId && item.date === date && item.time === time) }
function validateProof(value) {
	const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(`${value || ''}`)
	if (!match || match[2].length % 4 !== 0) return { error: 'Adjunta un comprobante JPG, PNG o WebP valido.' }
	const size = Buffer.from(match[2], 'base64').length
	if (size === 0) return { error: 'El comprobante esta vacio.' }
	if (size > MAX_PROOF_BYTES) return { tooLarge: true }
	return { value: `data:image/${match[1]};base64,${match[2]}` }
}

module.exports = async (req, res) => {
	res.setHeader('Access-Control-Allow-Origin', '*')
	res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
	res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
	if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
	const url = new URL(req.url, 'http://localhost'), pathname = url.pathname, state = getState(), body = await parseBody(req)
	if (body.__tooLarge) return json(res, 413, { message: 'El archivo excede el limite permitido de 2 MB.' })
	if (body.__invalidJson) return json(res, 400, { message: 'JSON invalido.' })

	if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true })
	if (req.method === 'GET' && pathname === '/api/doctors') return json(res, 200, state.doctors)
	if (req.method === 'GET' && pathname === '/api/appointments/availability') {
		const doctorId = `${url.searchParams.get('doctorId') || ''}`, date = `${url.searchParams.get('date') || ''}`
		if (!doctorId || !date) return json(res, 400, { message: 'doctorId y date son obligatorios.' })
		if (!findDoctorById(state, doctorId)) return json(res, 404, { message: 'El medico seleccionado no existe.' })
		const occupiedTimes = state.appointments.filter((item) => item.doctorId === doctorId && item.date === date).map((item) => item.time).sort((a, b) => toMinutes(a) - toMinutes(b))
		return json(res, 200, { occupiedTimes })
	}
	if (req.method === 'GET' && pathname === '/api/admin/status') return json(res, 200, { configured: Boolean(state.adminAccount) })
	if (req.method === 'POST' && pathname === '/api/admin/login') {
		if (!state.adminAccount) return json(res, 400, { message: 'Primero debes crear el usuario administrador.' })
		if (body?.username !== state.adminAccount.username || body?.password !== state.adminAccount.password) return json(res, 401, { message: 'Credenciales invalidas.' })
		return json(res, 200, createAdminSession(state))
	}
	if (req.method === 'POST' && pathname === '/api/admin/register') {
		const email = `${body?.email || ''}`.trim().toLowerCase(), username = `${body?.username || ''}`.trim(), password = `${body?.password || ''}`.trim()
		if (getEnvAdminAccount() || state.adminAccount) return json(res, 409, { message: 'El usuario administrador ya fue creado. Usa restablecer acceso.' })
		if (!email || !username || !password) return json(res, 400, { message: 'Email, usuario y contrasena son obligatorios.' })
		if (!isValidEmail(email)) return json(res, 400, { message: 'El email no es valido.' })
		if (username.length < 4) return json(res, 400, { message: 'El usuario debe tener al menos 4 caracteres.' })
		if (password.length < 6) return json(res, 400, { message: 'La contrasena debe tener al menos 6 caracteres.' })
		state.adminAccount = { email, username, password }; saveState(state)
		return json(res, 201, { message: 'Usuario administrador creado correctamente.' })
	}
	if (req.method === 'POST' && pathname === '/api/admin/reset') {
		if (getEnvAdminAccount()) return json(res, 409, { message: 'El acceso se configura con variables de entorno en Vercel.' })
		const email = `${body?.email || ''}`.trim().toLowerCase(), username = `${body?.username || ''}`.trim(), password = `${body?.password || ''}`.trim()
		if (!state.adminAccount) return json(res, 400, { message: 'Primero debes crear el usuario administrador.' })
		if (!email || !username || !password) return json(res, 400, { message: 'Email, usuario y contrasena son obligatorios.' })
		if (email !== state.adminAccount.email) return json(res, 401, { message: 'El email no coincide con el administrador registrado.' })
		if (username.length < 4 || password.length < 6) return json(res, 400, { message: 'Usuario minimo 4 caracteres y contrasena minimo 6.' })
		state.adminAccount = { email: state.adminAccount.email, username, password }; state.adminSessions.clear(); saveState(state)
		return json(res, 200, { message: 'Acceso restablecido correctamente.' })
	}
	if (req.method === 'POST' && pathname === '/api/admin/clear') {
		if (getEnvAdminAccount()) return json(res, 409, { message: 'El acceso se configura con variables de entorno en Vercel.' })
		const email = `${body?.email || ''}`.trim().toLowerCase()
		if (!state.adminAccount) return json(res, 400, { message: 'No hay usuario administrador creado.' })
		if (!email) return json(res, 400, { message: 'El email es obligatorio.' })
		if (email !== state.adminAccount.email) return json(res, 401, { message: 'El email no coincide con el administrador registrado.' })
		state.adminAccount = null; state.adminSessions.clear(); saveState(state)
		return json(res, 200, { message: 'Usuario administrador eliminado correctamente.' })
	}

	if (req.method === 'GET' && pathname === '/api/admin/doctors') {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		return json(res, 200, state.doctors)
	}
	if (req.method === 'POST' && pathname === '/api/admin/doctors') {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const name = `${body?.name || ''}`.trim(), specialty = `${body?.specialty || ''}`.trim(), office = `${body?.office || ''}`.trim()
		if (!name || !specialty || !office) return json(res, 400, { message: 'Nombre, especialidad y consultorio son obligatorios.' })
		const doctor = { id: generateId(), name, specialty, office, schedule: [] }; state.doctors.push(doctor); saveState(state)
		return json(res, 201, doctor)
	}
	if (req.method === 'PUT' && /^\/api\/admin\/doctors\/[^/]+\/schedule$/.test(pathname)) {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const doctor = findDoctorById(state, pathname.split('/')[4]); if (!doctor) return json(res, 404, { message: 'No se encontro el medico.' })
		const normalized = normalizeSchedule(body?.schedule); if (!normalized) return json(res, 400, { message: 'El horario enviado no es valido.' })
		doctor.schedule = normalized; saveState(state); return json(res, 200, doctor)
	}
	if (req.method === 'DELETE' && /^\/api\/admin\/doctors\/[^/]+$/.test(pathname)) {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const id = pathname.split('/')[4], index = state.doctors.findIndex((doctor) => doctor.id === id)
		if (index === -1) return json(res, 404, { message: 'No se encontro el medico.' })
		if (state.appointments.some((item) => item.doctorId === id)) return json(res, 409, { message: 'No se puede borrar el medico porque tiene turnos asociados. Cancela esos turnos primero.' })
		state.doctors.splice(index, 1); saveState(state); res.statusCode = 204; res.end(); return
	}

	if (req.method === 'GET' && pathname === '/api/appointments') {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const response = state.appointments.map(({ paymentProof, ...appointment }) => ({ ...appointment, paymentStatus: appointment.paymentStatus || 'confirmed', hasPaymentProof: Boolean(paymentProof), doctor: findDoctorById(state, appointment.doctorId) })).sort((a, b) => parseDateTime(a.date, a.time) - parseDateTime(b.date, b.time))
		return json(res, 200, response)
	}
	if (req.method === 'GET' && /^\/api\/appointments\/[^/]+\/payment-proof$/.test(pathname)) {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const appointment = state.appointments.find((item) => item.id === pathname.split('/')[3])
		if (!appointment?.paymentProof) return json(res, 404, { message: 'No se encontro el comprobante.' })
		return json(res, 200, { paymentProof: appointment.paymentProof })
	}
	if (req.method === 'POST' && pathname === '/api/appointments') {
		const patientName = `${body?.patientName || ''}`.trim(), patientPhone = `${body?.patientPhone || ''}`.trim(), doctorId = `${body?.doctorId || ''}`.trim(), date = `${body?.date || ''}`.trim(), time = `${body?.time || ''}`.trim(), notes = `${body?.notes || ''}`.trim()
		if (!patientName || !patientPhone || !doctorId || !date || !time) return json(res, 400, { message: 'Faltan campos obligatorios.' })
		const proof = validateProof(body?.paymentProof)
		if (proof.tooLarge) return json(res, 413, { message: 'El comprobante no puede superar los 2 MB.' })
		if (proof.error) return json(res, 400, { message: proof.error })
		if (!/^\+?[0-9\s-]{8,20}$/.test(patientPhone)) return json(res, 400, { message: 'El numero de celular no es valido.' })
		const doctor = findDoctorById(state, doctorId); if (!doctor) return json(res, 404, { message: 'El medico seleccionado no existe.' })
		const appointmentDate = parseDateTime(date, time)
		if (Number.isNaN(appointmentDate.getTime())) return json(res, 400, { message: 'Fecha u hora invalidas.' })
		if (appointmentDate.getTime() < Date.now()) return json(res, 400, { message: 'No se pueden reservar turnos en el pasado.' })
		const workingWindow = doctor.schedule.find((item) => item.day === appointmentDate.getDay())
		if (!workingWindow) return json(res, 400, { message: 'El medico no atiende ese dia.' })
		const requestedMinutes = toMinutes(time)
		if (requestedMinutes < toMinutes(workingWindow.start) || requestedMinutes >= toMinutes(workingWindow.end)) return json(res, 400, { message: 'El horario esta fuera de la jornada configurada para ese medico.' })
		if (hasConflict(state, doctorId, date, time)) return json(res, 409, { message: 'Ese horario ya esta ocupado para el medico seleccionado.' })
		const appointment = { id: generateId(), patientName, patientPhone, doctorId, date, time, notes, paymentStatus: 'pending', depositAmount: DEPOSIT_AMOUNT, transferAlias: 'espacio.fono1', paymentProof: proof.value, createdAt: new Date().toISOString() }
		state.appointments.push(appointment); saveState(state)
		const publicAppointment = { ...appointment }; delete publicAppointment.paymentProof
		return json(res, 201, publicAppointment)
	}
	if (req.method === 'PUT' && /^\/api\/appointments\/[^/]+\/confirm-payment$/.test(pathname)) {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const appointment = state.appointments.find((item) => item.id === pathname.split('/')[3])
		if (!appointment) return json(res, 404, { message: 'No se encontro el turno.' })
		if (!appointment.paymentProof) return json(res, 409, { message: 'No hay comprobante para verificar.' })
		appointment.paymentStatus = 'confirmed'; appointment.paymentConfirmedAt = new Date().toISOString(); saveState(state)
		return json(res, 200, { id: appointment.id, paymentStatus: appointment.paymentStatus, paymentConfirmedAt: appointment.paymentConfirmedAt })
	}
	if (req.method === 'DELETE' && /^\/api\/appointments\/[^/]+$/.test(pathname)) {
		const auth = requireAdminAuth(req, state); if (!auth.ok) return json(res, auth.status, { message: auth.message })
		const index = state.appointments.findIndex((item) => item.id === pathname.split('/')[3])
		if (index === -1) return json(res, 404, { message: 'No se encontro el turno.' })
		state.appointments.splice(index, 1); saveState(state); res.statusCode = 204; res.end(); return
	}
	return json(res, 404, { message: 'Ruta no encontrada.' })
}
