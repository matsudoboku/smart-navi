import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing'
import {writeBatch,getDocs,collection,doc,getDoc,setDoc,serverTimestamp,updateDoc,deleteDoc} from 'firebase/firestore'
import {readFileSync} from 'node:fs'
const env = await initializeTestEnvironment({projectId:'demo-navi',firestore:{
  host:'127.0.0.1',port:8767,rules:readFileSync('firestore.rules','utf8')}})
try {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore()
    for(const [uid,role] of Object.entries({a:'editor',b:'editor',v:'viewer',boss:'admin'}))
      await setDoc(doc(db,'staff',uid),{role})
  })
  const db=uid=>env.authenticatedContext(uid,{firebase:{sign_in_provider:'password'}}).firestore()
  const site=d=>doc(d,'sites','abcdefghijklmnopqrst')
  const own=site(db('a')), admin=site(db('boss')), viewer=site(db('v'))
  const data={lat:35,lng:137,note:'test',kind:'道路損傷',state:'未対応',owner:'a',updated:serverTimestamp()}
  await assertFails(setDoc(doc(db('b'),'staff','b'),{role:'admin'}))
  await assertFails(setDoc(viewer,{...data,owner:'v'}))
  await assertFails(setDoc(own,{...data,owner:'b'}))
  const profile=uid=>doc(db(uid),'displayNames','a')
  await assertFails(setDoc(profile('a'),{name:'本人'}))
  await assertFails(setDoc(profile('boss'),{name:'氏名',email:'hidden'}))
  await setDoc(profile('boss'),{name:'山田'})
  if ((await getDoc(profile('v'))).data().name!=='山田') throw Error('name')
  await assertFails(getDoc(profile('outsider')))
  await assertFails(getDoc(doc(db('v'),'staff','a')))
  await setDoc(own,data)
  const guest=env.unauthenticatedContext().firestore()
  await getDoc(doc(guest,'features/enrollment'))
  const applicant=(uid,verified=true,email='test@example.org')=>env.authenticatedContext(uid,{
    firebase:{sign_in_provider:'password'},email,email_verified:verified}).firestore()
  const entry=(d,id='new')=>doc(d,'applications',id)
  const info={name:'職員',email:'test@example.org',created:serverTimestamp(),status:'pending'}
  const person=applicant('new'), boss=db('boss')
  await assertFails(setDoc(entry(applicant('new',false)),info))
  await assertFails(setDoc(entry(person),{...info,email:'other@example.org'}))
  await assertFails(setDoc(entry(person),{...info,status:'approved'}))
  await setDoc(entry(person),info)
  await assertFails(getDoc(site(person)))
  await assertFails(getDoc(entry(db('a'))))
  await assertFails(getDocs(collection(person,'applications')))
  await getDocs(collection(boss,'applications'))
  const approve=(d,role,id='new')=>{
    const batch=writeBatch(d)
    batch.update(entry(d,id),{status:'approved'})
    batch.set(doc(d,'staff',id),{email:info.email,role})
    return batch.commit()
  }
  await assertFails(approve(person,'editor'))
  await assertFails(approve(boss,'admin'))
  await approve(boss,'editor')
  await getDoc(site(person))
  await assertFails(getDoc(site(applicant('new',true,'changed@example.org'))))
  await setDoc(entry(applicant('denied'),'denied'),info)
  await updateDoc(entry(boss,'denied'),{status:'rejected'})
  await assertFails(approve(boss,'viewer','denied'))
  await assertFails(getDoc(site(applicant('denied'))))
  await assertFails(getDoc(site(env.unauthenticatedContext().firestore())))
  await assertFails(getDoc(site(db('outsider'))))
  await getDoc(viewer)
  const edit={state:'完了',updated:serverTimestamp()}
  await assertFails(updateDoc(own,{...edit,note:'a'.repeat(301)}))
  await assertFails(updateDoc(site(db('b')),edit))
  await updateDoc(own,edit)
  await assertFails(deleteDoc(viewer))
  await updateDoc(admin,edit)
  await deleteDoc(admin)
  console.log('rules passed')
} finally {await env.cleanup()}
