import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import dayjs from 'dayjs'
import api from '../services/api'

const ADMIN_TOKEN_KEY = 'adminToken'

function PaymentAdminPage() {
  const [token, setToken] = useState(localStorage.getItem(ADMIN_TOKEN_KEY) || '')
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const authConfig = { headers: { Authorization: `Bearer ${token}` } }

  useEffect(() => {
    function syncToken() { setToken(localStorage.getItem(ADMIN_TOKEN_KEY) || '') }
    window.addEventListener('storage', syncToken)
    window.addEventListener('admin-auth-changed', syncToken)
    return () => {
      window.removeEventListener('storage', syncToken)
      window.removeEventListener('admin-auth-changed', syncToken)
    }
  }, [])

  async function loadAppointments() {
    setLoading(true)
    setError('')
    try {
      const response = await api.get('/api/appointments', authConfig)
      setAppointments(response.data)
    } catch (requestError) {
      if (requestError?.response?.status === 401) {
        localStorage.removeItem(ADMIN_TOKEN_KEY)
        window.dispatchEvent(new Event('admin-auth-changed'))
      }
      setError(requestError?.response?.data?.message || 'No se pudieron cargar las solicitudes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (token) loadAppointments()
  }, [token])

  async function viewProof(id) {
    const proofWindow = window.open('about:blank', '_blank')
    if (!proofWindow) {
      setError('Permite las ventanas emergentes para ver el comprobante.')
      return
    }
    setError('')
    try {
      const response = await api.get(`/api/appointments/${id}/payment-proof`, authConfig)
      proofWindow.location.href = response.data.paymentProof
    } catch (requestError) {
      proofWindow.close()
      setError(requestError?.response?.data?.message || 'No se pudo abrir el comprobante.')
    }
  }

  async function confirmPayment(id) {
    setBusyId(id)
    setError('')
    setSuccess('')
    try {
      await api.put(`/api/appointments/${id}/confirm-payment`, {}, authConfig)
      setAppointments((current) => current.map((appointment) => appointment.id === id ? { ...appointment, paymentStatus: 'confirmed', paymentConfirmedAt: new Date().toISOString() } : appointment))
      setSuccess('Seña confirmada.')
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'No se pudo confirmar la seña.')
    } finally {
      setBusyId('')
    }
  }

  async function cancelAppointment(id) {
    if (!window.confirm('¿Cancelar este turno?')) return
    setBusyId(id)
    setError('')
    try {
      await api.delete(`/api/appointments/${id}`, authConfig)
      setAppointments((current) => current.filter((appointment) => appointment.id !== id))
      setSuccess('Turno cancelado y horario liberado.')
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'No se pudo cancelar el turno.')
    } finally {
      setBusyId('')
    }
  }

  if (!token) return <Navigate to="/admin" replace />

  return (
    <main className="app-shell">
      <header className="hero"><div><p className="badge">Panel Seguro</p><h1>Senias y comprobantes</h1><p className="subtitle">Revisa la transferencia y confirma las solicitudes pendientes.</p></div></header>
      <section className="panel">
        <div className="admin-header-row"><h2>Solicitudes de turnos</h2><button type="button" onClick={loadAppointments}>Actualizar</button></div>
        {loading && <p className="info">Cargando solicitudes...</p>}
        {!loading && appointments.length === 0 && <p className="info">No hay solicitudes cargadas.</p>}
        <ul className="appointment-list">
          {appointments.map((appointment) => {
            const pending = (appointment.paymentStatus || 'confirmed') === 'pending'
            return <li key={appointment.id}>
              <div className="appointment-content">
                <p className="patient">{appointment.patientName}</p>
                <p className="doctor-highlight">{appointment.doctor?.name} ({appointment.doctor?.specialty})</p>
                <p className="meta"><strong>Celular: </strong>{appointment.patientPhone}</p>
                <p className="meta"><strong>Dia y hora: </strong>{dayjs(`${appointment.date}T${appointment.time}`).format('DD/MM/YYYY HH:mm')}</p>
                <p className="meta"><strong>Seña: </strong>$ {Number(appointment.depositAmount || 0).toLocaleString('es-AR')} · {pending ? 'Pendiente' : 'Confirmada'}</p>
                {appointment.notes && <p className="notes">Observaciones: {appointment.notes}</p>}
                {appointment.hasPaymentProof && <button type="button" onClick={() => viewProof(appointment.id)}>Ver comprobante</button>}
              </div>
              <div className="appointment-actions">
                {pending && <button type="button" onClick={() => confirmPayment(appointment.id)} disabled={busyId === appointment.id}>Confirmar seña</button>}
                <button type="button" className="danger" onClick={() => cancelAppointment(appointment.id)} disabled={busyId === appointment.id}>Cancelar turno</button>
              </div>
            </li>
          })}
        </ul>
        {error && <p className="message error">{error}</p>}
        {success && <p className="message success">{success}</p>}
      </section>
    </main>
  )
}

export default PaymentAdminPage
