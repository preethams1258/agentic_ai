import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import App from './App.jsx'
import './styles.css'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null

function AuthScreen() {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('')
    try {
      if (mode === 'signup') {
        if (password !== confirmPassword) throw new Error('Passwords do not match.')
        if (!/^\+[1-9]\d{7,14}$/.test(phone.trim())) throw new Error('Enter your mobile number with country code, e.g. +919876543210.')
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { data: { full_name: name.trim(), phone_number: phone.trim() }, emailRedirectTo: window.location.origin }
        })
        if (error) throw error
        setMessage(data.session ? 'Account created. Welcome to FareHawk!' : 'Account created. Check your email to confirm your address, then sign in.')
        if (!data.session) setMode('login')
      } else if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
        if (error) throw error
        setMessage('Password reset link sent. Check your inbox.')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (err) { setError(err.message || 'Authentication failed. Please try again.') }
    finally { setBusy(false) }
  }

  return <main className="auth-screen">
    <section className="auth-visual"><div className="auth-brand"><span className="auth-brand-mark">✈</span><span>FAREHAWK <b>AI</b></span></div><div className="auth-visual-copy"><span className="auth-kicker">INTELLIGENT TRAVEL PLATFORM</span><h1>Every journey.<br/><em>Smarter decisions.</em></h1><p>Compare flights and trains, uncover better routes, and keep an eye on fares — all in one place.</p><div className="auth-route-art"><div className="auth-route-line"/><span className="auth-route-pin start">BLR</span><span className="auth-route-plane">✈</span><span className="auth-route-pin end">DEL</span></div></div><div className="auth-visual-foot">TRAVEL SMARTER WITH FAREHAWK AI</div></section>
    <section className="auth-panel"><div className="auth-form-wrap"><div className="auth-mobile-brand">✈ FAREHAWK <b>AI</b></div><span className="auth-kicker">YOUR TRAVEL WORKSPACE</span><h2>{mode === 'signup' ? 'Create your account' : mode === 'reset' ? 'Reset your password' : 'Welcome back'}</h2><p className="auth-subtitle">{mode === 'signup' ? 'Join FareHawk and make every trip count.' : mode === 'reset' ? 'We’ll email you a secure reset link.' : 'Sign in to continue to your FareHawk workspace.'}</p>
      <form onSubmit={submit} className="auth-form">
        {mode === 'signup' && <><label>Full name<input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name" autoComplete="name" required/></label><label>Mobile number<input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+919876543210" autoComplete="tel" required/></label></>}
        <label>Email address<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required/></label>
        {mode !== 'reset' && <label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={8} required/></label>}
        {mode === 'signup' && <label>Confirm password<input type="password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Re-enter your password" autoComplete="new-password" minLength={8} required/></label>}
        {mode === 'login' && <button type="button" className="auth-text-button forgot" onClick={()=>{setMode('reset');setError('');setMessage('')}}>Forgot password?</button>}
        {error && <div className="auth-alert error">{error}</div>}{message && <div className="auth-alert success">{message}</div>}
        <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'} <span>→</span></button>
      </form>
      <div className="auth-switch">{mode === 'login' ? <>New to FareHawk? <button onClick={()=>{setMode('signup');setError('');setMessage('')}}>Create an account</button></> : <>Already have an account? <button onClick={()=>{setMode('login');setError('');setMessage('')}}>Sign in</button></>}</div>
      {mode === 'reset' && <button className="auth-text-button back-login" onClick={()=>setMode('login')}>← Back to sign in</button>}
      <div className="auth-secure"> <span>⌑</span> Your account is protected by Supabase authentication.</div>
    </div></section>
  </main>
}

function Root() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!supabase) { setLoading(false); return }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => subscription.unsubscribe()
  }, [])
  if (!supabase) return <main className="auth-config"><div><h2>Connect Supabase to enable sign in</h2><p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to your <code>.env</code> file, then restart Vite.</p></div></main>
  if (loading) return <div className="auth-loading">Loading FareHawk…</div>
  if (!session) return <AuthScreen />
  return <App user={session.user} session={session} supabase={supabase} onSignOut={() => supabase.auth.signOut()} />
}

ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><Root /></React.StrictMode>)
