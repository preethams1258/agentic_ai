import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity, ArrowDownRight, ArrowRight, Bell, CalendarDays, Check, ChevronDown,
  CircleHelp, Clock3, Compass, Download, ExternalLink, Filter, Gauge, LayoutDashboard,
  LifeBuoy, Menu, Plane, Plus, Search, Settings, ShieldCheck, SlidersHorizontal,
  Sparkles, TrainFront, TrendingDown, TrendingUp, Wallet, X, Zap, MessageCircle, Send, Bot, User, Minimize2
} from 'lucide-react'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts'
import { api } from './services/api'
import { fmt, formatDate } from './data'

function mapSavedSearch(row) {
  const result = row?.results || {}
  const recommendation = row?.ai_recommendations || result?.recommended || result?.decision?.final_recommendation || {}
  const fare = Number(row?.lowest_fare ?? recommendation?.totalPrice ?? recommendation?.price ?? 0)
  return {
    id: row.id, origin: row.origin, destination: row.destination,
    departureDate: row.departure_date, passengers: row.passenger_count || 1,
    currentPrice: Number.isFinite(fare) && fare > 0 ? fare : null,
    airline: recommendation?.name || recommendation?.airline || recommendation?.train_name || 'Provider not supplied',
    targetPrice: row.target_price || null, active: true,
    createdAt: row.created_at, travelType: row.travel_type || 'unknown'
  }
}

const nav = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { id: 'search', label: 'Search travel', icon: Search },
  { id: 'recommendations', label: 'AI recommendations', icon: Sparkles },
  { id: 'compare', label: 'Compare routes', icon: Compass },
  { id: 'monitoring', label: 'Fare monitoring', icon: Activity },
  { id: 'history', label: 'Price history', icon: TrendingDown },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'PREFERENCES' }
]

function App({ user, session, supabase, onSignOut }) {
  const [page, setPage] = useState('dashboard')
  const [mobileNav, setMobileNav] = useState(false)
  const [searches, setSearches] = useState([])
  const [results, setResults] = useState(null)
  const [lastSearch, setLastSearch] = useState(null)
  const [alerts, setAlerts] = useState([])
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('connected')
  const [history, setHistory] = useState([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState('')

  const accessToken = session?.access_token

  useEffect(() => {
    let alive = true
    async function loadUserData() {
      setDataLoading(true)
      setDataError('')
      const [searchResult, observationResult] = await Promise.all([
        supabase.from('travel_searches').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100),
        supabase.from('fare_observations').select('*').eq('user_id', user.id).order('observed_at', { ascending: true }).limit(500)
      ])
      if (!alive) return
      if (searchResult.error) {
        setDataError(searchResult.error.message)
      } else {
        setSearches((searchResult.data || []).map(mapSavedSearch))
      }
      if (observationResult.error) {
        if (observationResult.error.code === '42P01' || /does not exist/i.test(observationResult.error.message)) {
          setDataError(current => current || 'Price observation storage is not set up yet. Run the included Supabase migration to enable real price history.')
        } else {
          setDataError(current => current || observationResult.error.message)
        }
        setHistory([])
      } else {
        setHistory((observationResult.data || []).map(row => ({
          date: new Date(row.observed_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
          price: Number(row.fare),
          route: `${row.origin} → ${row.destination}`,
          searchId: row.search_id,
          transportType: row.transport_type
        })).filter(row => Number.isFinite(row.price) && row.price > 0))
      }
      setDataLoading(false)
    }
    if (supabase && user?.id) loadUserData()
    return () => { alive = false }
  }, [supabase, user?.id])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3600)
    return () => clearTimeout(t)
  }, [toast])

  const activeCount = searches.length
  const observedPrices = history.map(row => Number(row.price)).filter(n => Number.isFinite(n) && n > 0)
  const lowest = observedPrices.length ? Math.min(...observedPrices) : 0

  async function runSearch(payload) {
    setBusy(true)
    setLastSearch(payload)
    try {
      if (!accessToken) throw new Error('Your session has expired. Please sign in again.')
      const raw = await api.search(payload, accessToken)
      const normalized = normalizeResult(raw)
      setResults(normalized)
      setMode('live')
      const fare = Number(normalized?.recommended?.totalPrice || normalized?.recommended?.price || 0)
      const saved = await supabase.from('travel_searches').insert({
        user_id: user.id,
        origin: payload.origin,
        destination: payload.destination,
        departure_date: payload.departureDate,
        passenger_count: Number(payload.passengers || 1),
        travel_type: 'both',
        results: raw,
        lowest_fare: fare > 0 ? fare : null,
        currency: 'INR',
        ai_recommendations: normalized?.recommended ? normalized.recommended : {}
      }).select().single()
      if (saved.error) throw new Error(`Live search succeeded, but saving it to your account failed: ${saved.error.message}`)
      const mapped = mapSavedSearch(saved.data)
      setSearches(prev => [mapped, ...prev])
      if (fare > 0) {
        const observation = await supabase.from('fare_observations').insert({
          user_id: user.id,
          search_id: saved.data.id,
          origin: payload.origin,
          destination: payload.destination,
          transport_type: normalized?.recommended?.type || 'unknown',
          fare,
          currency: 'INR',
          source: 'live_search'
        })
        if (!observation.error) setHistory(prev => [...prev, { date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }), price: fare, route: `${payload.origin} → ${payload.destination}`, searchId: saved.data.id }]); else setToast(`Search saved, but fare history could not be recorded: ${observation.error.message}`)
      }
      setToast('Live results received and saved to your account.')
      setPage('recommendations')
    } catch (e) {
      setResults({
        recommended: { type: 'unknown', name: 'No live recommendation', price: null, totalPrice: 0, passengers: payload.passengers },
        hasRecommendation: false,
        budgetStatus: 'Not evaluated because the live search or save failed.',
        verdict: 'FareHawk could not complete this live search. Check the webhook and Supabase configuration, then try again.',
        warnings: [e?.message || 'Unknown search error'],
        flights: [], trains: [], options: [], unknownOptions: [], connections: [], connectionCount: 0,
        error: e?.message || 'Live search failed'
      })
      setMode('error')
      setToast(`Search issue: ${e?.message || 'Check your connections.'}`)
      setPage('recommendations')
    } finally { setBusy(false) }
  }

  async function saveSearch(payload) {
    const match = searches.find(s => s.origin === payload.origin && s.destination === payload.destination && s.departureDate === payload.departureDate)
    if (!match) {
      setToast('Run a successful live search first. Searches are saved automatically to your account.')
      return
    }
    setToast('This live search is already saved in your FareHawk history.')
    setPage('monitoring')
  }

  async function toggleSearch(id) {
    setToast('Monitoring controls will be available when the n8n monitoring workflow is connected.')
  }

  async function removeSearch(id) {
    const { error } = await supabase.from('travel_searches').delete().eq('id', id).eq('user_id', user.id)
    if (error) { setToast(`Could not delete search: ${error.message}`); return }
    setSearches(prev => prev.filter(s => s.id !== id))
    setHistory(prev => prev.filter(row => row.searchId !== id))
    setToast('Search and its associated price observations were removed from your account.')
  }

  function exportSearches() {
    const blob = new Blob([JSON.stringify(searches, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = 'farehawk-searches.json'; a.click()
    URL.revokeObjectURL(url)
  }

  const title = nav.find(n => n.id === page)?.label || 'Overview'

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Plane size={19} /></div><div><b>FareHawk<span> AI</span></b><small>SMARTER TRAVEL DECISIONS</small></div><button className="mobile-close" onClick={() => setMobileNav(false)}><X size={18}/></button></div>
      <div className="workspace-switch"><div className="workspace-avatar">FH</div><div><b>Personal workspace</b><small>Free workspace</small></div><ChevronDown size={15}/></div>
      <nav className="side-nav">
        {nav.map((item, i) => <React.Fragment key={item.id}>
          {item.group && <div className="nav-label">{item.group}</div>}
          <button className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setMobileNav(false) }}>
            <item.icon size={17}/><span>{item.label}</span>
            {item.id === 'monitoring' && activeCount > 0 && <em>{activeCount}</em>}
          </button>
        </React.Fragment>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="help-card"><div className="help-icon"><LifeBuoy size={17}/></div><b>Need a hand?</b><p>Explore your travel data and fare alerts.</p><button onClick={() => setPage('settings')}>Help center <ArrowRight size={13}/></button></div>
        <div className="profile"><div className="profile-avatar">{(user?.email || 'U').slice(0,1).toUpperCase()}</div><div><b>{user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'User'}</b><small>{user?.email || 'Signed in'}</small></div><button className="profile-signout" onClick={onSignOut} title="Sign out">Sign out</button></div>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar">
        <button className="menu-btn" onClick={() => setMobileNav(true)}><Menu size={20}/></button>
        <div className="crumb">Workspace <span>/</span> <b>{title}</b></div>
        <div className="top-actions"><div className="live-pill"><span/> {mode === 'live' ? 'LIVE DATA' : 'ACCOUNT DATA'}</div><button className="icon-btn" onClick={() => setPage('settings')} aria-label="Settings"><Bell size={18}/></button><div className="top-avatar">{(user?.email || 'U').slice(0,1).toUpperCase()}</div></div>
      </header>

      <div className="page-wrap">
        {page === 'dashboard' && <Dashboard user={user} searches={searches} activeCount={activeCount} lowest={lowest} onNavigate={setPage} onSearch={() => setPage('search')} history={history} loading={dataLoading} dataError={dataError}/>}
        {page === 'search' && <SearchPage busy={busy} onSearch={runSearch} onSave={saveSearch}/>}
        {page === 'recommendations' && <Recommendations results={results} lastSearch={lastSearch} mode={mode} onSave={() => lastSearch && saveSearch(lastSearch)} onSearch={() => setPage('search')}/>}
        {page === 'compare' && <ComparePage results={results}/>}
        {page === 'monitoring' && <Monitoring searches={searches} onToggle={toggleSearch} onRemove={removeSearch} onAdd={() => setPage('search')} onExport={exportSearches}/>}
        {page === 'history' && <HistoryPage history={history} searches={searches} loading={dataLoading} dataError={dataError}/>}
        {page === 'settings' && <SettingsPage mode={mode} configured={api.configured}/>}
      </div>
      <footer className="footer"><span>© 2026 FareHawk AI</span><span><ShieldCheck size={13}/> Your API credentials stay in n8n</span><span>Built for smarter journeys</span></footer>
    </main>
    {toast && <div className="toast"><Check size={16}/>{toast}<button onClick={() => setToast('')}><X size={14}/></button></div>}
    <ChatWidget results={results} lastSearch={lastSearch} accessToken={accessToken} />
  </div>
}


function ChatWidget({ results, lastSearch, accessToken }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [messages, setMessages] = useState([{
    role: 'assistant',
    content: "Hi! I'm FareHawk AI. Ask me about train and flight options, fares, connecting routes, or your current search."
  }])
  const [sessionId] = useState(() => {
    const key = 'farehawk_chat_session'
    let value = localStorage.getItem(key)
    if (!value) {
      value = `fh-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      localStorage.setItem(key, value)
    }
    return value
  })

  async function sendMessage(text = draft) {
    const message = String(text || '').trim()
    if (!message || sending) return
    const nextMessages = [...messages, { role: 'user', content: message }]
    setMessages(nextMessages)
    setDraft('')
    setError('')
    setSending(true)

    const travelContext = results ? {
      search: lastSearch || {},
      recommendation: results.recommended || {},
      budgetStatus: results.budgetStatus || null,
      verdict: results.verdict || '',
      warnings: results.warnings || [],
      trains: results.trains || [],
      flights: results.flights || [],
      connectingFlights: results.connections || [],
      connectionCount: results.connectionCount || 0
    } : {}

    try {
      const data = await api.chat({
        message,
        sessionId,
        history: nextMessages.slice(-12, -1).map(item => ({
          role: item.role,
          content: item.content
        })),
        travelContext
      })
      const reply = data?.reply || data?.output || data?.text
      if (!reply) throw new Error('The chatbot returned an empty reply.')
      setMessages(current => [...current, { role: 'assistant', content: String(reply) }])
    } catch (err) {
      setError(err?.message || 'Could not reach FareHawk AI.')
      setMessages(current => [...current, {
        role: 'assistant',
        content: 'I could not reach the chat service. Please check the chatbot webhook connection and try again.'
      }])
    } finally {
      setSending(false)
    }
  }

  return <div className="fh-chat">
    {open && <section className="fh-chat-window" aria-label="FareHawk AI chat">
      <header className="fh-chat-header">
        <div className="fh-chat-avatar"><Plane size={18}/></div>
        <div className="fh-chat-heading"><b>FareHawk AI Assistant</b><small><i/> Travel help · Powered by Gemini</small></div>
        <button className="fh-chat-minimize" onClick={() => setOpen(false)} aria-label="Minimize chat"><Minimize2 size={18}/></button>
      </header>
      <div className="fh-chat-context">
        {results ? <><span className="fh-context-dot"/> Current search context attached</> : 'Ask a question or start planning a journey'}
      </div>
      <div className="fh-chat-messages" aria-live="polite">
        {messages.map((item, index) => <div className={`fh-chat-message ${item.role}`} key={index}>
          <div className="fh-message-avatar">{item.role === 'assistant' ? <Bot size={15}/> : <User size={15}/>}</div>
          <div className="fh-message-bubble">{item.content}</div>
        </div>)}
        {sending && <div className="fh-chat-message assistant"><div className="fh-message-avatar"><Bot size={15}/></div><div className="fh-message-bubble fh-typing"><span/><span/><span/></div></div>}
      </div>
      {error && <div className="fh-chat-error">{error}</div>}
      {messages.length === 1 && <div className="fh-chat-suggestions">
        {['Explain my travel options', 'How do connecting flights work?'].map(q => <button key={q} onClick={() => sendMessage(q)}>{q}</button>)}
      </div>}
      <form className="fh-chat-compose" onSubmit={e => { e.preventDefault(); sendMessage() }}>
        <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Ask FareHawk anything..." aria-label="Message FareHawk AI" disabled={sending}/>
        <button type="submit" disabled={!draft.trim() || sending} aria-label="Send message"><Send size={17}/></button>
      </form>
      <div className="fh-chat-foot">Check live fares with Search Travel · No bookings are made here</div>
    </section>}
    <button className={`fh-chat-launcher ${open ? 'active' : ''}`} onClick={() => setOpen(value => !value)} aria-label={open ? 'Close FareHawk chat' : 'Open FareHawk chat'}>
      {open ? <X size={23}/> : <><MessageCircle size={21}/><span>Ask FareHawk AI</span></>}
    </button>
  </div>
}

function PageHeading({ eyebrow, title, description, action }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>
}

function Dashboard({ user, searches, activeCount, lowest, onNavigate, onSearch, history, loading, dataError }) {
  const displayName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'traveller'
  const latest = searches.slice(0, 4)
  return <>
    <PageHeading eyebrow="YOUR TRAVEL WORKSPACE" title={`Welcome back, ${displayName}`} description="A clear view of your searches and the fares actually returned by your connected providers." action={<button className="btn-primary" onClick={onSearch}><Plus size={17}/> New search</button>}/>
    {dataError && <div className="history-disclaimer"><CircleHelp size={17}/><p><b>Data connection note:</b> {dataError}</p></div>}
    <div className="stats-grid">
      <StatCard label="Saved searches" value={loading ? '…' : searches.length} note="Your account's search records" icon={Compass} tone="blue"/>
      <StatCard label="Observed fare points" value={loading ? '…' : history.length} note="Actual stored price observations" icon={Activity} tone="green"/>
      <StatCard label="Lowest observed fare" value={lowest ? fmt(lowest) : '—'} note={lowest ? 'From your stored observations' : 'No real fare observations yet'} icon={TrendingDown} tone="purple"/>
      <StatCard label="Latest search" value={searches[0] ? formatDate(searches[0].departureDate) : '—'} note={searches[0] ? `${searches[0].origin} → ${searches[0].destination}` : 'Start a search to see it here'} icon={CalendarDays} tone="amber"/>
    </div>
    <div className="content-grid">
      <section className="panel chart-panel">
        <div className="panel-head"><div><h3>Observed fare movement</h3><p>Only prices saved from actual provider responses appear here.</p></div><button className="subtle-btn" onClick={() => onNavigate('history')}>Price history <ArrowRight size={14}/></button></div>
        {history.length ? <><div className="chart-summary"><b>{lowest ? fmt(lowest) : '—'}</b><span className="neutral-chip">Lowest stored observation</span></div><div className="chart-area"><ResponsiveContainer width="100%" height="100%"><AreaChart data={history} margin={{top:8,right:12,left:-18,bottom:0}}><defs><linearGradient id="fareFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2878e8" stopOpacity={0.18}/><stop offset="100%" stopColor="#2878e8" stopOpacity={0.01}/></linearGradient></defs><CartesianGrid stroke="#edf1f6" strokeDasharray="4 5" vertical={false}/><XAxis dataKey="date" axisLine={false} tickLine={false} tick={{fill:'#8994a5',fontSize:11}}/><YAxis axisLine={false} tickLine={false} tick={{fill:'#8994a5',fontSize:11}} tickFormatter={v=>`₹${Math.round(v/1000)}k`}/><Tooltip formatter={v=>fmt(v)} labelFormatter={(label, rows)=>rows?.[0]?.payload?.route || label}/><Area type="monotone" dataKey="price" stroke="#2878e8" strokeWidth={2.5} fill="url(#fareFill)" activeDot={{r:5}}/></AreaChart></ResponsiveContainer></div><div className="chart-foot"><span><i className="legend-dot"/> Actual stored fare</span><span>{history.length} observation(s)</span></div></> : <div className="empty-data"><div className="empty-data-icon"><TrendingDown size={22}/></div><b>No price history yet</b><p>Run a successful live search. FareHawk will store the returned fare as an observation. A trend appears after observations are collected.</p><button className="btn-primary" onClick={onSearch}><Search size={15}/> Search live fares</button></div>}
      </section>
      <section className="panel saved-panel"><div className="panel-head"><div><h3>Recent searches</h3><p>Loaded from your Supabase account</p></div><button className="icon-link" onClick={()=>onNavigate('history')}><ArrowRight size={17}/></button></div>{loading ? <Empty text="Loading your saved searches…"/> : latest.length ? latest.map(s=><div className="tracked-row" key={s.id}><div className="route-icon">{s.travelType === 'train' ? <TrainFront size={17}/> : <Plane size={17}/>}</div><div className="tracked-main"><b>{s.origin} <ArrowRight size={13}/> {s.destination}</b><small>{formatDate(s.departureDate)} · {s.passengers} traveller(s)</small></div><div className="tracked-price"><b>{s.currentPrice ? fmt(s.currentPrice) : 'Fare not returned'}</b><small className="muted">{new Date(s.createdAt).toLocaleDateString('en-IN')}</small></div></div>) : <Empty text="No searches saved yet. Your real searches will appear here."/>}<button className="outline-wide" onClick={()=>onNavigate('history')}>View search history <ArrowRight size={15}/></button></section>
    </div>
    <div className="bottom-grid"><section className="panel feature-panel"><div className="feature-icon purple"><Sparkles size={19}/></div><div><h3>AI travel recommendations</h3><p>Your connected Gemini agents evaluate the live options returned by your search providers. No fabricated availability or prices.</p></div><button className="subtle-btn" onClick={onSearch}>Start a search <ArrowRight size={14}/></button></section><section className="panel trust-panel"><ShieldCheck size={21}/><div><b>Real data, clearly labelled</b><p>If a provider does not return a fare or a price-history observation, FareHawk shows that data as unavailable instead of filling the gap with sample values.</p></div></section></div>
  </>
}

function StatCard({ label, value, note, icon: Icon, tone }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={18}/></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></div>
}

const CITY_OPTIONS = [
  { city: 'Bengaluru', airport: 'BLR', station: 'SBC', stationName: 'KSR Bengaluru City' },
  { city: 'Delhi', airport: 'DEL', station: 'NDLS', stationName: 'New Delhi' },
  { city: 'Mumbai', airport: 'BOM', station: 'CSMT', stationName: 'Mumbai CSMT' },
  { city: 'Chennai', airport: 'MAA', station: 'MAS', stationName: 'MGR Chennai Central' },
  { city: 'Hyderabad', airport: 'HYD', station: 'HYB', stationName: 'Hyderabad Deccan' },
  { city: 'Kolkata', airport: 'CCU', station: 'HWH', stationName: 'Howrah Junction' },
  { city: 'Kochi', airport: 'COK', station: 'ERS', stationName: 'Ernakulam Junction' },
  { city: 'Pune', airport: 'PNQ', station: 'PUNE', stationName: 'Pune Junction' },
  { city: 'Goa', airport: 'GOI', station: 'MAO', stationName: 'Madgaon' },
  { city: 'Ahmedabad', airport: 'AMD', station: 'ADI', stationName: 'Ahmedabad Junction' },
  { city: 'Jaipur', airport: 'JAI', station: 'JP', stationName: 'Jaipur Junction' },
  { city: 'Lucknow', airport: 'LKO', station: 'LKO', stationName: 'Lucknow NR' },
  { city: 'Bhopal', airport: 'BHO', station: 'BPL', stationName: 'Bhopal Junction' },
  { city: 'Coimbatore', airport: 'CJB', station: 'CBE', stationName: 'Coimbatore Junction' },
  { city: 'Mangaluru', airport: 'IXE', station: 'MAQ', stationName: 'Mangaluru Central' },
]

function CityPicker({ label, value, onSelect, error }) {
  const selected = CITY_OPTIONS.find(c => c.airport === value) || CITY_OPTIONS[0]
  const [query, setQuery] = useState(`${selected.city} (${selected.airport})`)
  const [open, setOpen] = useState(false)
  useEffect(() => setQuery(`${selected.city} (${selected.airport})`), [value])
  const matches = CITY_OPTIONS.filter(c => `${c.city} ${c.airport} ${c.station} ${c.stationName}`.toLowerCase().includes(query.toLowerCase())).slice(0, 7)
  return <div className="field city-picker"><label>{label}</label><div className="city-picker-control"><input value={query} placeholder="Search city or code" onFocus={() => setOpen(true)} onChange={e => { setQuery(e.target.value); setOpen(true) }} onBlur={() => setTimeout(() => setOpen(false), 150)} aria-label={label === 'FROM' ? 'Origin city' : 'Destination city'} aria-expanded={open}/><ChevronDown size={15}/></div>{open && <div className="city-options">{matches.length ? matches.map(c => <button type="button" key={c.city} onMouseDown={e => e.preventDefault()} onClick={() => { onSelect(c); setQuery(`${c.city} (${c.airport})`); setOpen(false) }}><span><b>{c.city}</b><small>Flight: {c.airport} · Train: {c.station} — {c.stationName}</small></span><ArrowRight size={14}/></button>) : <div className="city-no-results">No matching city. Choose a listed city.</div>}</div>}{error && <small className="error-text">{error}</small>}</div>
}

function SearchPage({ busy, onSearch, onSave }) {
  const [form, setForm] = useState({ origin: 'BLR', destination: 'DEL', originStation: 'SBC', destinationStation: 'NDLS', departureDate: '2027-01-15', passengers: 2, budget: 12000, targetPrice: 9000, preference: 'cheapest' })
  const [errors, setErrors] = useState({})
  const change = (k,v) => setForm(p => ({...p,[k]:v}))
  function submit(e) {
    e.preventDefault()
    const er = {}
    if (!form.origin) er.origin = 'Choose an origin city.'
    if (!form.destination) er.destination = 'Choose a destination city.'
    if (form.origin === form.destination) er.destination = 'Origin and destination must differ.'
    if (!form.departureDate) er.departureDate = 'Choose a departure date.'
    if (Number(form.passengers) < 1 || Number(form.passengers) > 9) er.passengers = 'Choose 1–9 passengers.'
    setErrors(er)
    if (!Object.keys(er).length) onSearch({...form, passengers: Number(form.passengers), budget: Number(form.budget), targetPrice: Number(form.targetPrice)})
  }
  function swapCities() { setForm(p => ({...p, origin:p.destination, destination:p.origin, originStation:p.destinationStation, destinationStation:p.originStation})) }
  return <>
    <PageHeading eyebrow="PLAN YOUR JOURNEY" title="Where would you like to go?" description="Search flights and trains, then let your AI travel team find the best available option."/>
    <div className="search-layout"><form className="panel search-form" onSubmit={submit}><div className="form-title"><div className="form-title-icon"><Plane size={19}/></div><div><h3>Journey details</h3><p>Choose a city — FareHawk uses its airport and railway station codes automatically.</p></div></div>
      <div className="route-inputs"><CityPicker label="FROM" value={form.origin} onSelect={c=>setForm(p=>({...p,origin:c.airport,originStation:c.station}))} error={errors.origin}/><button type="button" className="swap-btn" onClick={swapCities}>⇄</button><CityPicker label="TO" value={form.destination} onSelect={c=>setForm(p=>({...p,destination:c.airport,destinationStation:c.station}))} error={errors.destination}/></div>
      <div className="form-grid"><Field label="DEPARTURE DATE" type="date" value={form.departureDate} onChange={v=>change('departureDate',v)} error={errors.departureDate}/><Field label="PASSENGERS" type="number" min="1" max="9" value={form.passengers} onChange={v=>change('passengers',v)} error={errors.passengers}/><Field label="MAX BUDGET (₹)" type="number" value={form.budget} onChange={v=>change('budget',v)}/><Field label="TARGET PRICE (₹)" type="number" value={form.targetPrice} onChange={v=>change('targetPrice',v)}/></div>
      <div className="field"><label>TRAVEL PRIORITY</label><div className="priority-options">{[['cheapest','Lowest price'],['fastest','Fastest route'],['balanced','Best balance']].map(([v,l])=><button type="button" key={v} className={form.preference===v?'priority active':'priority'} onClick={()=>change('preference',v)}>{v==='cheapest'?<Wallet size={15}/>:v==='fastest'?<Zap size={15}/>:<Gauge size={15}/>} {l}</button>)}</div></div>
      <div className="form-actions"><button className="btn-primary btn-large" disabled={busy}>{busy?<span className="spinner"/>:<Search size={17}/>} {busy?'Searching live options…':'Search travel options'}</button><span><ShieldCheck size={14}/> Your credentials remain securely in n8n.</span></div>
    </form><aside className="search-aside"><div className="aside-card blue-aside"><Sparkles size={21}/><h3>Your AI travel team</h3><p>Three specialist agents evaluate route options, value and your travel priorities.</p><div className="agent-mini"><span>01</span> Route Strategist</div><div className="agent-mini"><span>02</span> Deal Optimizer</div><div className="agent-mini"><span>03</span> Travel Decision</div></div><div className="aside-card"><div className="aside-title"><TrainFront size={17}/> Train information</div><p>Train schedules may be available, but seat availability and pricing are only shown when returned by the connected provider.</p></div><div className="aside-card"><div className="aside-title"><Bell size={17}/> Keep watching</div><p>Save your journey after searching to add it to your fare-monitoring watchlist.</p></div></aside></div>
  </>
}

function Field({ label, value, onChange, type='text', placeholder, error, min, max }) {
  return <div className="field"><label>{label}</label><input type={type} value={value} min={min} max={max} placeholder={placeholder} onChange={e=>onChange(e.target.value)}/>{error && <small className="error-text">{error}</small>}</div>
}

function asArray(value) {
  return Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : []
}

function durationLabel(value) {
  if (value === null || value === undefined || value === '') return 'Not supplied'
  const minutes = Number(value)
  if (!Number.isFinite(minutes)) return String(value)
  return `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}m`
}

function dateTimeLabel(value) {
  if (!value) return 'Not supplied'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true
  })
}

function firstValue(...values) {
  return values.find(v => v !== undefined && v !== null && v !== '') ?? null
}

function inferTransport(item = {}) {
  const explicit = String(firstValue(item.transport_type, item.mode, item.type, item.transport, '')).toLowerCase();
  if (/train|rail/.test(explicit)) return 'train'
  if (/flight|air|plane/.test(explicit)) return 'flight'

  if (firstValue(item.train_number, item.recommended_train_number, item.train_name, item.recommended_train_name, item.train_class, item.selected_class)) return 'train'
  if (firstValue(item.flight_number, item.flight_numbers, item.airline, item.airline_name, item.flight_name, item.carrier, item.marketing_carrier)) return 'flight'
  if (Array.isArray(item.outbound?.segments) || Array.isArray(item.segments)) return 'flight'

  const provider = String(item.provider || item.source || '').toLowerCase()
  if (/rail|train/.test(provider)) return 'train'
  if (/ignav|airline|flight/.test(provider)) return 'flight'
  return 'unknown'
}

function normalizeFlight(option, index) {
  const segments = option.outbound?.segments || option.segments || []
  const first = segments[0] || {}
  const last = segments[segments.length - 1] || {}
  const airline = firstValue(option.airline_name, option.airline, option.carrier_name, option.carrier, option.flight_name, option.provider_name, option.provider)
  const flightNumber = firstValue(option.flight_number, option.flight_numbers?.join?.(', '), option.number, segments.map(s => s.flight_number).filter(Boolean).join(', '))
  const departure = firstValue(option.departure_time, option.departure, option.depart, first.departure_time_local, first.departure_time)
  const arrival = firstValue(option.arrival_time, option.arrival, option.arrive, last.arrival_time_local, last.arrival_time)
  const fareValue = firstValue(option.observed_fare, option.observed_fare_per_passenger, option.price?.amount, option.price, option.fare, option.total_fare)
  const fare = Number(fareValue)
  const duration = firstValue(option.journey_duration_minutes, option.duration_minutes, option.duration, option.total_duration_minutes)
  const from = firstValue(option.origin, option.origin_airport, option.from, option.departure_location, first.departure_airport)
  const to = firstValue(option.destination, option.destination_airport, option.to, option.arrival_location, last.arrival_airport)
  return {
    ...option,
    _key: firstValue(option.id, flightNumber, `${from}-${to}-${departure}`, index),
    type: 'flight',
    airline: airline || (flightNumber ? 'Airline not supplied' : 'Flight option'),
    flightNumber: flightNumber || 'Flight number not supplied',
    number: flightNumber || '',
    price: fareValue !== null && Number.isFinite(fare) && fare > 0 ? fare : null,
    currency: firstValue(option.currency, option.price?.currency, 'INR'),
    departure: dateTimeLabel(departure),
    arrival: dateTimeLabel(arrival),
    depart: dateTimeLabel(departure),
    arrive: dateTimeLabel(arrival),
    duration: typeof duration === 'number' ? durationLabel(duration) : (duration || 'Not supplied'),
    duration_minutes: Number.isFinite(Number(duration)) ? Number(duration) : null,
    from: from || 'Origin not supplied',
    to: to || 'Destination not supplied',
    status: firstValue(option.status, option.price_status, 'Provider result')
  }
}

function normalizeTrain(option, index) {
  const fareValue = firstValue(option.observed_fare, option.observed_fare_per_passenger, option.price?.amount, option.price, option.fare, option.total_fare)
  const fare = Number(fareValue)
  const duration = firstValue(option.journey_duration_minutes, option.duration_minutes, option.duration)
  const availability = firstValue(option.availability_status, option.train_availability_status, option.train_availability_information?.status, option.availability?.status, option.availability, option.status)
  return {
    ...option,
    _key: firstValue(option.id, option.train_number, option.recommended_train_number, `${option.train_name || option.name || 'train'}-${index}`),
    type: 'train',
    name: firstValue(option.train_name, option.recommended_train_name, option.name, option.train, 'Train name not supplied'),
    train_name: firstValue(option.train_name, option.recommended_train_name, option.name, option.train, 'Train name not supplied'),
    number: firstValue(option.train_number, option.recommended_train_number, option.number, ''),
    price: fareValue !== null && Number.isFinite(fare) && fare > 0 ? fare : null,
    currency: firstValue(option.currency, option.price?.currency, 'INR'),
    departure: firstValue(option.departure_time, option.departure, option.depart, 'Not supplied'),
    arrival: firstValue(option.arrival_time, option.arrival, option.arrive, 'Not supplied'),
    duration: typeof duration === 'number' ? durationLabel(duration) : (duration || 'Not supplied'),
    duration_minutes: Number.isFinite(Number(duration)) ? Number(duration) : null,
    from: firstValue(option.origin_station, option.departure_station, option.from, option.origin, 'Origin station not supplied'),
    to: firstValue(option.destination_station, option.arrival_station, option.to, option.destination, 'Destination station not supplied'),
    selectedClass: firstValue(option.selected_class, option.selected_train_class, option.train_class, option.class, 'Class not supplied'),
    availability: availability || 'Not supplied',
    fareBasis: firstValue(option.fare_basis, 'Fare basis not supplied')
  }
}

// Normalizes current and legacy n8n responses without guessing a transport mode.
function normalizeResult(data) {
  const parseObject = value => {
    if (typeof value !== 'string') return value
    const cleaned = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    try { return JSON.parse(cleaned) } catch { return value }
  }

  let root = parseObject(data)
  for (let i = 0; i < 5; i += 1) {
    const nested = parseObject(root?.data ?? root?.body ?? root?.output)
    if (!nested || nested === root || typeof nested !== 'object') break
    root = nested
  }

  let decision = root?.decision || root?.final_decision || root
  if (typeof decision === 'string') decision = parseObject(decision)
  if (decision?.final_decision && typeof decision.final_decision === 'object') decision = { ...decision, ...decision.final_decision }

  const rec = firstValue(decision?.final_recommendation, decision?.selected_option, decision?.recommended_option, decision?.recommendation_summary, decision?.recommendation) || {}
  const rawOptions = asArray(firstValue(decision?.travel_options_compared, decision?.comparison_options, decision?.options_compared, decision?.alternatives, []))
  const classified = rawOptions.map((item, index) => ({ item, mode: inferTransport(item), index }))
  const trains = classified.filter(x => x.mode === 'train').map(x => normalizeTrain(x.item, x.index))
  const flights = classified.filter(x => x.mode === 'flight').map(x => normalizeFlight(x.item, x.index))
  const unknownOptions = classified.filter(x => x.mode === 'unknown').map(x => ({ ...x.item, _key: x.item.id || x.index, type: 'unknown' }))

  const recMode = inferTransport(rec)
  const recTrain = recMode === 'train'
  const recName = firstValue(rec.train_name, rec.recommended_train_name, rec.flight_name, rec.airline_name, rec.airline, rec.provider, rec.name)
  const recFareValue = firstValue(rec.observed_fare, rec.observed_fare_per_passenger, rec.price?.amount, rec.price, rec.fare)
  const recFare = Number(recFareValue)
  const recDuration = firstValue(rec.journey_duration_minutes, rec.duration_minutes, rec.journey_duration, rec.duration)
  const recommended = {
    type: recMode,
    name: recName || (recMode === 'train' ? 'Train recommendation' : recMode === 'flight' ? 'Flight recommendation' : 'Recommendation details not supplied'),
    airline: recName || (recMode === 'train' ? 'Train recommendation' : 'Flight recommendation'),
    number: firstValue(rec.train_number, rec.recommended_train_number, rec.flight_number, ''),
    price: recFareValue !== null && Number.isFinite(recFare) && recFare > 0 ? recFare : null,
    totalPrice: Number(firstValue(rec.calculated_observed_passenger_fare, rec.calculated_observed_fare, 0)) || 0,
    duration: typeof recDuration === 'number' ? durationLabel(recDuration) : (recDuration || 'Not supplied'),
    departure: firstValue(rec.departure_time, rec.departure, 'Not supplied'),
    arrival: firstValue(rec.arrival_time, rec.arrival, 'Not supplied'),
    from: firstValue(rec.origin_station, rec.departure_location, rec.departure_station, rec.origin, 'Not supplied'),
    to: firstValue(rec.destination_station, rec.arrival_location, rec.arrival_station, rec.destination, 'Not supplied'),
    selectedClass: firstValue(rec.selected_class, rec.selected_train_class, rec.train_class, rec.class, ''),
    availability: firstValue(rec.train_availability_information?.status, rec.availability_status, rec.train_availability_status, rec.availability?.status, rec.availability, ''),
    fareBasis: firstValue(rec.fare_basis, 'Fare basis not supplied'),
    passengers: Number(firstValue(rec.passengers, root?.travel_summary?.passengers, 1))
  }

  const hasRecommendation = Boolean(recName || recommended.number || recommended.price)
  const options = [...trains, ...flights]
  if (!options.length && hasRecommendation) {
    if (recMode === 'train') trains.push(normalizeTrain(rec, 'recommended'))
    else if (recMode === 'flight') flights.push(normalizeFlight(rec, 'recommended'))
    options.push(...trains, ...flights)
  }

  const connectionData = decision?.connecting_flight_evaluation || root?.connecting_flight_evaluation || {}
  const connections = asArray(connectionData.cheapest_connections).map((c, index) => {
    const totalFare = firstValue(c.total_fare, c.combined_observed_fare, c.observed_fare, c.fare)
    const totalMinutes = firstValue(c.total_duration_minutes, c.total_journey_minutes, c.journey_duration_minutes)
    const transferMinutes = firstValue(c.transfer_duration_minutes, c.transfer_time_minutes, c.transfer_minutes)
    return {
      ...c,
      _key: c.route_id || `${c.route || c.hub || 'connection'}-${index}`,
      total_fare: totalFare,
      observed_fare: totalFare,
      total_duration_minutes: totalMinutes,
      journey_duration_minutes: totalMinutes,
      transfer_duration_minutes: transferMinutes,
      route: c.route || c.connection_route || [c.origin, c.hub, c.destination].filter(Boolean).join(' → ')
    }
  })

  const count = Number(firstValue(connectionData.routes_found, connectionData.connection_routes_found, decision?.option_counts?.connecting_flight_combinations_found, 0)) || 0
  return {
    recommended,
    hasRecommendation,
    budgetStatus: typeof decision?.budget_status === 'string' ? decision.budget_status : decision?.budget_status?.status || decision?.budget_analysis?.status || 'Budget status not supplied by workflow.',
    verdict: decision?.final_verdict || decision?.verdict || 'The workflow returned results. Review the source details before booking.',
    warnings: asArray(decision?.important_warnings || decision?.warnings),
    flights,
    trains,
    options,
    unknownOptions,
    connections,
    connectionCount: count,
    optionCounts: decision?.option_counts || {},
    raw: data
  }
}

function Recommendations({ results, lastSearch, mode, onSave, onSearch }) {
  const r = results || { recommended: { type: 'unknown', name: 'No live recommendation', price: null }, hasRecommendation: false, budgetStatus: 'Not available', verdict: 'Run a live search to retrieve provider results.', warnings: [], flights: [], trains: [], options: [], connections: [] }
  const isTrain = r.recommended.type === 'train'
  const options = r.options || []
  const flights = r.flights || []
  const trains = r.trains || []
  const connections = r.connections || []

  return <>
    <PageHeading eyebrow="YOUR AI TRAVEL TEAM" title="Travel recommendations" description="A clear comparison of direct trains, direct flights and connecting-flight combinations." action={<button className="btn-primary" onClick={onSearch}><Plus size={16}/> New search</button>}/>
    <div className={`data-banner ${mode==='live'?'live':'error'}`}><div>{mode==='live'?<ShieldCheck size={18}/>:<CircleHelp size={18}/>}</div><span><b>{mode==='live'?'Live workflow response':mode==='error'?'Live search failed':'No live search yet'}</b><small>{mode==='live'?'Results received from your n8n search webhook.':mode==='error'?r.error || 'No live results were received. No sample prices are being shown.':'Start a search to retrieve actual availability and prices from connected providers.'}</small></span></div>

    <div className="recommend-grid">
      <div className="panel recommend-main">
        <div className="recommend-tag"><Sparkles size={14}/> FAREHAWK RECOMMENDS</div>
        {r.hasRecommendation ? <>
          <div className="recommend-airline">
            <div className="airline-logo">{isTrain ? <TrainFront size={25}/> : r.recommended.type === 'flight' ? <Plane size={25}/> : <Compass size={25}/>}</div>
            <div><h2>{r.recommended.name}</h2><p>{isTrain ? 'Train recommendation' : r.recommended.type === 'flight' ? 'Flight recommendation' : 'Travel recommendation'}{r.recommended.number ? ` · ${r.recommended.number}` : ''} · {r.recommended.duration}</p></div>
            <span className={`transport-badge ${isTrain?'train':'flight'}`}>{isTrain ? 'TRAIN' : r.recommended.type === 'flight' ? 'FLIGHT' : 'MODE NOT IDENTIFIED'}</span>
          </div>
          <div className="recommend-price">{r.recommended.price !== null ? fmt(r.recommended.price) : 'Price not returned'} <small>observed fare per passenger · {r.recommended.currency || 'INR'}</small></div>
          {r.recommended.totalPrice > 0 && <p className="muted" style={{fontSize:11,margin:'5px 0'}}>Calculated observed total for {r.recommended.passengers} passenger(s): <b>{fmt(r.recommended.totalPrice)}</b></p>}
          <div className="route-strip"><div><small>FROM</small><b>{r.recommended.from || lastSearch?.originStation || lastSearch?.origin || '—'}</b></div><ArrowRight size={18}/><div><small>TO</small><b>{r.recommended.to || lastSearch?.destinationStation || lastSearch?.destination || '—'}</b></div><div className="route-date"><small>DEPARTURE</small><b>{formatDate(lastSearch?.departureDate || '')}</b></div></div>
          <div className="recommend-actions"><button className="btn-primary" onClick={onSave}><Plus size={16}/> Save & monitor this trip</button><span><ShieldCheck size={14}/> No booking has been made</span></div>
        </> : <div className="recommend-empty"><Compass size={25}/><h3>No final recommendation returned</h3><p>The workflow did not select a train or flight for this search. Review the available options below; no fare has been invented.</p></div>}
      </div>
      <div className="panel budget-panel"><div className="panel-head"><div><h3>Budget check</h3><p>Against your entered limit</p></div><Wallet size={19} className="muted-icon"/></div><div className="budget-number">{lastSearch?.budget ? fmt(lastSearch.budget) : 'Not supplied'}</div><div className="budget-status"><span className="status-dot warning-dot"/> {r.budgetStatus}</div><div className="target-box"><span>Target price</span><b>{lastSearch?.targetPrice ? fmt(lastSearch.targetPrice) : 'Not supplied'}</b></div>{r.recommended.selectedClass && <div className="target-box"><span>Selected class</span><b>{r.recommended.selectedClass}</b></div>}{r.recommended.availability && <div className="target-box"><span>Provider availability</span><b>{r.recommended.availability}</b></div>}</div>
    </div>

    <div className="section-heading"><div><h2>Direct train options</h2><p>Rail results returned by the connected train provider.</p></div><span className="section-count"><TrainFront size={14}/>{trains.length} trains</span></div>
    {trains.length ? <div className="option-list">{trains.map((train,i)=><TrainCard key={train._key || i} train={train}/>)}</div> : <div className="empty-panel compact-empty"><TrainFront size={22}/><b>No direct train options returned</b><p>No train comparison records were supplied for this search.</p></div>}

    <div className="section-heading"><div><h2>Direct flight options</h2><p>Non-connecting flight itineraries returned by the flight provider.</p></div><span className="section-count"><Plane size={14}/>{flights.length} flights</span></div>
    {flights.length ? <div className="option-list">{flights.map((flight,i)=><FlightCard key={flight._key || i} flight={flight}/>)}</div> : <div className="empty-panel compact-empty"><Plane size={22}/><b>No direct flight options returned</b><p>No direct flight comparison records were supplied for this search. Connecting candidates are shown separately below when available.</p></div>}

    {r.unknownOptions?.length > 0 && <div className="data-note"><CircleHelp size={16}/><span>{r.unknownOptions.length} option(s) were returned without a recognizable train/flight type. They are not being mislabeled.</span></div>}

    <div className="section-heading"><div><h2>Connecting flight candidates</h2><p>{r.connectionCount.toLocaleString('en-IN')} candidate combinations found. These are separate-ticket combinations, not confirmed through-ticket bookings.</p></div><span className="section-count"><Plane size={14}/>{connections.length} shown</span></div>
    {connections.length ? <div className="connection-list">{connections.slice(0,10).map((c,i)=><ConnectionCard key={c._key || i} connection={c}/>)}</div> : <div className="empty-panel compact-empty"><Plane size={22}/><b>No connecting-flight candidates returned</b><p>The workflow did not return any validated connecting-flight combinations for this search.</p></div>}

    <div className="panel verdict-panel"><div className="verdict-heading"><div className="feature-icon purple"><Sparkles size={18}/></div><div><h3>AI final verdict</h3><p>Travel Decision Agent</p></div></div><p>{r.verdict}</p>{r.warnings?.length>0 && <div className="warnings"><b>Important warnings</b><ul>{r.warnings.map((w,i)=><li key={i}>{typeof w==='string'?w:JSON.stringify(w)}</li>)}</ul></div>}</div>
  </>
}

function TrainCard({ train }) {
  return <article className="transport-card train-option-card">
    <div className="transport-icon train"><TrainFront size={22}/></div>
    <div className="transport-main"><div className="transport-title"><b>{train.name || train.train_name || 'Train name not supplied'}</b><span className="transport-badge train">TRAIN</span></div><p>Train no. {train.number || 'Not supplied'} · {train.selectedClass || 'Class not supplied'}</p><small>{train.from || 'Origin not supplied'} → {train.to || 'Destination not supplied'} · {train.fareBasis || 'Fare basis not supplied'}</small></div>
    <div className="transport-detail"><b>{train.departure || 'Not supplied'}</b><small>Departure</small></div>
    <div className="transport-detail"><b>{train.arrival || 'Not supplied'}</b><small>Arrival</small></div>
    <div className="transport-detail"><b>{train.availability || 'Not supplied'}</b><small>Provider availability</small></div>
    <div className="transport-fare"><b>{train.price !== null && train.price !== undefined ? fmt(train.price) : 'Fare not returned'}</b><small>Observed fare / passenger</small></div>
  </article>
}

function FlightCard({ flight }) {
  return <article className="transport-card flight-option-card">
    <div className="transport-icon flight"><Plane size={22}/></div>
    <div className="transport-main"><div className="transport-title"><b>{flight.airline || 'Airline not supplied'}</b><span className="transport-badge flight">FLIGHT</span></div><p>Flight no. {flight.flightNumber || flight.number || 'Not supplied'}</p><small>{flight.from || 'Origin not supplied'} → {flight.to || 'Destination not supplied'}</small></div>
    <div className="transport-detail"><b>{flight.departure || 'Not supplied'}</b><small>Departure</small></div>
    <div className="transport-detail"><b>{flight.arrival || 'Not supplied'}</b><small>Arrival</small></div>
    <div className="transport-detail"><b>{flight.duration || 'Not supplied'}</b><small>Journey duration</small></div>
    <div className="transport-fare"><b>{flight.price !== null && flight.price !== undefined ? fmt(flight.price) : 'Fare not returned'}</b><small>Observed fare · {flight.currency || 'INR'}</small></div>
  </article>
}

function ConnectionCard({ connection }) {
  const first = connection.first_leg || {}
  const second = connection.second_leg || {}
  const fare = firstValue(connection.total_fare, connection.combined_observed_fare, connection.observed_fare, connection.fare)
  const duration = firstValue(connection.total_duration_minutes, connection.total_journey_minutes, connection.journey_duration_minutes)
  const transfer = firstValue(connection.transfer_duration_minutes, connection.transfer_time_minutes, connection.transfer_minutes)
  return <article className="connection-card">
    <div className="connection-head"><div className="transport-icon flight"><Plane size={22}/></div><div className="connection-route"><b>{connection.route || 'Connecting route'}</b><small>1 stop via {connection.hub || 'intermediate airport'} · Separate-ticket combination</small></div><span className="transport-badge flight">CONNECTING FLIGHT</span><div className="connection-fare"><b>{fare !== null && fare !== undefined ? fmt(fare) : 'Combined fare not supplied'}</b><small>Combined observed fare</small></div></div>
    <div className="connection-legs"><div><span>LEG 1 · {first.flight_numbers?.join(', ') || 'Flight number not supplied'}</span><b>{dateTimeLabel(first.departure)} → {dateTimeLabel(first.arrival)}</b><small>{first.observed_fare != null ? fmt(first.observed_fare) : 'Leg fare not supplied'} · {first.price_status || 'Price status not supplied'}</small></div><div className="connection-transfer"><Clock3 size={15}/><b>{transfer != null ? durationLabel(transfer) : 'Not supplied'}</b><small>Transfer time</small></div><div><span>LEG 2 · {second.flight_numbers?.join(', ') || 'Flight number not supplied'}</span><b>{dateTimeLabel(second.departure)} → {dateTimeLabel(second.arrival)}</b><small>{second.observed_fare != null ? fmt(second.observed_fare) : 'Leg fare not supplied'} · {second.price_status || 'Price status not supplied'}</small></div><div className="connection-total"><b>{duration != null ? durationLabel(duration) : 'Not supplied'}</b><small>Total journey duration</small></div></div>
    <div className="connection-warning"><ShieldCheck size={14}/>{connection.booking_warning || 'Separate tickets: through-ticket protection and final checkout price are not verified.'}</div>
  </article>
}

function ComparePage({ results }) {
  const flights = results?.flights || []
  const trains = results?.trains || []
  return <>
    <PageHeading eyebrow="MAKE AN INFORMED CHOICE" title="Compare your routes" description="Compare flight and train options using only information returned by your connected providers."/>
    <div className="compare-summary"><div><Plane size={18}/><b>{flights.length} flight options</b></div><div><TrainFront size={18}/><b>{trains.length} train options</b></div><span>Only options returned by the live workflow are shown.</span></div>
    <div className="section-heading"><div><h2>Flights</h2><p>Observed provider fares</p></div><span className="neutral-chip">INR</span></div>
    {flights.length ? <div className="flight-list">{flights.map((f,i)=><FlightCard key={f._key || i} flight={f} index={i}/>)}</div> : <div className="empty-panel"><Plane size={24}/><b>No flight options returned</b><p>The workflow did not return direct flight options for this search.</p></div>}
    <div className="section-heading"><div><h2>Trains</h2><p>Schedule and fare information returned by RailCore</p></div></div>
    {trains.length ? trains.map((t,i)=><TrainCard key={t._key || i} train={t}/>) : <div className="empty-panel"><TrainFront size={25}/><b>No train comparison list returned</b><p>If a train is recommended, it will still appear on the AI recommendations page.</p></div>}
  </>
}

function Monitoring({ searches, onToggle, onRemove, onAdd, onExport }) {
  return <>
    <PageHeading eyebrow="AUTOMATED FARE TRACKING" title="Your monitored journeys" description="Keep track of saved trips and the latest observed fares." action={<button className="btn-primary" onClick={onAdd}><Plus size={16}/> Add journey</button>}/>
    <div className="monitor-note"><Clock3 size={18}/><div><b>Scheduled monitoring</b><p>Your n8n monitor is configured to check active searches every two hours when the workflow is published and running.</p></div><span className="status-chip">Check your n8n workflow status</span></div>
    <div className="panel table-panel"><div className="panel-head"><div><h3>Saved searches</h3><p>{searches.length} journey(s) in this browser's watchlist</p></div><button className="subtle-btn" onClick={onExport}><Download size={15}/> Export JSON</button></div>{searches.length ? <div className="table-scroll"><table><thead><tr><th>JOURNEY</th><th>DEPARTURE</th><th>OBSERVED FARE</th><th>PRICE TARGET</th><th>LAST CHECKED</th><th>STATUS</th><th></th></tr></thead><tbody>{searches.map(s=><tr key={s.id}><td><b>{s.origin} → {s.destination}</b><small>{s.id} · {s.passengers} passenger(s)</small></td><td>{formatDate(s.departureDate)}</td><td><b>{fmt(s.currentPrice)}</b><small>{s.airline || 'Provider not supplied'}</small></td><td>{fmt(s.targetPrice)}</td><td>{s.lastChecked ? new Date(s.lastChecked).toLocaleString('en-IN') : 'Not checked'}</td><td><span className={`status-chip ${s.active?'on':'off'}`}>{s.active?'Active':'Paused'}</span></td><td><div className="row-actions"><button title={s.active?'Pause':'Resume'} onClick={()=>onToggle(s.id)}>{s.active?'Pause':'Resume'}</button><button title="Remove" onClick={()=>onRemove(s.id)}><X size={15}/></button></div></td></tr>)}</tbody></table></div> : <Empty text="No journeys saved yet. Start a search to add one."/>}</div>
    <div className="panel safety-panel"><ShieldCheck size={20}/><div><b>Honest fare monitoring</b><p>The first successful observation is a baseline, not a price drop. Alerts should only be sent after a later, genuine decrease or target-price condition.</p></div></div>
  </>
}

function HistoryPage({ history, searches, loading, dataError }) {
  const [selected, setSelected] = useState('all')
  const visible = selected === 'all' ? history : history.filter(row => row.searchId === selected)
  const fares = visible.map(row => row.price).filter(value => Number.isFinite(value) && value > 0)
  const lowest = fares.length ? Math.min(...fares) : null
  const latest = visible.length ? visible[visible.length - 1].price : null
  return <>
    <PageHeading eyebrow="REAL FARE OBSERVATIONS" title="Price history" description="Review fares actually returned by your connected providers and stored against your account. Search requests alone are not treated as historical prices."/>
    {dataError && <div className="history-disclaimer"><CircleHelp size={17}/><p><b>Setup required:</b> {dataError}</p></div>}
    <div className="history-top"><div className="panel history-metric"><span>Lowest observed fare</span><b>{lowest !== null ? fmt(lowest) : '—'}</b><small>Only real stored observations</small></div><div className="panel history-metric"><span>Latest observation</span><b>{latest !== null ? fmt(latest) : '—'}</b><small>{visible.length ? visible[visible.length - 1].route : 'No observation available'}</small></div><div className="panel history-metric"><span>Observation records</span><b>{loading ? '…' : visible.length}</b><small>Loaded from your Supabase account</small></div></div>
    <section className="panel history-chart-panel"><div className="panel-head"><div><h3>Observed fare trend</h3><p>Each point represents a saved live fare observation.</p></div><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="all">All journeys</option>{searches.map(s=><option key={s.id} value={s.id}>{s.origin} → {s.destination}</option>)}</select></div>
      {loading ? <Empty text="Loading real price observations…"/> : visible.length ? <><div className="history-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={visible}><defs><linearGradient id="historyFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#16a36a" stopOpacity={0.18}/><stop offset="100%" stopColor="#16a36a" stopOpacity={0.01}/></linearGradient></defs><CartesianGrid stroke="#edf1f6" strokeDasharray="4 5" vertical={false}/><XAxis dataKey="date" axisLine={false} tickLine={false}/><YAxis axisLine={false} tickLine={false} tickFormatter={v=>`₹${Math.round(v/1000)}k`}/><Tooltip formatter={v=>fmt(v)} labelFormatter={(label, rows)=>rows?.[0]?.payload?.route || label}/><Area type="monotone" dataKey="price" stroke="#16a36a" strokeWidth={2.5} fill="url(#historyFill)"/></AreaChart></ResponsiveContainer></div><div className="chart-foot"><span><i className="legend-dot green-dot"/> Actual observed fare</span><span>{visible.length} record(s)</span></div></> : <div className="empty-data"><div className="empty-data-icon"><Activity size={22}/></div><b>No real price observations available</b><p>{searches.length ? 'Your saved searches do not yet have stored fare observations. Run another live search after applying the price-observation database migration.' : 'You have no saved travel searches yet. Search flights or trains to begin collecting actual fare observations.'}</p></div>}
    </section>
    {visible.length > 0 && <section className="panel table-panel"><div className="panel-head"><div><h3>Observation records</h3><p>Source data stored for your account</p></div></div><div className="table-scroll"><table><thead><tr><th>ROUTE</th><th>OBSERVED DATE</th><th>TRANSPORT</th><th>FARE</th></tr></thead><tbody>{visible.map((row,index)=><tr key={`${row.searchId}-${index}`}><td><b>{row.route}</b></td><td>{row.date}</td><td>{row.transportType || 'Not supplied'}</td><td><b>{fmt(row.price)}</b></td></tr>)}</tbody></table></div></section>}
    <div className="history-disclaimer"><ShieldCheck size={17}/><p><b>No dummy data:</b> This page never generates sample fare points. If your providers or database have not supplied observations, it remains empty and explains what is missing.</p></div>
  </>
}

function SettingsPage({ mode, configured }) {
  const entries = [['Search travel webhook','search'],['Save search webhook','save'],['List searches webhook','searches'],['Price history webhook','history'],['Alerts webhook','alerts']]
  return <>
    <PageHeading eyebrow="PREFERENCES & CONNECTIONS" title="Settings" description="Review the connections used by your FareHawk workspace."/>
    <div className="settings-grid"><section className="panel settings-panel"><div className="panel-head"><div><h3>Backend connections</h3><p>Webhook URLs are read from your local environment file.</p></div><Activity size={19} className="muted-icon"/></div>{entries.map(([label,key])=><div className="connection-row" key={key}><div><b>{label}</b><small>VITE_N8N_{key.toUpperCase()}_WEBHOOK</small></div><span className={`connection-status ${configured[key]?'connected':'missing'}`}><i/>{configured[key]?'Configured':'Not configured'}</span></div>)}<div className="settings-tip"><CircleHelp size={17}/><p>Use published n8n production webhook URLs. Restart Vite after changing <code>.env</code>. Provider API keys and service-role credentials must remain server-side.</p></div></section><section className="panel settings-panel"><div className="panel-head"><div><h3>Data integrity</h3><p>How FareHawk handles missing provider data</p></div><ShieldCheck size={19} className="muted-icon"/></div><div className="mode-card"><div className="mode-icon"><Gauge size={20}/></div><div><b>{mode === 'live' ? 'Live response received' : 'Waiting for live search'}</b><p>Overview and price history use the authenticated user's Supabase records. No placeholder fares are generated.</p></div></div><div className="settings-tip"><ShieldCheck size={17}/><p>Supabase Row Level Security must be enabled on user-owned tables. n8n requests should include the current Supabase access token.</p></div></section></div>
  </>
}

function Empty({ text }) { return <div className="empty-state"><Compass size={23}/><p>{text}</p></div> }

export default App
