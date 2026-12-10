// No fabricated saved trips or fare history. These lists populate from real user searches.
export const initialSearches = []
export const priceHistory = []
export const sampleFlights = []

export const fmt = n => n === null || n === undefined || n === '' ? 'Not supplied' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n))
export const formatDate = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
