import { useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import api from '../services/api'

const DEPOSIT_AMOUNT = 16000
const TRANSFER_ALIAS = 'espacio.fono1'
const MAX_PROOF_BYTES = 2 * 1024 * 1024
const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado']
const EMPTY_FORM = { patientName: '', patientPhone: '', doctorId: '', date: '', time: '', notes: '' }

function minutes(time) {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

function buildDates(schedule) {
  const options = []
  for (let index = 0; index <= 45; index += 1) {
    const date = dayjs().add(index, 'day')
    if (schedule.some((slot) => slot.day === date.day())) {
      options.push({ value: date.format('YYYY-MM-DD'), label: `${DAYS[date.day()]} ${date.format('DD/MM/YYYY')}` })
    }
  }
  return options
}

function buildTimes(slot) {
  if (!slot) return []
  const times = []
  for (let current = minutes(slot.start); current < minutes(slot.end); current += 30) {
    times.push(`${String(Math.floor(current / 60)).padStart(2, '0')}:${String(current % 60).padStart(2, '0')}`)
  }
  return times
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No se pudo leer el comprobante.'))
    reader.onerror = () => reject(new Error('No se pudo leer el comprobante.'))
    reader.readAsDataURL(file)
  })
}

function BookingPage() {
  const [doctors, setDoctors] = useState([])
  const [form, setForm] = useState(EMPTY_FORM)
  const [proof, setProof] = useState('')
  const [proofName, setProofName] = useState('')
  const [occupied, setOccupied] = useState([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [availabilityLoading, setAvailabilityLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const selectedDoctor = doctors.find((doctor) => doctor.id === form.doctorId)
  const dateOptions = useMemo(() => buildDates(selectedDoctor?.schedule || []), [selectedDoctor])
  const slot = selectedDoctor?.schedule?.find((item) => item.day === (form.date ? dayjs(form.date).day() : -1))
  const times = useMemo(() => buildTimes(slot), [slot])
  const availableTimes = times.filter((time) => !occupied.includes(time))

  useEffect(() => {
    async function loadDoctors() {
      try {
        const response = await api.get('/api/doctors')
        setDoctors(response.data)
        if (response.data.length) setForm((current) => ({ ...current, doctorId: response.data[0].id }))
      } catch (requestError) {
        setError(requestError?.response?.data?.message || 'No se pudieron cargar los medicos.')
      } finally {
        setLoading(false)
      }
    }
    loadDoctors()
  }, [])

  useEffect(() => {
    if (!selectedDoctor) return
    const nextDate = dateOptions.some((option) => option.value === form.date) ? form.date : dateOptions[0]?.value || ''
    const nextSlot = selectedDoctor.schedule?.find((item) => item.day === (nextDate ? dayjs(nextDate).day() : -1))
    const nextTimes = buildTimes(nextSlot)
    setForm((current) => ({ ...current, date: nextDate, time: nextTimes.includes(current.time) ? current.time : nextTimes[0] || '' }))
  }, [selectedDoctor, dateOptions, form.date, form.time])

  useEffect(() => {
    if (!form.doctorId || !form.date) {
      setOccupied([])
      return
    }
    let cancelled = false
    async function loadAvailability() {
      setAvailabilityLoading(true)
      try {
        const response = await api.get('/api/appointments/availability', { params: { doctorId: form.doctorId, date: form.date } })
        if (!cancelled) setOccupied(response.data.occupiedTimes || [])
      } catch (requestError) {
        if (!cancelled) setError(requestError?.response?.data?.message || 'No se pudo consultar la disponibilidad.')
      } finally {
        if (!cancelled) setAvailabilityLoading(false)
      }
    }
    loadAvailability()
    return () => { cancelled = true }
  }, [form.doctorId, form.date])

  function handleChange(event) {
    const { name, value } = event.target
    setError('')
    setForm((current) => ({ ...current, [name]: value }))
  }

  async function handleProofChange(event) {
    const file = event.target.files?.[0]
    setProof('')
    setProofName('')
    setError('')
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Adjunta una imagen JPG, PNG o WebP.')
      event.target.value = ''
      return
    }
    if (file.size > MAX_PROOF_BYTES) {
      setError('El comprobante no puede superar los 2 MB.')
      event.target.value = ''
      return
    }
    try {
      setProof(await readFile(file))
      setProofName(file.name)
    } catch (readError) {
      setError(readError.message)
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (!proof) {
      setError('Adjunta el comprobante de la transferencia para solicitar el turno.')
      return
    }
    if (!form.date || form.date < dayjs().format('YYYY-MM-DD')) {
      setError('No se pueden reservar turnos en fechas pasadas.')
      return
    }
    setSending(true)
    try {
      await api.post('/api/appointments', { ...form, paymentProof: proof })
      setSuccess('Solicitud recibida. El turno queda pendiente hasta verificar la seña de $16.000.')
      setForm((current) => ({ ...current, patientName: '', patientPhone: '', notes: '' }))
      setProof('')
      setProofName('')
      setOccupied((current) => [...current, form.time])
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'No se pudo enviar la solicitud. Intentalo nuevamente.')
    } finally {
      setSending(false)
    }
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <div><p className="badge">Sistema Web</p><h1>Reserva de Turnos</h1><p className="subtitle">Completa el formulario y adjunta el comprobante de la seña para solicitar tu turno.</p></div>
      </header>
      <section className="grid-layout single-column">
        <article className="panel">
          <h2>Reservar Turno</h2>
          <div className="doctor-info" style={{ marginBottom: 16 }}>
            <strong>Seña para reservar: $16.000</strong><br />Transferí al alias <strong>{TRANSFER_ALIAS}</strong> y adjuntá el comprobante. El turno queda pendiente hasta verificar el pago.
          </div>
          {loading ? <p className="info">Cargando datos...</p> : (
            <form onSubmit={handleSubmit} className="form-grid">
              <label>Nombre del paciente<input type="text" name="patientName" value={form.patientName} onChange={handleChange} required /></label>
              <label>Celular del paciente<input type="tel" name="patientPhone" value={form.patientPhone} onChange={handleChange} required placeholder="Ej: +54 11 5555 5555" /></label>
              <label>Medico<select name="doctorId" value={form.doctorId} onChange={handleChange} required><option value="" disabled>Seleccionar medico</option>{doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name} - {doctor.specialty}</option>)}</select></label>
              <div className="inline-fields">
                <label>Fecha<select name="date" value={form.date} onChange={handleChange} required disabled={!dateOptions.length}>{dateOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                <label>Hora<select name="time" value={form.time} onChange={handleChange} required disabled={!availableTimes.length || availabilityLoading}>{availableTimes.map((time) => <option key={time} value={time}>{time}</option>)}</select></label>
              </div>
              {!availabilityLoading && times.length > 0 && !availableTimes.length && <p className="info">Ese dia ya no tiene horarios disponibles.</p>}
              <label>Observaciones<textarea name="notes" value={form.notes} onChange={handleChange} rows="3" /></label>
              <label>Comprobante de transferencia (JPG, PNG o WebP; maximo 2 MB)<input key={proofName || 'empty'} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleProofChange} required />{proofName && <span className="info">Archivo: {proofName}</span>}</label>
              <button type="submit" disabled={sending || !availableTimes.length || availabilityLoading}>{sending ? 'Enviando solicitud...' : 'Enviar solicitud y comprobante'}</button>
            </form>
          )}
          {error && <p className="message error">{error}</p>}
          {success && <p className="message success">{success}</p>}
        </article>
      </section>
    </main>
  )
}

export default BookingPage
