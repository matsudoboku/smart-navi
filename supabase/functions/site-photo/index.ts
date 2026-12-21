// The gateway expects a Supabase JWT. Verify Firebase credentials via Firestore instead.
const project = Deno.env.get('FIREBASE_PROJECT_ID')!
const storage = Deno.env.get('SUPABASE_URL')! + '/storage/v1/object'
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const origin = Deno.env.get('APP_ORIGIN')!
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization,content-type,apikey',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff'
}
const reply = (status: number) => new Response(null, {status,headers})
Deno.serve(async req => {
  if (req.headers.get('origin') !== origin) return reply(403)
  if (req.method === 'OPTIONS') return reply(204)
  const params = new URL(req.url).searchParams
  const site = params.get('site') || ''
  const slot = params.get('slot') || ''
  if (!/^[a-zA-Z0-9]{20}$/.test(site) || !/^[012]$/.test(slot)) return reply(400)
  const authorization = req.headers.get('authorization') || ''
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) return reply(401)
  try {
    // Only use the subject after Firestore has accepted this same token for both reads.
    const get = async (path: string) => {
      const url = 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/'
      const res = await fetch(url + path, {headers:{authorization}})
      if (!res.ok) return null
      return (await res.json()).fields
    }
    const record = await get('sites/' + site)
    if (!record) return reply(403)
    const payload = authorization.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
    const uid = JSON.parse(atob(payload)).sub
    if (typeof uid !== 'string' || !/^[\w-]{1,128}$/.test(uid)) return reply(403)
    const role = (await get('staff/' + uid))?.role?.stringValue
    if (!['viewer','editor','admin'].includes(role)) return reply(403)
    if (req.method !== 'GET' && role !== 'admin' &&
        !(role === 'editor' && record.owner.stringValue === uid)) return reply(403)
    const auth = {apikey:key, Authorization:'Bearer ' + key}
    if (!/^[\w-]{1,128}$/.test(record.owner.stringValue)) return reply(403)
    const folder = record.owner.stringValue + '/' + site
    const path = '/site-photos/' + folder + '/' + slot + '.jpg'
    if (req.method === 'GET') {
      const res = await fetch(storage + '/authenticated' + path, {headers:auth})
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}))
        return reply(res.status === 404 || String(detail.statusCode) === '404' ? 404 : 502)
      }
      return new Response(res.body,{headers:{...headers,'Content-Type':'image/jpeg'}})
    }
    if (req.method === 'DELETE') {
      const res = await fetch(storage + '/site-photos', {method:'DELETE',
        headers:{...auth,'Content-Type':'application/json'},
        body:JSON.stringify({prefixes:[folder + '/' + slot + '.jpg']})})
      return reply(res.ok ? 204 : 502)
    }
    if (req.method !== 'POST') return reply(405)
    const size = Number(req.headers.get('content-length'))
    if (!size || size > 307200) return reply(413)
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length !== size || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return reply(400)
    const res = await fetch(storage + path,{method:'POST',body:bytes,
      headers:{...auth,'Content-Type':'image/jpeg','x-upsert':'true','Cache-Control':'no-store'}})
    return reply(res.ok ? 204 : 502)
  } catch { return reply(502) }
})
