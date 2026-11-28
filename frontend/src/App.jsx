import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import {
  BrainCircuit, FileText, FileUp, MessageSquare, Send, LogOut, Trash2,
  LoaderCircle, CheckCircle2, AlertCircle, Plus, Sparkles, PanelLeftClose,
} from 'lucide-react'

const TOKEN_KEY = 'documind_access_token'

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const result = await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password }) })
      onAuth(result.access_token, result.user)
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  return <main className="auth-page">
    <div className="auth-card">
      <div className="brand-mark"><BrainCircuit size={25} /></div>
      <p className="eyebrow">YOUR DOCUMENT INTELLIGENCE</p>
      <h1>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <p className="muted">Upload a PDF, ask questions, and get answers grounded in your document.</p>
      <form onSubmit={submit} className="auth-form">
        <label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} minLength={8} placeholder="At least 8 characters" required /></label>
        {error && <div className="error-line"><AlertCircle size={16}/>{error}</div>}
        <button className="primary full" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : null}{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <p className="switch-auth">{mode === 'login' ? 'New to DocuMind?' : 'Already have an account?'} <button onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></p>
    </div>
  </main>
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState(null)
  const [documents, setDocuments] = useState([])
  const [selected, setSelected] = useState(null)
  const [messages, setMessages] = useState([])
  const [question, setQuestion] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [activeJobId, setActiveJobId] = useState(null)
  const [jobProgress, setJobProgress] = useState(0)
  const [jobStage, setJobStage] = useState('queued')
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const bottomRef = useRef(null)

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY); setToken(null); setUser(null); setDocuments([]); setSelected(null); setMessages([]); setActiveJobId(null); setJobProgress(0); setError(''); setNotice('')
  }, [])

  const loadDocuments = useCallback(async () => {
    if (!token) return
    try { setDocuments(await api('/documents', {}, token)) }
    catch (err) { if (err.message.toLowerCase().includes('token') || err.message.toLowerCase().includes('auth')) logout(); else setError(err.message) }
  }, [token, logout])

  useEffect(() => {
    if (!token) return
    api('/auth/me', {}, token).then(setUser).catch(() => logout())
    loadDocuments()
  }, [token, loadDocuments, logout])

  // Poll the RQ job to display actual indexing progress.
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
        if (!stopped) { setActiveJobId(null); setError(err.message) }
      }
    }
    poll()
    const timer = setInterval(poll, 1500)
    return () => { stopped = true; clearInterval(timer) }
  }, [token, activeJobId, loadDocuments])

  // Refresh processing states while documents are being indexed.
  useEffect(() => {
    if (!token || !documents.some(d => ['queued', 'processing'].includes(d.status))) return
    const timer = setInterval(loadDocuments, 2500)
    return () => clearInterval(timer)
  }, [token, documents, loadDocuments])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  async function loadHistory(documentId) {
    try { setMessages(await api(`/documents/${documentId}/history?limit=100&offset=0`, {}, token)) }
    catch (err) { setError(err.message) }
  }

  async function selectDocument(doc) {
    setSelected(doc); setError(''); setNotice('')
    if (doc.status === 'completed') await loadHistory(doc.document_id)
    else setMessages([])
  }

  async function uploadFile(file) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf')) { setError('Please choose a PDF file.'); return }
    const form = new FormData(); form.append('file', file)
    setUploading(true); setError(''); setNotice('Uploading PDF…')
    try {
      const result = await api('/documents/upload', { method: 'POST', body: form }, token)
      setNotice('PDF uploaded. Indexing has started in the background.')
      await loadDocuments()
      const newDoc = { document_id: result.document_id, filename: result.filename, status: 'queued', chunk_count: 0 }
      setSelected(newDoc); setMessages([]); setActiveJobId(result.job_id); setJobProgress(0); setJobStage('queued')
    } catch (err) { setError(err.message); setNotice('') }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = '' }
  }

  async function sendQuestion(e) {
    e?.preventDefault()
    const query = question.trim()
    if (!query || !selected || sending) return
    setQuestion(''); setSending(true); setError('')
    const userMessage = { id: `local-${Date.now()}`, role: 'user', content: query, sources: [] }
    const assistantId = `assistant-${Date.now()}`
    setMessages(prev => [...prev, userMessage, { id: assistantId, role: 'assistant', content: '', sources: [], streaming: true }])
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'}/documents/${selected.document_id}/chat/stream`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({})); throw new Error(data.detail || `Request failed (${response.status})`)
      }
      if (!response.body) throw new Error('Streaming response is unavailable in this browser.')
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n'); buffer = events.pop() || ''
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
    } finally { setSending(false) }
  }

  async function deleteDocument(doc) {
    if (!window.confirm(`Delete "${doc.filename}" and its indexed content?`)) return
    try {
      await api(`/documents/${doc.document_id}`, { method: 'DELETE' }, token)
      if (selected?.document_id === doc.document_id) { setSelected(null); setMessages([]) }
      await loadDocuments()
    } catch (err) { setError(err.message) }
  }

  if (!token) return <AuthScreen onAuth={(access, currentUser) => { localStorage.setItem(TOKEN_KEY, access); setToken(access); setUser(currentUser) }} />
  const current = documents.find(d => d.document_id === selected?.document_id) || selected

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="sidebar-brand"><span className="brand-mark small"><BrainCircuit size={20}/></span><span>DocuMind<span className="brand-ai"> AI</span></span></div>
      <button className="new-doc" onClick={() => fileRef.current?.click()} disabled={uploading}><Plus size={17}/> New document</button>
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={e => uploadFile(e.target.files?.[0])}/>
      <div className="side-label">YOUR LIBRARY <span>{documents.length}</span></div>
      <div className="document-list">
        {documents.map(doc => <div key={doc.document_id} className={`document-item ${selected?.document_id === doc.document_id ? 'active' : ''}`}>
          <button className="document-select" onClick={() => selectDocument(doc)}>
            <FileText size={17}/><span className="document-name">{doc.filename}</span>
          </button>
          <span className={`status-dot ${doc.status}`} title={doc.status}/>
          <button className="delete-doc" title="Delete document" onClick={() => deleteDocument(doc)}><Trash2 size={14}/></button>
        </div>)}
        {!documents.length && <p className="empty-library">Your uploaded PDFs will appear here.</p>}
      </div>
      <div className="sidebar-bottom">
        <div className="user-chip"><div className="avatar">{(user?.email || 'U')[0].toUpperCase()}</div><span>{user?.email || 'Signed in'}</span></div>
        <button className="logout" onClick={logout}><LogOut size={16}/> Sign out</button>
      </div>
    </aside>

    <main className="main-panel">
      <header className="topbar"><div><span className="eyebrow">DOCUMENT WORKSPACE</span><h2>{current?.filename || 'Your PDF workspace'}</h2></div><div className="topbar-right"><span className="secure-label"><span/> Private workspace</span></div></header>
      {(notice || error) && <div className={`notice ${error ? 'notice-error' : ''}`}>{error ? <AlertCircle size={16}/> : <CheckCircle2 size={16}/>}<span>{error || notice}</span><button onClick={() => { setError(''); setNotice('') }}>×</button></div>}

      {!current ? <section className="welcome-area">
        <div className="welcome-icon"><Sparkles size={27}/></div>
        <p className="eyebrow">MEET YOUR DOCUMENT ASSISTANT</p>
        <h1>Understand any PDF.<br/><em>Ask anything.</em></h1>
        <p className="welcome-copy">Upload a research paper, report, manual, or book. DocuMind will index it and let you explore its content through conversation.</p>
        <button className="primary upload-cta" onClick={() => fileRef.current?.click()} disabled={uploading}><FileUp size={18}/>{uploading ? 'Uploading…' : 'Upload a PDF'}</button>
        <div className="feature-row"><span><CheckCircle2 size={15}/> Source page references</span><span><CheckCircle2 size={15}/> Private documents</span><span><CheckCircle2 size={15}/> AI-powered answers</span></div>
      </section> : current.status !== 'completed' ? <section className="processing-area">
        <div className="processing-icon"><LoaderCircle className="spin" size={30}/></div>
        <h2>{current.status === 'failed' ? 'Indexing failed' : 'Preparing your document'}</h2>
        <p>{current.status === 'failed' ? (current.error || 'Please upload the PDF again or check the server logs.') : 'Your PDF is being split, embedded, and indexed. You can chat as soon as processing finishes.'}</p>
        <div className="progress-track"><span className={current.status === 'failed' ? 'failed' : ''} style={{ width: current.status === 'failed' ? '100%' : `${Math.max(jobProgress, 5)}%`, animation: activeJobId ? 'none' : undefined }}/></div>
        <span className={`status-pill ${current.status}`}>{activeJobId ? `${jobStage.replaceAll('_', ' ')} · ${jobProgress}%` : current.status}</span>
      </section> : <>
        <section className="chat-area">
          {!messages.length ? <div className="chat-empty"><div className="doc-badge"><FileText size={19}/>{current.filename}</div><h2>Your document is ready.</h2><p>Ask a question about the PDF. Answers include source page references when available.</p><div className="suggestions"><button onClick={() => setQuestion('Summarize this document in simple language.')}>Summarize this document</button><button onClick={() => setQuestion('What are the key findings?')}>What are the key findings?</button><button onClick={() => setQuestion('List the most important concepts.')}>Important concepts</button></div></div> : <div className="messages">
            {messages.map(msg => <article key={msg.id} className={`message ${msg.role}`}>
              <div className="message-avatar">{msg.role === 'assistant' ? <BrainCircuit size={17}/> : (user?.email || 'U')[0].toUpperCase()}</div>
              <div className="message-body"><div className="message-author">{msg.role === 'assistant' ? 'DocuMind' : 'You'} {msg.streaming && <span className="typing">Thinking…</span>}</div>
                <div className="message-content">{msg.content || (msg.streaming ? <span className="dots">● ● ●</span> : '')}</div>
                {msg.sources?.length > 0 && <div className="sources"><span className="source-title">SOURCES</span>{msg.sources.map((s, i) => <span className="source-chip" key={`${s.chunk_id || i}-${s.page}`}><FileText size={12}/> Page {s.page}</span>)}</div>}
              </div>
            </article>)}<div ref={bottomRef}/>
          </div>}
        </section>
        <form className="composer" onSubmit={sendQuestion}><textarea value={question} onChange={e => setQuestion(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuestion() } }} placeholder="Ask anything about this PDF…" rows={1} disabled={sending}/><button className="send-button" disabled={!question.trim() || sending} aria-label="Send question">{sending ? <LoaderCircle className="spin" size={18}/> : <Send size={18}/>}</button><div className="composer-hint">AI can make mistakes. Verify important details against the cited pages.</div></form>
      </>}
      <footer className="footer-note">Powered by Gemini · Qdrant retrieval · Your documents stay scoped to your account</footer>
    </main>
  </div>
}

export default App
