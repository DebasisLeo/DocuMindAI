import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from './api'
import {
  BrainCircuit, FileText, FileUp, Send, LogOut, Trash2,
  LoaderCircle, CheckCircle2, AlertCircle, Plus, Sparkles, Camera, X, Pencil, Menu,
  Copy, Check, UploadCloud, ShieldCheck, Mic, MicOff, Volume2, Square, Headphones, Play, Pause,
  PanelRight, Network, CalendarCheck, Scale, EyeOff, Download,
} from 'lucide-react'

const TOKEN_KEY = 'documind_access_token'

const SMART_TOOL_META = {
  mind_map: {
    label: 'Knowledge Mind Map',
    desc: 'Visual concept graph & subtopics',
    icon: Network,
  },
  action_items: {
    label: 'Tasks & Deadlines',
    desc: 'Extract deliverables & calendar (.ics)',
    icon: CalendarCheck,
  },
  devils_advocate: {
    label: "Devil's Advocate",
    desc: 'Challenge claims & weak assumptions',
    icon: Scale,
  },
  blind_spot: {
    label: 'Blind-Spot Detector',
    desc: 'Find missing topics & knowledge gaps',
    icon: EyeOff,
  },
}

function stripMarkdownForSpeech(md) {
  return (md || '')
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .replace(/\[([^\]]+)\]\(.*?\)/g, '$1')
    .replace(/[#>*_~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function downloadIcsCalendar(items) {
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
  const tomorrow = new Date(Date.now() + 86400000)
  const defaultDate = tomorrow.toISOString().slice(0, 10).replace(/-/g, '')

  const events = (items || []).map((item, idx) => {
    const summary = (item.task || 'Document Action Item').replace(/[\r\n]+/g, ' ')
    const desc = `Owner: ${item.owner || 'General'} | Priority: ${item.priority || 'Medium'} | Deadline note: ${item.deadline || 'N/A'} | Page ${item.page || '?'}`
    return [
      'BEGIN:VEVENT',
      `UID:documind-${Date.now()}-${idx}@documind.ai`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${defaultDate}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${desc}`,
      'END:VEVENT',
    ].join('\r\n')
  })

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DocuMind AI//Action Items//EN',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n')

  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'documind-action-items.ics'
  a.click()
  URL.revokeObjectURL(url)
}

function SmartToolModal({ result, onClose, onAskFollowUp, onJumpToPage }) {
  if (!result) return null
  const { tool_id, data } = result
  const meta = SMART_TOOL_META[tool_id] || { label: 'Smart Insight' }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="auth-card smart-modal-card" onClick={e => e.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close modal">
          <X size={18} />
        </button>
        <p className="eyebrow">CONTEXT-AWARE AI WORKSPACE</p>
        <h2 className="modal-title">{meta.label}</h2>

        {tool_id === 'mind_map' && (
          <div className="smart-body">
            <div className="mindmap-center">{data.central_topic}</div>
            <div className="mindmap-grid">
              {(data.branches || []).map((b, idx) => (
                <div className="smart-card-item" key={idx}>
                  <div className="smart-card-top">
                    <strong>{b.title}</strong>
                    {b.page && (
                      <button type="button" className="mini-page-btn" onClick={() => { onClose(); onJumpToPage(b.page) }}>
                        Page {b.page}
                      </button>
                    )}
                  </div>
                  <p className="smart-card-desc">{b.summary}</p>
                  <div className="subtopic-pills">
                    {(b.subtopics || []).map((st, sIdx) => (
                      <button
                        type="button"
                        key={sIdx}
                        className="subtopic-pill"
                        onClick={() => { onClose(); onAskFollowUp(`Explain "${st}" under ${b.title} in detail.`) }}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tool_id === 'action_items' && (
          <div className="smart-body">
            <div className="smart-toolbar">
              <span className="muted-small">{(data.items || []).length} actionable items extracted</span>
              {(data.items || []).length > 0 && (
                <button type="button" className="ghost-btn" onClick={() => downloadIcsCalendar(data.items)}>
                  <Download size={13} /> Export Calendar (.ics)
                </button>
              )}
            </div>
            <div className="smart-list">
              {(data.items || []).map((item, idx) => (
                <div className="smart-card-item" key={idx}>
                  <div className="smart-card-top">
                    <span className={`priority-tag ${(item.priority || 'medium').toLowerCase()}`}>{item.priority || 'Medium'}</span>
                    <span className="deadline-tag">{item.deadline || 'No fixed date'}</span>
                    {item.page && (
                      <button type="button" className="mini-page-btn" onClick={() => { onClose(); onJumpToPage(item.page) }}>
                        Page {item.page}
                      </button>
                    )}
                  </div>
                  <div className="smart-task-title">{item.task}</div>
                  <div className="muted-small">Owner: {item.owner || 'General'}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tool_id === 'devils_advocate' && (
          <div className="smart-body">
            {data.overall_verdict && <div className="verdict-box">{data.overall_verdict}</div>}
            <div className="smart-list">
              {(data.challenges || []).map((c, idx) => (
                <div className="smart-card-item" key={idx}>
                  <div className="smart-card-top">
                    <strong>Claim: {c.claim}</strong>
                    {c.page && (
                      <button type="button" className="mini-page-btn" onClick={() => { onClose(); onJumpToPage(c.page) }}>
                        Page {c.page}
                      </button>
                    )}
                  </div>
                  <p className="smart-card-desc">{c.critique}</p>
                  {c.question_to_ask && (
                    <button
                      type="button"
                      className="subtopic-pill"
                      onClick={() => { onClose(); onAskFollowUp(c.question_to_ask) }}
                    >
                      Ask AI: {c.question_to_ask}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tool_id === 'blind_spot' && (
          <div className="smart-body">
            {data.coverage_summary && <div className="verdict-box">{data.coverage_summary}</div>}
            <div className="smart-list">
              {(data.gaps || []).map((g, idx) => (
                <div className="smart-card-item" key={idx}>
                  <strong>Missing: {g.missing_topic}</strong>
                  <p className="smart-card-desc">{g.why_it_matters}</p>
                  {g.suggested_question && (
                    <button
                      type="button"
                      className="subtopic-pill"
                      onClick={() => { onClose(); onAskFollowUp(g.suggested_question) }}
                    >
                      Investigate: {g.suggested_question}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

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
  // অ্যাপ ওপেন হলে প্রথমেই Register ইন্টারফেস দেখাবে
  const [mode, setMode] = useState('register')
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
      const msg = err.message || ''
      if (mode === 'login' && msg.toLowerCase().includes('not verified')) {
        setError('')
        setInfo('Please verify your email first with the 6-digit code sent to your inbox.')
        switchMode('verify', false)
      } else if (mode === 'login' && msg.toLowerCase().includes('incorrect email or password')) {
        // লগইন ব্যর্থ হলে বা অ্যাকাউন্ট না থাকলে রেজিস্টার ইন্টারফেসে নিয়ে যাবে
        setError('')
        setInfo('No account found or invalid login. Please register an account first to continue.')
        switchMode('register', false)
      } else {
        setError(msg)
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
    login: 'Sign in if you already have a registered account.',
    register: 'Please register an account first to upload PDFs and use DocuMind AI.',
    verify: `Enter the 6-digit code sent to ${email || 'your email'}.`,
    forgot: 'Enter your registered email to receive a 6-digit reset code.',
    reset: `Enter the 6-digit code sent to ${email} and choose a new password.`,
  }

  const buttonLabels = {
    login: 'Sign in',
    register: 'Register & Continue',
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
              Don&apos;t have an account?{' '}
              <button type="button" onClick={() => switchMode('register')}>
                Register first
              </button>
            </>
          ) : mode === 'register' ? (
            <>
              Already registered?{' '}
              <button type="button" onClick={() => switchMode('login')}>
                Sign in
              </button>
            </>
          ) : (
            <>
              Need a new account?{' '}
              <button type="button" onClick={() => switchMode('register')}>
                Go to Register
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
  const [activeDocIds, setActiveDocIds] = useState([])
  const [messages, setMessages] = useState([])
  const [question, setQuestion] = useState('')
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [copiedId, setCopiedId] = useState(null)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  // Voice Input & TTS
  const [listening, setListening] = useState(false)
  const [speakingMsgId, setSpeakingMsgId] = useState(null)
  const mediaRecorderRef = useRef(null)
  const audioChunksRef = useRef([])

  // Podcast Audio Overview
  const [podcastLoading, setPodcastLoading] = useState(false)
  const [podcastDialogue, setPodcastDialogue] = useState([])
  const [podcastOpen, setPodcastOpen] = useState(false)
  const [podcastPlaying, setPodcastPlaying] = useState(false)
  const [podcastTurnIndex, setPodcastTurnIndex] = useState(0)
  const podcastActiveRef = useRef(false)

  // Split-Screen PDF Viewer
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerDocId, setViewerDocId] = useState(null)
  const [viewerPage, setViewerPage] = useState(1)
  const [viewerBlobUrl, setViewerBlobUrl] = useState('')
  const [viewerLoading, setViewerLoading] = useState(false)

  // Context-Aware Smart Tools
  const [docCategory, setDocCategory] = useState('')
  const [recommendedTools, setRecommendedTools] = useState([])
  const [runningToolId, setRunningToolId] = useState(null)
  const [smartToolResult, setSmartToolResult] = useState(null)

  const fileRef = useRef(null)
  const bottomRef = useRef(null)

  const stopAllSpeech = useCallback(() => {
    podcastActiveRef.current = false
    setPodcastPlaying(false)
    setSpeakingMsgId(null)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  }, [])

  const logout = useCallback(() => {
    stopAllSpeech()
    localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
    setProfileOpen(false)
    setMobileMenuOpen(false)
    setDocuments([])
    setActiveDocIds([])
    setMessages([])
    setPodcastOpen(false)
    setPodcastDialogue([])
    setViewerOpen(false)
    setViewerBlobUrl(prev => {
      if (prev) URL.revokeObjectURL(prev)
      return ''
    })
    setViewerDocId(null)
    setRecommendedTools([])
    setSmartToolResult(null)
    setError('')
    setNotice('')
  }, [stopAllSpeech])

  const loadDocuments = useCallback(async () => {
    if (!token) return
    try {
      const list = await api('/documents', {}, token)
      setDocuments(list)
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
    if (!token || !documents.some(d => ['queued', 'processing'].includes(d.status))) return
    const timer = setInterval(loadDocuments, 2200)
    return () => clearInterval(timer)
  }, [token, documents, loadDocuments])

  // Auto-detect context-appropriate Smart Tools whenever active ready documents change
  const activeReadyKey = documents
    .filter(d => activeDocIds.includes(d.document_id) && d.status === 'completed')
    .map(d => d.document_id)
    .sort()
    .join(',')

  useEffect(() => {
    if (!token || !activeReadyKey) {
      setRecommendedTools([])
      setDocCategory('')
      return
    }
    const ids = activeReadyKey.split(',')
    let cancelled = false
    api('/documents/smart-tools/detect', {
      method: 'POST',
      body: JSON.stringify({ document_ids: ids }),
    }, token)
      .then(res => {
        if (!cancelled) {
          setDocCategory(res.doc_type || '')
          setRecommendedTools(res.recommended_tools || [])
        }
      })
      .catch(() => {
        if (!cancelled) setRecommendedTools(['mind_map', 'blind_spot'])
      })
    return () => { cancelled = true }
  }, [token, activeReadyKey])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => () => stopAllSpeech(), [stopAllSpeech])

  const openPdfAtPage = useCallback(async (docId, page = 1) => {
    const targetDocId = docId || activeDocIds[0]
    if (!targetDocId) return
    setViewerOpen(true)
    setViewerPage(Number(page) || 1)

    if (viewerDocId === targetDocId && viewerBlobUrl) {
      return
    }

    setViewerLoading(true)
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
      const res = await fetch(`${baseUrl}/documents/${targetDocId}/file`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.detail || 'Could not load PDF preview.')
      }
      const blob = await res.blob()
      const nextUrl = URL.createObjectURL(blob)
      setViewerBlobUrl(prev => {
        if (prev) URL.revokeObjectURL(prev)
        return nextUrl
      })
      setViewerDocId(targetDocId)
    } catch (err) {
      setError(err.message)
      setViewerOpen(false)
    } finally {
      setViewerLoading(false)
    }
  }, [activeDocIds, token, viewerBlobUrl, viewerDocId])

  async function handleRunSmartTool(toolId) {
    if (!activeDocIds.length || runningToolId) return
    setRunningToolId(toolId)
    setError('')
    try {
      const res = await api('/documents/smart-tools/run', {
        method: 'POST',
        body: JSON.stringify({ document_ids: activeDocIds, tool_id: toolId }),
      }, token)
      setSmartToolResult(res)
    } catch (err) {
      setError(err.message)
    } finally {
      setRunningToolId(null)
    }
  }

  async function loadHistory(documentId) {
    try {
      setMessages(await api(`/documents/${documentId}/history?limit=100&offset=0`, {}, token))
    } catch (err) {
      setError(err.message)
    }
  }

  async function selectSingleDocument(doc) {
    stopAllSpeech()
    setPodcastOpen(false)
    setPodcastDialogue([])
    setViewerOpen(false)
    setViewerDocId(null)
    setSmartToolResult(null)
    setActiveDocIds([doc.document_id])
    setMobileMenuOpen(false)
    setError('')
    setNotice('')
    if (doc.status === 'completed') await loadHistory(doc.document_id)
    else setMessages([])
  }

  function toggleDocumentInChat(docId, e) {
    e.stopPropagation()
    stopAllSpeech()
    setPodcastOpen(false)
    setPodcastDialogue([])
    setSmartToolResult(null)
    setActiveDocIds(prev => (prev.includes(docId) ? prev.filter(id => id !== docId) : [...prev, docId]))
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => f.name.toLowerCase().endsWith('.pdf'))
    if (!files.length) {
      setError('Please choose one or more valid PDF files.')
      return
    }

    stopAllSpeech()
    setPodcastOpen(false)
    setPodcastDialogue([])
    setViewerOpen(false)
    setViewerDocId(null)
    setSmartToolResult(null)
    setUploading(true)
    setMobileMenuOpen(false)
    setError('')
    const newIds = []

    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      setNotice(
        files.length === 1
          ? `Uploading ${file.name}…`
          : `Uploading (${i + 1}/${files.length}): ${file.name}…`
      )
      try {
        const form = new FormData()
        form.append('file', file)
        const result = await api('/documents/upload', { method: 'POST', body: form }, token)
        newIds.push(result.document_id)
      } catch (err) {
        setError(`Failed on "${file.name}": ${err.message}`)
      }
    }

    await loadDocuments()
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''

    if (newIds.length > 0) {
      setActiveDocIds(newIds)
      setMessages([])
      setNotice(
        newIds.length === 1
          ? 'PDF uploaded. Indexing (with automatic OCR for scanned pages)…'
          : `${newIds.length} PDFs uploaded together. Indexing in background…`
      )
    } else {
      setNotice('')
    }
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragging(false)
    if (uploading) return
    if (e.dataTransfer.files?.length) {
      uploadFiles(e.dataTransfer.files)
    }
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

  async function toggleVoiceInput() {
    if (listening) {
      mediaRecorderRef.current?.stop()
      setListening(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone access is not supported in this browser.')
      return
    }
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      audioChunksRef.current = []

      recorder.ondataavailable = e => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data)
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop())
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        if (!blob.size) return

        setNotice('Transcribing voice…')
        try {
          const form = new FormData()
          form.append('file', blob, 'voice.webm')
          const res = await api('/audio/transcribe', { method: 'POST', body: form }, token)
          if (res.text) {
            setQuestion(prev => (prev.trim() ? `${prev.trim()} ${res.text}` : res.text))
          }
          setNotice('')
        } catch (err) {
          setNotice('')
          setError(err.message)
        }
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setListening(true)
    } catch {
      setError('Microphone permission denied or no microphone found.')
    }
  }

  function toggleSpeakMessage(msg) {
    if (!('speechSynthesis' in window)) {
      setError('Text-to-speech is not supported in this browser.')
      return
    }
    if (speakingMsgId === msg.id) {
      stopAllSpeech()
      return
    }
    stopAllSpeech()
    const cleanText = stripMarkdownForSpeech(msg.content)
    if (!cleanText) return

    const utterance = new SpeechSynthesisUtterance(cleanText)
    utterance.rate = 1.02
    utterance.onend = () => setSpeakingMsgId(null)
    utterance.onerror = () => setSpeakingMsgId(null)
    setSpeakingMsgId(msg.id)
    window.speechSynthesis.speak(utterance)
  }

  const playPodcastFrom = useCallback((dialogue, startIndex) => {
    if (!('speechSynthesis' in window)) {
      setError('Audio playback is not supported in this browser.')
      return
    }
    window.speechSynthesis.cancel()
    if (startIndex >= dialogue.length) {
      podcastActiveRef.current = false
      setPodcastPlaying(false)
      setPodcastTurnIndex(0)
      return
    }

    podcastActiveRef.current = true
    setPodcastPlaying(true)
    setPodcastTurnIndex(startIndex)

    const voices = window.speechSynthesis.getVoices()
    const enVoices = voices.filter(v => v.lang.toLowerCase().startsWith('en'))
    const voiceAlex = enVoices[0] || voices[0] || null
    const voiceMaya = enVoices[1] || enVoices[0] || voices[0] || null

    const turn = dialogue[startIndex]
    const utterance = new SpeechSynthesisUtterance(turn.text)
    if (turn.speaker === 'Maya') {
      if (voiceMaya) utterance.voice = voiceMaya
      utterance.pitch = 1.12
      utterance.rate = 1.04
    } else {
      if (voiceAlex) utterance.voice = voiceAlex
      utterance.pitch = 0.94
      utterance.rate = 1.0
    }

    utterance.onend = () => {
      if (podcastActiveRef.current) {
        playPodcastFrom(dialogue, startIndex + 1)
      }
    }
    utterance.onerror = () => {
      podcastActiveRef.current = false
      setPodcastPlaying(false)
    }
    window.speechSynthesis.speak(utterance)
  }, [])

  async function handleGeneratePodcast() {
    if (!activeDocIds.length || podcastLoading) return
    stopAllSpeech()
    setPodcastLoading(true)
    setError('')
    try {
      const res = await api(
        '/documents/podcast',
        {
          method: 'POST',
          body: JSON.stringify({ document_ids: activeDocIds }),
        },
        token
      )
      const dialogue = res.dialogue || []
      setPodcastDialogue(dialogue)
      setPodcastOpen(true)
      setPodcastTurnIndex(0)
      if (dialogue.length) {
        playPodcastFrom(dialogue, 0)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setPodcastLoading(false)
    }
  }

  function togglePodcastPlayPause() {
    if (podcastPlaying) {
      podcastActiveRef.current = false
      setPodcastPlaying(false)
      window.speechSynthesis?.cancel()
    } else if (podcastDialogue.length) {
      playPodcastFrom(podcastDialogue, podcastTurnIndex)
    }
  }

  async function sendQuestion(e, overrideQuery = null) {
    e?.preventDefault()
    const query = (overrideQuery !== null ? overrideQuery : question).trim()
    if (!query || !activeDocIds.length || sending) return
    if (listening) {
      mediaRecorderRef.current?.stop()
      setListening(false)
    }
    setQuestion('')
    setSending(true)
    setError('')

    const userMessage = { id: `local-${Date.now()}`, role: 'user', content: query, sources: [] }
    const assistantId = `assistant-${Date.now()}`
    setMessages(prev => [...prev, userMessage, { id: assistantId, role: 'assistant', content: '', sources: [], streaming: true }])

    const isMulti = activeDocIds.length > 1
    const baseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
    const url = isMulti
      ? `${baseUrl}/documents/chat-multi/stream`
      : `${baseUrl}/documents/${activeDocIds[0]}/chat/stream`

    const bodyPayload = isMulti
      ? { query, document_ids: activeDocIds }
      : { query }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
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
      await loadHistory(activeDocIds[0])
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
      setActiveDocIds(prev => prev.filter(id => id !== doc.document_id))
      if (viewerDocId === doc.document_id) {
        setViewerOpen(false)
        setViewerDocId(null)
      }
      if (activeDocIds.length === 1 && activeDocIds[0] === doc.document_id) {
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

  const activeDocs = documents.filter(d => activeDocIds.includes(d.document_id))
  const hasSelection = activeDocIds.length > 0
  const allReady = activeDocs.length > 0 && activeDocs.every(d => d.status === 'completed')
  const anyFailed = activeDocs.some(d => d.status === 'failed')
  const failedDoc = activeDocs.find(d => d.status === 'failed')
  const completedCount = activeDocs.filter(d => d.status === 'completed').length

  const workspaceTitle = !hasSelection
    ? 'Your PDF workspace'
    : activeDocs.length === 1
    ? activeDocs[0].filename
    : `${activeDocs.length} PDFs selected (${activeDocs[0]?.filename || ''} + ${activeDocs.length - 1} more)`

  const displayName = user?.full_name || user?.email?.split('@')[0] || 'Signed in'
  const activeTurn = podcastDialogue[podcastTurnIndex]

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
          <Plus size={17} /> Upload PDFs
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={e => uploadFiles(e.target.files)}
        />

        <div className="side-label">
          YOUR LIBRARY <span>{activeDocIds.length > 1 ? `${activeDocIds.length} active · ` : ''}{documents.length}</span>
        </div>

        <div className="document-list">
          {documents.map(doc => {
            const isChecked = activeDocIds.includes(doc.document_id)
            return (
              <div key={doc.document_id} className={`document-item ${isChecked ? 'active' : ''}`}>
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={e => toggleDocumentInChat(doc.document_id, e)}
                  title="Include/exclude this PDF in current chat"
                  style={{ accentColor: '#8b6ce0', cursor: 'pointer', flexShrink: 0 }}
                />
                <button className="document-select" onClick={() => selectSingleDocument(doc)}>
                  <FileText size={16} /><span className="document-name">{doc.filename}</span>
                </button>
                <span className={`status-dot ${doc.status}`} title={doc.status} />
                <button className="delete-doc" title="Delete document" onClick={() => deleteDocument(doc)}>
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
          {!documents.length && <p className="empty-library">Upload one or multiple PDFs (including scanned PDFs) to start chatting.</p>}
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
              <span className="eyebrow">
                {docCategory
                  ? `${docCategory.toUpperCase()}${activeDocs.length > 1 ? ` · ${activeDocs.length} FILES` : ''}`
                  : activeDocs.length > 1
                  ? `MULTI-PDF WORKSPACE · ${activeDocs.length} FILES`
                  : 'DOCUMENT WORKSPACE'}
              </span>
              <h2>{workspaceTitle}</h2>
            </div>
          </div>
          <div className="topbar-right">
            {allReady && (
              <>
                <button
                  type="button"
                  className={`podcast-trigger-btn ${viewerOpen ? 'active' : ''}`}
                  onClick={() => (viewerOpen ? setViewerOpen(false) : openPdfAtPage(activeDocIds[0], 1))}
                  title="Toggle Split-Screen PDF Viewer"
                >
                  <PanelRight size={15} />
                  <span>{viewerOpen ? 'Hide PDF' : 'View PDF'}</span>
                </button>
                <button
                  type="button"
                  className="podcast-trigger-btn"
                  onClick={handleGeneratePodcast}
                  disabled={podcastLoading}
                  title="Listen to a 2-minute AI podcast overview"
                >
                  {podcastLoading ? <LoaderCircle className="spin" size={15} /> : <Headphones size={15} />}
                  <span>{podcastLoading ? 'Generating…' : 'Audio Overview'}</span>
                </button>
              </>
            )}
            <span className="secure-label"><span /> <b className="secure-text">Private workspace</b></span>
          </div>
        </header>

        {allReady && recommendedTools.length > 0 && (
          <div className="smart-tools-strip">
            <span className="smart-strip-label"><Sparkles size={13} /> SMART TOOLS</span>
            {recommendedTools.map(toolId => {
              const meta = SMART_TOOL_META[toolId]
              if (!meta) return null
              const Icon = meta.icon
              const isBusy = runningToolId === toolId
              return (
                <button
                  key={toolId}
                  type="button"
                  className="smart-tool-chip"
                  disabled={Boolean(runningToolId)}
                  onClick={() => handleRunSmartTool(toolId)}
                  title={meta.desc}
                >
                  {isBusy ? <LoaderCircle className="spin" size={13} /> : <Icon size={13} />}
                  <span>{meta.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {podcastOpen && podcastDialogue.length > 0 && (
          <div className="podcast-bar">
            <button
              type="button"
              className="podcast-play-btn"
              onClick={togglePodcastPlayPause}
              aria-label={podcastPlaying ? 'Pause podcast' : 'Play podcast'}
            >
              {podcastPlaying ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <div className="podcast-info">
              <div className="podcast-meta">
                <span className="podcast-badge">AI AUDIO PODCAST</span>
                <span className="podcast-speaker">{activeTurn?.speaker || 'Alex'}</span>
                <span className="podcast-step">
                  {podcastTurnIndex + 1} / {podcastDialogue.length}
                </span>
              </div>
              <div className="podcast-caption">{activeTurn?.text}</div>
            </div>
            <button
              type="button"
              className="podcast-close-btn"
              onClick={() => {
                stopAllSpeech()
                setPodcastOpen(false)
              }}
              aria-label="Close audio player"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {(notice || error) && (
          <div className={`notice ${error ? 'notice-error' : ''}`}>
            {error ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span>{error || notice}</span>
            <button onClick={() => { setError(''); setNotice('') }}>×</button>
          </div>
        )}

        {!hasSelection ? (
          <section
            className={`welcome-area ${dragging ? 'dragging' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <div className="welcome-icon"><Sparkles size={27} /></div>
            <p className="eyebrow">HYBRID RAG · VISION OCR · CONTEXT-AWARE AI</p>
            <h1>Upload any PDF.<br /><em>Ask anything together.</em></h1>
            <p className="welcome-copy">Select or drop multiple digital or scanned PDFs at once. DocuMind runs Hybrid Search, auto-detects relevant smart tools, and opens side-by-side citations.</p>

            <div className="dropzone" onClick={() => fileRef.current?.click()}>
              <UploadCloud size={26} />
              <div className="dropzone-title">{dragging ? 'Drop your PDFs here' : 'Drag & drop multiple PDFs here, or browse'}</div>
              <div className="dropzone-sub">Supports multi-PDF &amp; scanned image PDFs (up to 25 MB each)</div>
              <button type="button" className="primary upload-cta" disabled={uploading}>
                <FileUp size={17} />{uploading ? 'Uploading…' : 'Choose PDF files'}
              </button>
            </div>

            <div className="feature-row">
              <span><CheckCircle2 size={15} /> Hybrid Search + Reranking</span>
              <span><CheckCircle2 size={15} /> Context-Aware Smart Tools</span>
              <span><CheckCircle2 size={15} /> Split-Screen PDF Citations</span>
            </div>
          </section>
        ) : !allReady ? (
          <section className="processing-area">
            <div className="processing-icon"><LoaderCircle className="spin" size={30} /></div>
            <h2>{anyFailed ? 'Indexing failed' : `Preparing ${activeDocs.length} document${activeDocs.length > 1 ? 's' : ''}`}</h2>
            <p>
              {anyFailed
                ? (failedDoc?.error || 'One of the PDFs failed to index. Delete the failed file or re-upload.')
                : `Indexed ${completedCount} of ${activeDocs.length} PDFs (running OCR automatically if scanned). You can chat as soon as processing finishes.`}
            </p>
            <div className="progress-track">
              <span
                className={anyFailed ? 'failed' : ''}
                style={{
                  width: anyFailed ? '100%' : `${Math.max(15, Math.round((completedCount / Math.max(1, activeDocs.length)) * 100))}%`,
                }}
              />
            </div>
            <span className={`status-pill ${anyFailed ? 'failed' : 'processing'}`}>
              {anyFailed ? 'failed' : `${completedCount} / ${activeDocs.length} ready`}
            </span>
          </section>
        ) : (
          <div className={`workspace-split ${viewerOpen ? 'with-viewer' : ''}`}>
            <div className="chat-column">
              <section className="chat-area">
                {!messages.length ? (
                  <div className="chat-empty">
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center' }}>
                      {activeDocs.map(d => (
                        <button
                          type="button"
                          className="doc-badge clickable"
                          key={d.document_id}
                          onClick={() => openPdfAtPage(d.document_id, 1)}
                          title="Click to preview PDF"
                        >
                          <FileText size={15} /><span>{d.filename}</span>
                        </button>
                      ))}
                    </div>
                    <h2>{activeDocs.length > 1 ? `All ${activeDocs.length} documents are ready.` : 'Your document is ready.'}</h2>
                    <p>
                      Ask by typing or voice, use the Smart Tools bar above for visual analysis, or click any cited page chip to verify in the PDF viewer.
                    </p>
                    <div className="suggestions">
                      <button onClick={() => setQuestion(activeDocs.length > 1 ? 'Summarize and compare the key points across all uploaded PDFs.' : 'Summarize this document in simple language.')}>
                        {activeDocs.length > 1 ? 'Summarize & compare all PDFs' : 'Summarize this document'}
                      </button>
                      <button onClick={() => setQuestion('What are the most important findings across these documents?')}>
                        Key findings
                      </button>
                      <button onClick={() => setQuestion('List the main concepts and which document covers each.')}>
                        Concepts by document
                      </button>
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
                              <div className="message-actions">
                                <button
                                  type="button"
                                  className={`copy-btn ${speakingMsgId === msg.id ? 'speaking' : ''}`}
                                  onClick={() => toggleSpeakMessage(msg)}
                                  title={speakingMsgId === msg.id ? 'Stop reading' : 'Listen to response'}
                                >
                                  {speakingMsgId === msg.id ? <><Square size={12} /> Stop</> : <><Volume2 size={13} /> Listen</>}
                                </button>
                                <button
                                  type="button"
                                  className="copy-btn"
                                  onClick={() => copyAnswer(msg.id, msg.content)}
                                  title="Copy response"
                                >
                                  {copiedId === msg.id ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
                                </button>
                              </div>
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
                              {msg.sources.map((s, i) => {
                                const matchedDoc = activeDocs.find(d => d.filename === s.filename) || activeDocs[0]
                                const targetId = s.document_id || matchedDoc?.document_id
                                return (
                                  <button
                                    type="button"
                                    className="source-chip clickable"
                                    key={`${s.chunk_id || i}-${s.filename || ''}-${s.page}`}
                                    onClick={() => openPdfAtPage(targetId, s.page)}
                                    title={`Jump to ${s.filename || 'PDF'} · Page ${s.page}`}
                                  >
                                    <FileText size={12} /> {activeDocs.length > 1 && s.filename ? `${s.filename} · ` : ''}Page {s.page}
                                  </button>
                                )
                              })}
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
                  placeholder={listening ? 'Recording voice… click mic to transcribe' : activeDocs.length > 1 ? `Ask anything across all ${activeDocs.length} PDFs…` : 'Ask anything about this PDF…'}
                  rows={1}
                  disabled={sending}
                />
                <button
                  type="button"
                  className={`mic-button ${listening ? 'recording' : ''}`}
                  onClick={toggleVoiceInput}
                  disabled={sending}
                  title={listening ? 'Stop recording & transcribe' : 'Ask with voice'}
                  aria-label="Voice input"
                >
                  {listening ? <MicOff size={17} /> : <Mic size={17} />}
                </button>
                <button className="send-button" disabled={!question.trim() || sending} aria-label="Send question">
                  {sending ? <LoaderCircle className="spin" size={18} /> : <Send size={18} />}
                </button>
                <div className="composer-hint">AI can make mistakes. Click any source badge to verify in the PDF viewer.</div>
              </form>
            </div>

            {viewerOpen && (
              <aside className="pdf-viewer-pane">
                <div className="pdf-viewer-header">
                  <div className="pdf-viewer-title">
                    <FileText size={15} />
                    <span>
                      {documents.find(d => d.document_id === viewerDocId)?.filename || 'Document Preview'} · Page {viewerPage}
                    </span>
                  </div>
                  {activeDocs.length > 1 && (
                    <select
                      className="pdf-switcher"
                      value={viewerDocId || ''}
                      onChange={e => openPdfAtPage(e.target.value, 1)}
                    >
                      {activeDocs.map(d => (
                        <option key={d.document_id} value={d.document_id}>{d.filename}</option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="podcast-close-btn"
                    onClick={() => setViewerOpen(false)}
                    aria-label="Close PDF viewer"
                  >
                    <X size={16} />
                  </button>
                </div>

                {viewerLoading ? (
                  <div className="pdf-viewer-loading">
                    <LoaderCircle className="spin" size={26} />
                    <span>Loading PDF…</span>
                  </div>
                ) : viewerBlobUrl ? (
                  <iframe
                    key={`${viewerDocId}-${viewerPage}`}
                    src={`${viewerBlobUrl}#page=${viewerPage}&view=FitH`}
                    title="PDF Viewer"
                    className="pdf-iframe"
                  />
                ) : null}
              </aside>
            )}
          </div>
        )}
        <footer className="footer-note">Powered by Gemini · Hybrid Qdrant retrieval · Your documents stay scoped to your account</footer>
      </main>

      {smartToolResult && (
        <SmartToolModal
          result={smartToolResult}
          onClose={() => setSmartToolResult(null)}
          onAskFollowUp={q => sendQuestion(null, q)}
          onJumpToPage={pg => openPdfAtPage(activeDocIds[0], pg)}
        />
      )}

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