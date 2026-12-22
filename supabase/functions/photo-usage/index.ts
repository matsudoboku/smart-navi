import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6'
import postgres from 'npm:postgres@3.4.7'

const issuer = 'https://token.actions.githubusercontent.com'
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'))
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  max: 1, idle_timeout: 10, connect_timeout: 8, prepare: false
})
const reply = (status: number) => new Response(null, {status})

Deno.serve(async request => {
  if (request.method !== 'GET') return reply(405)
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply(401)
  try {
    const {payload} = await jwtVerify(token, keys, {
      issuer, audience: 'smart-navi-photo-usage', algorithms: ['RS256'],
      requiredClaims: ['exp'], maxTokenAge: '5m'
    })
    if (payload.repository_id !== '1229924808' ||
        payload.workflow_ref !== 'matsudoboku/smart-navi/.github/workflows/photo-check.yml@refs/heads/main' ||
        !['schedule','workflow_dispatch'].includes(String(payload.event_name))) return reply(403)
  } catch { return reply(401) }

  try {
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const bucket = await fetch(Deno.env.get('SUPABASE_URL') + '/storage/v1/bucket/site-photos', {
      headers: {apikey:key, authorization:'Bearer ' + key}, signal:AbortSignal.timeout(10000)
    })
    if (!bucket.ok || (await bucket.json()).public !== false) return reply(503)
    const [row] = await sql`
      select count(*)::int as files,
             count(metadata->>'size')::int as measured,
             coalesce(sum((metadata->>'size')::bigint),0)::text as bytes
      from storage.objects where bucket_id = 'site-photos'
    `
    const bytes = Number(row.bytes)
    if (row.files !== row.measured || !Number.isSafeInteger(bytes) || bytes < 0) return reply(503)
    return Response.json({files:row.files, bytes}, {headers:{'Cache-Control':'no-store'}})
  } catch { return reply(503) }
})
