import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from './api'
import {
  BrainCircuit, FileText, FileUp, Send, LogOut, Trash2,
  LoaderCircle, CheckCircle2, AlertCircle, Plus, Sparkles, Camera, X, Pencil, Menu,
  Copy, Check, UploadCloud, ShieldCheck,
} from 'lucide-react'

const TOKEN_KEY = 'documind_access_token'

function UserAvatar({ user, size = 32 }) {
  const label = (user?.full_name || user?.email || 'U').trim()
  const initial = (label[0] || 'U').toUpperCase()
  if (user?.avatar_url) {
    return (
      <img
        src={user.avatar_url}
        alt={label}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          objectFit: 'cover',
          flexShrink: 0,
        }}
      />
    )
  }
  return (
    <div
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.42)),
        flexShrink: 0,
      }}
    >
      {initial}
    </div>
  )
}

function OtpBoxes({ value, onChange, disabled }) {
  const inputsRef = useRef([])
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '')

  function handleChange(index, raw) {
    const clean = raw.replace(/\D/g, '')
    if (!clean) {
      const next = [...digits]
      next[index] = ''
      onChange(next.join(''))
      return
    }
    const next = [...digits]
    for (let i = 0; i < clean.length && index + i < 6; i++) {
      next[index + i] = clean[i]
    }
    onChange(next.join(''))
    const focusIndex = Math.min(5, index + clean.length)
    inputsRef.current[focusIndex]?.focus()
  }

  function handleKeyDown(index, e) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputsRef.current[index - 1]?.focus()
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputsRef.current[index - 1]?.focus()
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputsRef.current[index + 1]?.focus()
    }
  }

  function handlePaste(e) {
    e.preventDefault()
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
    if (pasted) {
      onChange(pasted)
      inputsRef.current[Math.min(5, pasted.length)]?.focus()
    }
  }

  return (
    <div className="otp-grid" onPaste={handlePaste}>
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={el => (inputsRef.current[i] = el)}
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={digit}
          disabled={disabled}
          onChange={e => handleChange(i, e.target.value)}
          onKeyDown={e => handleKeyDown(i, e)}
          className="otp-box"
          aria-label={`Digit ${i + 1}`}
          required={i === 0}
        />
      ))}
    </div>
  )
}

function AuthScreen({ onAuth }) {
  // modes: 'login' | 'register' | 'verify' | 'forgot' | 'reset'
  const [mode, setMode] = useState('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  function switchMode(nextMode, clearMessages = true) {
    setMode(nextMode)
    if (clearMessages) {
      setError('')
      setInfo('')
    }
  }

  async function submit(e) {
    e.preventDefault()
    if ((mode === 'verify' || mode === 'reset') && otp.length !== 6) {
      setError('Please enter all 6 digits of your verification code.')
      return
    }
    setBusy(true)
    setError('')
    setInfo('')
    try {
      if (mode === 'login') {
        const result = await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        })
        onAuth(result.access_token, result.user)
      } else if (mode === 'register') {
        const result = await api('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, full_name: fullName }),
        })
        setOtp('')
        setInfo(result.message || 'Verification code sent to your email (check Spam if needed).')
        switchMode('verify', false)
      } else if (mode === 'verify') {
        const result = await api('/auth/verify-email', {
          method: 'POST',
          body: JSON.stringify({ email, otp }),
        })
        onAuth(result.access_token, result.user)
      } else if (mode === 'forgot') {
        const result = await api('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        })
        setOtp('')
        setPassword('')
        setInfo(result.message || 'If an account exists, a reset code has been sent.')
        switchMode('reset', false)
      } else if (mode === 'reset') {
        const result = await api('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ email, otp, new_password: password }),
        })
        setOtp('')
        setPassword('')
        setInfo(result.message || 'Password updated. Please sign in.')
        switchMode('login', false)
      }
    } catch (err) {
      setError(err.message)
      if (mode === 'login' && err.message.toLowerCase().includes('not verified')) {
        setInfo('Please enter the verification code sent to your email, or request a new one.')
        switchMode('verify', false)
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleResend() {
    if (!email) {
      setError('Please enter your email address first.')
      return
    }
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const endpoint = mode === 'reset' ? '/auth/forgot-password' : '/auth/resend-otp'
      const result = await api(endpoint, {
        method: 'POST',
        body: JSON.stringify({ email }),
      })
      setInfo(result.message || 'Verification code resent.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const titles = {
    login: 'Welcome back',
    register: 'Create your account',
    verify: 'Verify your email',
    forgot: 'Reset password',
    reset: 'Set new password',
  }

  const subtitles = {
    login: 'Upload a PDF, ask questions, and get answers grounded in your document.',
    register: 'Create an account to start chatting with your documents.',
    verify: `Enter the 6-digit code sent to ${email || 'your email'}.`,
    forgot: 'Enter your registered email to receive a 6-digit reset code.',
    reset: `Enter the 6-digit code sent to ${email} and choose a new password.`,
  }

  const buttonLabels = {
    login: 'Sign in',
    register: 'Create account',
    verify: 'Verify & continue',
    forgot: 'Send reset code',
    reset: 'Update password',
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="brand-mark"><BrainCircuit size={25} /></div>
        <p className="eyebrow">YOUR DOCUMENT INTELLIGENCE</p>
        <h1>{titles[mode]}</h1>
        <p className="muted">{subtitles[mode]}</p>

        <form onSubmit={submit} className="auth-form">
          {mode === 'register' && (
            <label>
              Full name
              <input
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                placeholder="Your name"
                maxLength={120}
                required
              />
            </label>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
              />
            </label>
          )}

          {(mode === 'verify' || mode === 'reset') && (
            <div className="otp-field-group">
              <span className="field-label">6-digit verification code</span>
              <OtpBoxes value={otp} onChange={setOtp} disabled={busy} />
            </div>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'reset') && (
            <label>
              {mode === 'reset' ? 'New password' : 'Password'}
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                minLength={8}
                placeholder="At least 8 characters"
                required
              />
            </label>
          )}

          {mode === 'login' && (
            <div className="forgot-row">
              <button type="button" className="text-link" onClick={() => switchMode('forgot')}>
                Forgot password?
              </button>
            </div>
          )}

          {info && (
            <div className="notice inline-notice">
              <CheckCircle2 size={16} />
              <span>{info}</span>
            </div>
          )}
          {error && (
            <div className="error-line">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <button className="primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={17} /> : null}
            {buttonLabels[mode]}
          </button>
        </form>

        {(mode === 'verify' || mode === 'reset') && (
          <p className="switch-auth" style={{ marginBottom: '6px' }}>
            Didn&apos;t receive the code?{' '}
            <button type="button" disabled={busy} onClick={handleResend}>
              Resend code
            </button>
          </p>
        )}

        <p className="switch-auth">
          {mode === 'login' ? (
            <>
              New to DocuMind?{' '}
              <button type="button" onClick={() => switchMode('register')}>
                Create an account
              </button>
            </>
          ) : (
            <>
              Remember your credentials?{' '}
              <button type="button" onClick={() => switchMode('login')}>
                Back to Sign in
              </button>
            </>
          )}
        </p>
      </div>
    </main>
  )
}

function ProfileModal({ user, token, onClose, onUpdated }) {
  const [fullName, setFullName] = useState(user?.full_name || '')
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const photoInputRef = useRef(null)

  function handleImageSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setErr('Please choose a valid image file.')
      return
    }
    setErr('')
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const maxSide = 256
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        setAvatarUrl(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  }

  async function saveProfile(e) {
    e.preventDefault()
    setSaving(true)
    setErr('')
    try {
      const updated = await api(
        '/auth/profile',
        {
          method: 'PUT',
          body: JSON.stringify({
            full_name: fullName,
            avatar_url: avatarUrl,
          }),
        },
        token
      )
      onUpdated(updated)
      onClose()
    } catch (error) {
      setErr(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="auth-card profile-modal-card" onClick={e => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close profile">
          <X size={18} />
        </button>

        <p className="eyebrow">ACCOUNT PROFILE</p>
        <h2 className="modal-title">Profile Summary</h2>

        <div className="profile-header-row">
          <UserAvatar user={{ ...user, full_name: fullName, avatar_url: avatarUrl }} size={64} />
          <div className="profile-meta">
            <div className="profile-meta-name">{fullName || user?.email?.split('@')[0]}</div>
            <div className="profile-meta-email">{user?.email}</div>
            <div className="profile-photo-actions">
              <button type="button" className="ghost-btn" onClick={() => photoInputRef.current?.click()}>
                <Camera size={13} /> Change photo
              </button>
              {avatarUrl && (
                <button type="button" className="ghost-btn danger" onClick={() => setAvatarUrl('')}>
                  Remove
                </button>
              )}
            </div>
            <input ref={photoInputRef} type="file" accept="image/*" hidden onChange={handleImageSelect} />
          </div>
        </div>

        <form onSubmit={saveProfile} className="auth-form">
          <label>
            Display name
            <input
              type="text"
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              placeholder="Enter your name"
              maxLength={120}
              required
            />
          </label>

          <label>
            <span className="verified-label">
              Email <span className="verified-badge"><ShieldCheck size={12} /> Verified</span>
            </span>
            <input type="email" value={user?.email || ''} disabled style={{ opacity: 0.68 }} />
          </label>

          {err && (
            <div className="error-line">
              <AlertCircle size={16} />
              <span>{err}</span>
            </div>
          )}

          <button className="primary full" disabled={saving}>
            {saving ? <LoaderCircle className="spin" size={17} /> : null}
            Save changes
          </button>
        </form>
      </div>
    </div>
  )
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [documents, setDocuments] = useState([])
  const [selected, setSelected] = useState(null)
  const [messages, setMessages] = useState([])
  const [question, setQuestion] = useState('')
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [copiedId, setCopiedId] = useState(null)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [activeJobId, setActiveJobId] = useState(null)
  const [jobProgress, setJobProgress] = useState(0)
  const [jobStage, setJobStage] = useState('queued')
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const bottomRef = useRef(null)

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
    setProfileOpen(false)
    setMobileMenuOpen(false)
    setDocuments([])
    setSelected(null)
    setMessages([])
    setActiveJobId(null)
    setJobProgress(0)
    setError('')
    setNotice('')
  }, [])

  const loadDocuments = useCallback(async () => {
    if (!token) return
    try {
      setDocuments(await api('/documents', {}, token))
    } catch (err) {
      if (err.message.toLowerCase().includes('token') || err.message.toLowerCase().includes('auth')) logout()
      else setError(err.message)
    }
  }, [token, logout])

  useEffect(() => {
    if (!token) return
    api('/auth/me', {}, token).then(setUser).catch(() => logout())
    loadDocuments()
  }, [token, loadDocuments, logout])

  useEffect(() => {
    if (!token || !activeJobId) return
    let stopped = false
    const poll = async () => {
      try {
        const job = await api(`/jobs/${activeJobId}`, {}, token)
        if (stopped) return
        setJobProgress(job.progress ?? 0)
        setJobStage(job.stage || job.status)
        if (job.status === 'finished' || job.status === 'failed') {
          setActiveJobId(null)
          await loadDocuments()
          if (job.status === 'failed') setError(job.error || 'PDF indexing failed.')
          else setNotice('Your PDF is ready. You can start asking questions.')
        }
      } catch (err) {
        if (!stopped) {
          setActiveJobId(null)
          setError(err.message)
        }
      }
    }
    poll()
    const timer = setInterval(poll, 1500)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [token, activeJobId, loadDocuments])

  useEffect(() => {
    if (!token || !documents.some(d => ['queued', 'processing'].includes(d.status))) return
    const timer = setInterval(loadDocuments, 2500)
    return () => clearInterval(timer)
  }, [token, documents, loadDocuments])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function loadHistory(documentId) {
    try {
      setMessages(await api(`/documents/${documentId}/history?limit=100&offset=0`, {}, token))
    } catch (err) {
      setError(err.message)
    }
  }

  async function selectDocument(doc) {
    setSelected(doc)
    setMobileMenuOpen(false)
    setError('')
    setNotice('')
    if (doc.status === 'completed') await loadHistory(doc.document_id)
    else setMessages([])
  }

  async function uploadFile(file) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Please choose a PDF file.')
      return
    }
    const form = new FormData()
    form.append('file', file)
    setUploading(true)
    setMobileMenuOpen(false)
    setError('')
    setNotice('Uploading PDF…')
    try {
      const result = await api('/documents/upload', { method: 'POST', body: form }, token)
      setNotice('PDF uploaded. Indexing has started in the background.')
      await loadDocuments()
      const newDoc = { document_id: result.document_id, filename: result.filename, status: 'queued', chunk_count: 0 }
      setSelected(newDoc)
      setMessages([])
      setActiveJobId(result.job_id)
      setJobProgress(0)
      setJobStage('queued')
    } catch (err) {
      setError(err.message)
      setNotice('')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragging(false)
    if (uploading) return
    const file = e.dataTransfer.files?.[0]
    if (file) uploadFile(file)
  }

  async function copyAnswer(id, content) {
    if (!content) return
    try {
      await navigator.clipboard.writeText(content)
      setCopiedId(id)
      setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1800)
    } catch {
      setError('Could not copy text to clipboard.')
    }
  }

  async function sendQuestion(e) {
    e?.preventDefault()
    const query = question.trim()
    if (!query || !selected || sending) return
    setQuestion('')
    setSending(true)
    setError('')
    const userMessage = { id: `local-${Date.now()}`, role: 'user', content: query, sources: [] }
    const assistantId = `assistant-${Date.now()}`
    setMessages(prev => [...prev, userMessage, { id: assistantId, role: 'assistant', content: '', sources: [], streaming: true }])
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'}/documents/${selected.document_id}/chat/stream`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.detail || `Request failed (${response.status})`)
      }
      if (!response.body) throw new Error('Streaming response is unavailable in this browser.')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() || ''
        for (const eventText of events) {
          const line = eventText.split('\n').find(item => item.startsWith('data: '))
          if (!line) continue
          const event = JSON.parse(line.slice(6))
          if (event.type === 'token') setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, content: m.content + event.content } : m))
          if (event.type === 'sources') setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, sources: event.sources || [] } : m))
          if (event.type === 'error') throw new Error(event.message)
        }
      }
      setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, streaming: false } : m))
      await loadHistory(selected.document_id)
    } catch (err) {
      setError(err.message)
      setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, content: m.content || 'I could not complete this request.', streaming: false } : m))
    } finally {
      setSending(false)
    }
  }

  async function deleteDocument(doc) {
    if (!window.confirm(`Delete "${doc.filename}" and its indexed content?`)) return
    try {
      await api(`/documents/${doc.document_id}`, { method: 'DELETE' }, token)
      if (selected?.document_id === doc.document_id) {
        setSelected(null)
        setMessages([])
      }
      await loadDocuments()
    } catch (err) {
      setError(err.message)
    }
  }

  if (!token) {
    return (
      <AuthScreen
        onAuth={(access, currentUser) => {
          localStorage.setItem(TOKEN_KEY, access)
          setToken(access)
          setUser(currentUser)
        }}
      />
    )
  }

  const current = documents.find(d => d.document_id === selected?.document_id) || selected
  const displayName = user?.full_name || user?.email?.split('@')[0] || 'Signed in'

  return (
    <div className="app-shell">
      {mobileMenuOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-left">
            <span className="brand-mark small"><BrainCircuit size={20} /></span>
            <span>DocuMind<span className="brand-ai"> AI</span></span>
          </div>
          <button
            type="button"
            className="mobile-close-btn"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={19} />
          </button>
        </div>

        <button className="new-doc" onClick={() => fileRef.current?.click()} disabled={uploading}>
          <Plus size={17} /> New document
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={e => uploadFile(e.target.files?.[0])} />
        <div className="side-label">YOUR LIBRARY <span>{documents.length}</span></div>
        <div className="document-list">
          {documents.map(doc => (
            <div key={doc.document_id} className={`document-item ${selected?.document_id === doc.document_id ? 'active' : ''}`}>
              <button className="document-select" onClick={() => selectDocument(doc)}>
                <FileText size={17} /><span className="document-name">{doc.filename}</span>
              </button>
              <span className={`status-dot ${doc.status}`} title={doc.status} />
              <button className="delete-doc" title="Delete document" onClick={() => deleteDocument(doc)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {!documents.length && <p className="empty-library">Your uploaded PDFs will appear here.</p>}
        </div>
        <div className="sidebar-bottom">
          <div
            className="user-chip"
            onClick={() => {
              setMobileMenuOpen(false)
              setProfileOpen(true)
            }}
            title="Edit profile name & photo"
            style={{ cursor: 'pointer' }}
          >
            <UserAvatar user={user} size={34} />
            <div className="user-chip-info">
              <div className="user-chip-name">{displayName}</div>
              <div className="user-chip-email">{user?.email || ''}</div>
            </div>
            <Pencil size={13} style={{ opacity: 0.65, flexShrink: 0 }} />
          </div>
          <button className="logout" onClick={logout}><LogOut size={16} /> Sign out</button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>
            <div className="topbar-title-wrap">
              <span className="eyebrow">DOCUMENT WORKSPACE</span>
              <h2>{current?.filename || 'Your PDF workspace'}</h2>
            </div>
          </div>
          <div className="topbar-right">
            <span className="secure-label"><span /> <b className="secure-text">Private workspace</b></span>
          </div>
        </header>

        {(notice || error) && (
          <div className={`notice ${error ? 'notice-error' : ''}`}>
            {error ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span>{error || notice}</span>
            <button onClick={() => { setError(''); setNotice('') }}>×</button>
          </div>
        )}

        {!current ? (
          <section
            className={`welcome-area ${dragging ? 'dragging' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <div className="welcome-icon"><Sparkles size={27} /></div>
            <p className="eyebrow">MEET YOUR DOCUMENT ASSISTANT</p>
            <h1>Understand any PDF.<br /><em>Ask anything.</em></h1>
            <p className="welcome-copy">Upload a research paper, report, manual, or book. DocuMind will index it and let you explore its content through conversation.</p>

            <div className="dropzone" onClick={() => fileRef.current?.click()}>
              <UploadCloud size={26} />
              <div className="dropzone-title">{dragging ? 'Drop your PDF here' : 'Drag & drop a PDF here, or browse'}</div>
              <div className="dropzone-sub">Supports searchable PDFs up to 25 MB</div>
              <button type="button" className="primary upload-cta" disabled={uploading}>
                <FileUp size={17} />{uploading ? 'Uploading…' : 'Choose PDF file'}
              </button>
            </div>

            <div className="feature-row">
              <span><CheckCircle2 size={15} /> Source page references</span>
              <span><CheckCircle2 size={15} /> Private documents</span>
              <span><CheckCircle2 size={15} /> AI-powered answers</span>
            </div>
          </section>
        ) : current.status !== 'completed' ? (
          <section className="processing-area">
            <div className="processing-icon"><LoaderCircle className="spin" size={30} /></div>
            <h2>{current.status === 'failed' ? 'Indexing failed' : 'Preparing your document'}</h2>
            <p>{current.status === 'failed' ? (current.error || 'Please upload the PDF again or check the server logs.') : 'Your PDF is being split, embedded, and indexed. You can chat as soon as processing finishes.'}</p>
            <div className="progress-track">
              <span
                className={current.status === 'failed' ? 'failed' : ''}
                style={{ width: current.status === 'failed' ? '100%' : `${Math.max(jobProgress, 5)}%`, animation: activeJobId ? 'none' : undefined }}
              />
            </div>
            <span className={`status-pill ${current.status}`}>
              {activeJobId ? `${jobStage.replaceAll('_', ' ')} · ${jobProgress}%` : current.status}
            </span>
          </section>
        ) : (
          <>
            <section className="chat-area">
              {!messages.length ? (
                <div className="chat-empty">
                  <div className="doc-badge"><FileText size={19} /><span>{current.filename}</span></div>
                  <h2>Your document is ready.</h2>
                  <p>Ask a question about the PDF. Answers include source page references when available.</p>
                  <div className="suggestions">
                    <button onClick={() => setQuestion('Summarize this document in simple language.')}>Summarize this document</button>
                    <button onClick={() => setQuestion('What are the key findings?')}>What are the key findings?</button>
                    <button onClick={() => setQuestion('List the most important concepts.')}>Important concepts</button>
                  </div>
                </div>
              ) : (
                <div className="messages">
                  {messages.map(msg => (
                    <article key={msg.id} className={`message ${msg.role}`}>
                      <div className="message-avatar">
                        {msg.role === 'assistant' ? <BrainCircuit size={17} /> : <UserAvatar user={user} size={28} />}
                      </div>
                      <div className="message-body">
                        <div className="message-header">
                          <div className="message-author">
                            {msg.role === 'assistant' ? 'DocuMind' : displayName}{' '}
                            {msg.streaming && <span className="typing">Thinking…</span>}
                          </div>
                          {msg.role === 'assistant' && !msg.streaming && msg.content && (
                            <button
                              type="button"
                              className="copy-btn"
                              onClick={() => copyAnswer(msg.id, msg.content)}
                              title="Copy response"
                            >
                              {copiedId === msg.id ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
                            </button>
                          )}
                        </div>

                        <div className="message-content">
                          {msg.role === 'assistant' ? (
                            msg.content ? (
                              <div className="markdown-body">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                              </div>
                            ) : (
                              msg.streaming ? <span className="dots">● ● ●</span> : ''
                            )
                          ) : (
                            msg.content
                          )}
                        </div>

                        {msg.sources?.length > 0 && (
                          <div className="sources">
                            <span className="source-title">SOURCES</span>
                            {msg.sources.map((s, i) => (
                              <span
                                className="source-chip"
                                key={`${s.chunk_id || i}-${s.page}`}
                                title={s.snippet || `Page ${s.page}`}
                              >
                                <FileText size={12} /> Page {s.page}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                  <div ref={bottomRef} />
                </div>
              )}
            </section>
            <form className="composer" onSubmit={sendQuestion}>
              <textarea
                value={question}
                onChange={e => setQuestion(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuestion() } }}
                placeholder="Ask anything about this PDF…"
                rows={1}
                disabled={sending}
              />
              <button className="send-button" disabled={!question.trim() || sending} aria-label="Send question">
                {sending ? <LoaderCircle className="spin" size={18} /> : <Send size={18} />}
              </button>
              <div className="composer-hint">AI can make mistakes. Verify important details against the cited pages.</div>
            </form>
          </>
        )}
        <footer className="footer-note">Powered by Gemini · Qdrant retrieval · Your documents stay scoped to your account</footer>
      </main>

      {profileOpen && user && (
        <ProfileModal
          user={user}
          token={token}
          onClose={() => setProfileOpen(false)}
          onUpdated={updated => {
            setUser(updated)
            setNotice('Profile updated.')
          }}
        />
      )}
    </div>
  )
}

export default App