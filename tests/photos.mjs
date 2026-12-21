// Node 24. Substitute Firestore and Storage responses without using credentials.
import assert from 'node:assert/strict'
let handler,role,allowed=true,stores=0
const origin='https://example.org'
globalThis.Deno={env:{get:k=>k==='APP_ORIGIN'?origin:'demo'},serve:f=>handler=f}
globalThis.fetch=async url=>{
  if (url.includes('firestore.googleapis.com')) {
    if (!allowed) return new Response(null,{status:403})
    return Response.json({fields:{owner:{stringValue:'staff1'},role:{stringValue:role}}})
  }
  stores++
  return new Response(null,{status:200})
}
await import('../supabase/functions/site-photo/index.ts')
async function request(method,uid='staff1') {
  const token='a.'+Buffer.from(JSON.stringify({sub:uid})).toString('base64url')+'.z'
  const req=new Request('https://example.org/?site=abcdefghijklmnopqrst&slot=1',{
    method, headers:{origin,authorization:'Bearer '+token,'Content-Length':'3'},
    body:method==='POST'?new Uint8Array([255,216,255]):undefined})
  return (await handler(req)).status
}
role='viewer'
assert.equal(await request('DELETE'),403)
assert.equal(await request('POST'),403)
role='editor'
assert.equal(await request('POST','staff2'),403)
allowed=false
assert.equal(await request('GET'),403)
assert.equal(stores,0)
allowed=true
assert.equal(await request('POST'),204)
role='admin'
assert.equal(await request('DELETE','staff2'),204)
role='viewer'
assert.equal(await request('GET'),200)
console.log('photo checks passed')
