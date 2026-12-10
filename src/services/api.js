const endpoints = {
  search: import.meta.env.VITE_N8N_SEARCH_WEBHOOK,
  save: import.meta.env.VITE_N8N_SAVE_SEARCH_WEBHOOK || import.meta.env.VITE_N8N_SAVE_WEBHOOK,
  searches: import.meta.env.VITE_N8N_SEARCHES_WEBHOOK,
  history: import.meta.env.VITE_N8N_HISTORY_WEBHOOK,
  alerts: import.meta.env.VITE_N8N_ALERTS_WEBHOOK,
  chat: import.meta.env.VITE_N8N_CHAT_WEBHOOK
}

async function post(url, payload, accessToken) {
  if (!url) throw new Error('Webhook URL is not configured yet. Add it to your .env file.')
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(payload)
  })
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  return response.json()
}

async function get(url, accessToken) {
  if (!url) throw new Error('Webhook URL is not configured yet. Add it to your .env file.')
  const response = await fetch(url, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} })
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  return response.json()
}

export const api = {
  search: (payload, token) => post(endpoints.search, payload, token),
  saveSearch: (payload, token) => post(endpoints.save, payload, token),
  getSearches: token => get(endpoints.searches, token),
  getHistory: (payload, token) => post(endpoints.history, payload, token),
  getAlerts: token => get(endpoints.alerts, token),
  chat: (payload, token) => post(endpoints.chat, payload, token),
  configured: Object.fromEntries(Object.entries(endpoints).map(([k, v]) => [k, Boolean(v)]))
}
