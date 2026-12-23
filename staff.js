(async () => {
  const el = id => document.getElementById(id);
  const form = document.querySelector('.login-box');
  const config = window.staffConfig;
  const error = text => { el('msg').textContent = text; };
  if (!config?.firebase?.projectId) return error('職員用の接続設定が未完了です。');
  const base = 'https://www.gstatic.com/firebasejs/11.10.0/';
  const [{initializeApp}, authApi, dbApi] = await Promise.all(
    ['app','auth','firestore'].map(name => import(base + 'firebase-' + name + '.js'))
  );
  const app = initializeApp(config.firebase);
  const auth = authApi.getAuth(app);
  await authApi.setPersistence(auth, authApi.browserSessionPersistence);
  const {doc, collection, onSnapshot, serverTimestamp, setDoc, updateDoc, deleteDoc} = dbApi;
  const db = dbApi.getFirestore(app);
  const sites = collection(db,'sites');
  let user, role, markers, selected, position, stopStaff, stopSites;
  const dialog = el('site');
  const report = el('report');
  const records = new Map();
  const endpoint = config.photoEndpoint;
  const photosEnabled = /^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/(?:site-photo|swift-action)$/.test(endpoint);
  const button = el('loginButton');
  const reset = el('resetPassword');
  function authError(err) {
    const code = /^auth\/[a-z-]+$/.test(err?.code) ? err.code : 'unknown';
    const messages = {
      'auth/invalid-email': 'メールアドレスの形式を確認してください。',
      'auth/network-request-failed': '認証サーバーに接続できません。Chrome または Safari で開き、通信環境を確認してください。',
      'auth/too-many-requests': '一時的に制限されています。時間を置いて再試行してください。',
      'auth/operation-not-allowed': 'Firebase のメール／パスワード認証の設定を管理者に確認してください。',
      'auth/user-disabled': 'アカウントが停止されています。管理者にご連絡ください。',
      'auth/unauthorized-domain': 'このサイトのドメイン設定を管理者に確認してください。'
    };
    if (['auth/invalid-credential','auth/invalid-login-credentials','auth/wrong-password','auth/user-not-found'].includes(code)) {
      return error('メールアドレスまたはパスワードが一致しません。職員用の登録内容を確認してください。（auth/invalid-credential）');
    }
    error((messages[code] || '認証に失敗しました。管理者にエラーコードをお知らせください。') + '（' + code + '）');
  }
  reset.disabled = false;
  reset.onclick = async () => {
    if (!el('email').reportValidity() || !confirm('入力したメールアドレスに職員用パスワードの再設定メールを送りますか？')) return;
    reset.disabled = button.disabled = true;
    error('送信中…');
    try {
      await authApi.sendPasswordResetEmail(auth, el('email').value.trim());
      error('登録済みの場合は再設定メールが届きます。迷惑メールフォルダもご確認ください。');
    } catch (err) {
      if (err.code === 'auth/user-not-found') error('登録済みの場合は再設定メールが届きます。迷惑メールフォルダもご確認ください。');
      else authError(err);
    } finally {
      reset.disabled = button.disabled = false;
    }
  };
  button.disabled = false;
  const join = el('join');
  const name = el('realName');
  const email = el('email');
  const pw = el('pw');
  let registering = false;
  let signup;
  auth.languageCode = 'ja';
  join.disabled = false;
  join.onclick = async () => {
    if (!registering) {
      join.disabled = reset.disabled = button.disabled = true;
      error("利用申請の接続を確認中…");
      try {
        await dbApi.getDocFromServer(doc(db,'features','enrollment'));
      } catch {
        error('利用申請の接続を確認できません。通信または管理者のルール設定をご確認ください。');
        return;
      } finally { join.disabled = reset.disabled = button.disabled = false; }
    }
    registering = !registering;
    el('loginTitle').textContent = registering ? '新規利用申請' : '職員ログイン（試験版）';
    button.textContent = registering ? '確認メールを送信' : 'ログイン';
    join.textContent = registering ? 'ログインに戻る' : '新規利用申請';
    reset.hidden = registering;
    pw.value = '';
    pw.autocomplete = registering ? 'new-password' : 'current-password';
    pw.minLength = registering ? 12 : 1;
    pw.placeholder = registering ? 'パスワード（12文字以上）' : 'パスワード';
    error(registering ? 'メール確認後に氏名を入力して申請します。' : '');
  };
  async function register() {
    const credential = await authApi.createUserWithEmailAndPassword(auth,email.value.trim(),pw.value);
    await sendVerification(credential.user);
  }
  async function sendVerification(account) {
    try {
      await authApi.sendEmailVerification(account);
      error('確認メールのリンクを開いてから、この画面に戻ってください。');
    } catch {
      error('確認メールを送れませんでした。時間を置いて再送してください。');
    }
  }
  async function applicantPanel(account) {
    for (const field of [button,join,email,pw,reset]) field.hidden = true;
    pw.value = '';
    el('loginTitle').textContent = '職員利用申請';
    el('appEmail').textContent = account.email;
    el('applicant').hidden = false;
    const verify = el('verifyDone'), resend = el('resend'), apply = el('apply');
    verify.hidden = resend.hidden = account.emailVerified;
    name.hidden = apply.hidden = true;
    if (!account.emailVerified) {
      if (!signup) error('メール確認が必要です。確認メールを送信後、メールのリンクを開いてください。');
      resend.onclick = async () => {
        resend.disabled = true;
        await sendVerification(account);
        resend.disabled = false;
      };
      verify.onclick = async () => {
        verify.disabled = true;
        try {
          await account.reload();
          if (!account.emailVerified) return error('まだ確認できません。メールのリンクを開いてから再度お試しください。');
          await account.getIdToken(true);
          await applicantPanel(account);
        } catch { error('確認できません。再ログインしてください。'); }
        finally { verify.disabled = false; }
      };
      return;
    }
    const ref = doc(db,'applications',account.uid);
    const pending = '申請を受け付けました。管理者の承認をお待ちください。承認後は再ログインできます。';
    try {
      const request = await dbApi.getDocFromServer(ref);
      if (request.exists()) {
        error(request.data().status === 'pending' ? pending :
          request.data().status === 'rejected' ? '申請は却下されました。管理者にお問い合わせください。' :
          '利用権限を管理者にご確認ください。');
        return;
      }
    } catch { return error('申請状況を取得できません。通信とルール設定をご確認ください。'); }
    name.hidden = apply.hidden = false;
    error('氏名と確認済みメールアドレスを管理者に送ります。');
    apply.onclick = async () => {
      if (!name.value.trim()) return error('氏名を入力してください。');
      apply.disabled = true;
      try {
        await setDoc(ref,{name:name.value.trim(),email:account.email,status:'pending',created:serverTimestamp()});
        name.hidden = apply.hidden = true;
        error(pending);
      } catch { error('送信できません。再ログインして申請状況をご確認ください。'); }
      finally { apply.disabled = false; }
    };
  }

  function setupReview() {
    const panel = el('review'), list = el('requests'), open = el('manage');
    open.hidden = false;
    let unsubscribe;
    panel.onclose = () => { unsubscribe?.(); list.replaceChildren(); };
    open.onclick = () => {
      el('settings').close();
      panel.showModal();
      list.textContent = '確認中…';
      const pending = dbApi.query(collection(db,'applications'),dbApi.where('status','==','pending'));
      unsubscribe = onSnapshot(pending, snapshot => {
        list.replaceChildren();
        if (snapshot.empty) list.textContent = '承認待ちの申請はありません。';
        for (const item of snapshot.docs) {
          const data = item.data();
          const row = document.createElement('article');
          row.innerHTML = '<strong></strong><p></p><select aria-label="承認後の権限"><option value="editor">一般職員</option><option value="viewer">閲覧専用</option></select><button>承認</button><button>却下</button>';
          const [title,address,access,yes,no] = row.children;
          title.textContent = data.name;
          address.textContent = data.email;
          async function decide(approve) {
            const action = approve ? access.selectedOptions[0].textContent + 'として承認' : '却下';
            if (!confirm(data.email + ' の申請を' + action + 'しますか？')) return;
            yes.disabled = no.disabled = true;
            const batch = dbApi.writeBatch(db);
            if (approve) batch.set(doc(db,'staff',item.id),{role:access.value,email:data.email});
            batch.update(item.ref,{status:approve ? 'approved':'rejected'});
            try { await batch.commit(); }
            catch { alert('処理できません。申請状況と権限を確認してください。'); }
            finally { yes.disabled = no.disabled = false; }
          }
          yes.onclick = () => decide(true);
          no.onclick = () => decide(false);
          list.append(row);
        }
      }, () => { list.textContent = '一覧を取得できません。Firestoreのルール更新と権限をご確認ください。'; });
    };
  }
  // Only a deliberate activation of the button may submit autofilled credentials.
  let explicitSubmit = false;
  button.onclick = event => {
    if (!event.isTrusted || button.disabled) return;
    explicitSubmit = true;
    try { form.requestSubmit(); }
    finally { explicitSubmit = false; }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!explicitSubmit || button.disabled) return;
    reset.disabled = button.disabled = true;
    join.disabled = true;
    error('認証中…');
    try {
      if (registering) await (signup = register());
      else await authApi.signInWithEmailAndPassword(auth, el('email').value.trim(), el('pw').value);
    } catch (err) {
      signup = null;
      join.disabled = false;
      if (err.code === 'auth/email-already-in-use') error('登録済みの場合はログインから申請を続けてください。');
      else authError(err);
      reset.disabled = button.disabled = false;
    }
  };
  window.logout = async () => {
    stopStaff?.();
    stopSites?.();
    stopNames?.();
    clearTimeout(retry);
    clearTimeout(slow);
    window.removeEventListener('online',watchSites);
    window.removeEventListener('offline',waiting);
    document.body.style.display = 'none';
    await authApi.signOut(auth);
    location.reload();
  };
  async function deny() {
    if (map) return window.logout();
    stopStaff?.();
    await authApi.signOut(auth);
    join.disabled = reset.disabled = button.disabled = false;
    error('職員登録または接続を確認できません。管理者にご確認ください。');
  }
  authApi.onAuthStateChanged(auth, account => {
    if (!account) {
      if (map) location.reload();
      return;
    }
    error('職員登録を確認中です。接続できない場合は通信環境を確認してください。');
    user = account;
    stopStaff = onSnapshot(doc(db,'staff',user.uid), {includeMetadataChanges:true}, snapshot => {
      if (snapshot.metadata.fromCache) return;
      if (!snapshot.exists() && !role) {
        Promise.resolve(signup).then(() => applicantPanel(account)).catch(() => {});
        return;
      }
      const next = snapshot.data()?.role;
      if (snapshot.data()?.email && (!account.emailVerified || account.email !== snapshot.data().email)) return deny();
      if (!['viewer','editor','admin'].includes(next) || (role && next !== role)) return deny();
      if (role) return;
      role = next;
      if (role === 'admin') setupReview();
      window.canPost = role !== 'viewer';
      startApp();
      form.remove();
      form.reset();
      markers = L.layerGroup().addTo(map);
      watchSites();
      window.addEventListener('offline',waiting);
      window.addEventListener('online',watchSites);
      watchNames();
    }, deny);
  });

  const kinds = {
    '舗装陥没':['陥','#b42336'], '舗装破損':['破','#b65300'],
    '道路損傷':['損','#8c6200'], '工事現場':['工','#1455bd'],
    '倒木・落石':['木','#6b38ae'], 'その他':['他','#426170']
  };
  const states = {'未対応':['!','#b42336'],'対応中':['…','#975500'],'完了':['✓','#08754b']};
  for (const [key,[symbol]] of Object.entries(kinds)) el('typeFilter').add(new Option(symbol+' '+key,key));
  for (const key of Object.keys(states)) el('stateFilter').add(new Option(key,key));
  // Keep the existing Firestore schema. A reserved first line carries event metadata.
  function unpack(data) {
    const match = /^【発生:(\d{4}-\d\d-\d\d|)｜災害:([^\n]*)】\n/.exec(data.note);
    let note=data.note.slice(match?.[0].length || 0);
    const legacy=['全面通行止め','片側交互通行'].includes(data.kind);
    let kind=legacy?'その他':data.kind, restriction=legacy?data.kind:'未設定', custom='';
    // Preserve the existing Firestore enum and parse only known metadata.
    const extra=/^【分類:(.*)】\n/.exec(note);
    if (extra) {
      try {
        const [type,limit,text]=JSON.parse(extra[1]);
        if (Object.hasOwn(kinds,type) && limits.includes(limit) && typeof text==='string') {
          kind=type; restriction=limit; custom=text;
          note=note.slice(extra[0].length);
        }
      } catch { /* Ordinary memo */ }
    }
    return {...data,kind,restriction,custom,day:match?.[1] || '',event:match?.[2] || '',note};
  }
  const limits=['未設定','規制なし','全面通行止め','片側通行止め','片側交互通行'];
  for (const value of limits) {
    el('restriction').add(new Option(value,value));
    el('limitFilter').add(new Option(value,value));
  }
  function customField() {
    const other=report.elements.kind.value==='その他';
    el('customLabel').hidden=!other;
    el('custom').disabled=!other;
    el('custom').required=other && !selected;
  }
  report.elements.kind.onchange=customField;
  function packedNote() {
    const day=el('day').value,event=el('incident').value.trim();
    const kind=report.elements.kind.value,limit=el('restriction').value;
    const text=kind==='その他'?el('custom').value.trim():'';
    const meta=limit!=='未設定'||text||kind.startsWith('舗装') ?
      '【分類:'+JSON.stringify([kind,limit,text])+'】\n' : '';
    return (day || event ? '【発生:'+day+'｜災害:'+event+'】\n' : '') + meta + report.elements.note.value;
  }
  let visible = [], choosing = false, busy = false;
  const checked = new Set();
  const editable = d => role==='admin' || (role==='editor' && d.owner===user.uid);
  const normalize = s => s.normalize('NFKC').toLowerCase().trim();
  const names = new Map(), lookedUp = new Set();
  let stopNames, namesReady=false, namesFailed=false;
  function ownerLabel(uid) {
    return names.get(uid) || (namesFailed ? '取得できません' : !namesReady ? '確認中…' :
      uid===user.uid ? '自分（氏名未設定）' : '氏名未設定');
  }
  function showOwner(uid) {
    el('ownerName').textContent=ownerLabel(uid);
    const edit=el('editOwner');
    edit.hidden=role!=='admin' || !namesReady;
    edit.onclick=async () => {
      const value=prompt('この職員の全現場に表示する登録者名（50文字以内）',names.get(uid)||'')?.trim();
      if (!value) return;
      if (value.length>50) return alert('50文字以内で入力してください。');
      try { await setDoc(doc(db,'displayNames',uid),{name:value}); }
      catch { alert('登録者名を保存できませんでした。通信と権限を確認してください。'); }
    };
  }
  function watchNames() {
    stopNames=onSnapshot(collection(db,'displayNames'),{includeMetadataChanges:true},snap=>{
      if (snap.metadata.fromCache && !namesReady) return;
      namesReady=true;
      names.clear();
      for (const item of snap.docs) names.set(item.id,item.data().name);
      if (dialog.open) showOwner(records.get(selected)?.owner || user.uid);
      fillNames();
    },()=>{
      namesFailed=true;
      if (dialog.open) showOwner(records.get(selected)?.owner || user.uid);
    });
  }
  function fillNames() {
    if (!namesReady || role!=='admin' || !navigator.onLine) return;
    for (const {owner} of records.values()) {
      if (names.has(owner) || lookedUp.has(owner) || !/^[\w-]{1,128}$/.test(owner)) continue;
      lookedUp.add(owner);
      // Copy only approved names, never overwrite an administrator's correction.
      dbApi.runTransaction(db,async tx=>{
        const ref=doc(db,'displayNames',owner);
        if ((await tx.get(ref)).exists()) return;
        const app=(await tx.get(doc(db,'applications',owner))).data();
        if (app?.status==='approved' && app.name?.trim()) tx.set(ref,{name:app.name.trim()});
      }).catch(()=>lookedUp.delete(owner));
    }
  }
  let synced=false, retry, slow;
  function status(text,state='loading') {
    for (const id of ['sync','listSync']) {
      el(id).dataset.sync=state;
      el(id).textContent=text;
    }
  }
  function waiting() {
    clearTimeout(slow);
    if (!navigator.onLine) return status('オフライン・再接続待ち','error');
    status(synced?'再接続中…':'現場情報を読み込み中…');
    slow=setTimeout(()=>status('通信を確認中・再接続中…','error'),10000);
  }
  function watchSites() {
    clearTimeout(retry);
    stopSites?.();
    waiting();
    stopSites=onSnapshot(sites,{includeMetadataChanges:true},render,err=>{
      clearTimeout(slow);
      if (['permission-denied','unauthenticated'].includes(err.code)) return deny();
      status('通信エラー・再接続中…','error');
      retry=setTimeout(watchSites,30000);
    });
  }
  function render(snapshot) {
    const {fromCache,hasPendingWrites}=snapshot.metadata;
    if (!fromCache && !hasPendingWrites) synced=true;
    records.clear();
    for (const item of snapshot.docs) records.set(item.id,unpack(item.data()));
    clearTimeout(slow);
    if (fromCache || !navigator.onLine) waiting();
    else if (hasPendingWrites) status('変更を送信中…');
    else status('✓ 同期完了（'+records.size+'件）','done');
    draw();
    if (!fromCache && !hasPendingWrites) fillNames();
  }
  function draw() {
    const list = el('entries');
    const term = normalize(el('keyword').value);
    const limit=el('limitFilter').value;
    const kind = el('typeFilter').value, state = el('stateFilter').value;
    const day = el('dateFilter').value, mine = el('mine').checked;
    visible = [...records].filter(([,d]) => (!limit || limit===d.restriction) && (!kind || kind===d.kind) && (!state || state===d.state)
      && (!mine || d.owner===user.uid) && (!day || d.day===day)
      && normalize(d.event+' '+d.note+' '+d.kind+' '+d.custom+' '+d.restriction).includes(term))
      .sort((a,b)=>((b[1].updated?.seconds||0)-(a[1].updated?.seconds||0))*(el('order').selectedIndex ? -1:1));
    const shown = new Set(visible.map(([id])=>id));
    for (const id of checked) if (!shown.has(id)) checked.delete(id);
    el('siteList').textContent = (term||limit||kind||state||day||mine ? '絞込中 ' : '現場一覧 ') + visible.length+'件';
    el('count').textContent = visible.length+'件表示 / 全'+records.size+'件';
    if (!synced && !records.size) {
      el('siteList').textContent='現場一覧';
      el('count').textContent='';
    }
    el('batchActions').hidden = !window.canPost;
    el('choose').textContent = choosing ? '選択を終了' : '複数選択';
    el('erase').hidden = el('allVisible').hidden = !choosing;
    el('erase').textContent = '選択した現場を削除（'+checked.size+'件）';
    el('erase').disabled = !checked.size || busy;
    el('printList').disabled = !visible.length || busy;
    list.replaceChildren();
    markers.clearLayers();
    for (const [id,d] of visible) {
      const point = [d.lat,d.lng];
      const [symbol,color] = kinds[d.kind], [badge,ink] = states[d.state];
      const title = [d.custom||d.kind,d.restriction==='未設定'?'':d.restriction,d.state].filter(Boolean).join(' ・ ');
      const limitTag = ['未設定','規制なし'].includes(d.restriction) ? '' :
        '<b class="limit-tag">'+({'全面通行止め':'全面止','片側通行止め':'片側止','片側交互通行':'片交'})[d.restriction]+'</b>';
      const icon = L.divIcon({className:'site-pin',iconSize:[36,36],html:
        '<div style="background:'+color+';border-radius:50%">'+symbol+'<span style="color:'+ink+'">'+badge+'</span>'+limitTag+'</div>'});
      L.marker(point,{icon,title,alt:title}).addTo(markers).on('click',()=>openSite(...point,id));
      const row = document.createElement('button');
      const updated = d.updated?.toDate().toLocaleDateString('ja-JP') || '';
      row.textContent = (choosing ? checked.has(id)?'☑ ':'☐ ':'') + title+'\n'+
        [d.day,d.event,d.note.slice(0,64)].filter(Boolean).join(' ')+'\n更新 '+updated;
      row.style.borderLeft = '6px solid '+color;
      if (choosing) {
        row.disabled = !editable(d);
        row.setAttribute('aria-pressed',String(checked.has(id)));
      }
      row.onclick = () => {
        if (choosing) {
          if (checked.has(id)) checked.delete(id); else checked.add(id);
          draw();
          return;
        }
        el('sites').close();
        switchTab('map');
        map.setView(point,16);
        openSite(...point,id);
      };
      list.append(row);
    }
    if (!visible.length && synced) list.textContent = records.size ? '条件に合う現場がありません。':'共有中の現場はありません。';
  }
  const filters = el('filters');
  filters.onsubmit = e=>e.preventDefault();
  filters.oninput = filters.onreset = () => { checked.clear(); setTimeout(draw,0); };
  el('choose').onclick = () => { choosing=!choosing; checked.clear(); draw(); };
  el('allVisible').onclick = () => {
    for (const [id,d] of visible) if (editable(d)) checked.add(id);
    draw();
  };
  el('sites').onclose = () => { choosing=false; checked.clear(); draw(); };
  async function eraseSite(id) {
    if (photosEnabled) for (let i=0;i<3;i++) await photo(id,i,'DELETE');
    await deleteDoc(doc(sites,id));
  }
  async function task(fn) {
    if (busy) return;
    busy=true;
    el('sites').inert=true;
    el('sites').oncancel=e=>e.preventDefault();
    try { await fn(); }
    catch { el('batchResult').textContent='処理を完了できませんでした。通信を確認してください。'; }
    finally { busy=false; el('sites').inert=false; el('sites').oncancel=null; draw(); }
  }
  el('erase').onclick = () => {
    const ids = visible.filter(([id,d])=>checked.has(id)&&editable(d)).map(([id])=>id);
    if (!navigator.onLine) return alert('通信復旧後に削除してください。');
    if (!ids.length || !confirm(ids.length+'件の現場と付属写真を完全に削除します。元に戻せません。続けますか？')) return;
    if (ids.length>1 && prompt('確認のため削除件数を数字で入力してください')!==String(ids.length)) return;
    task(async()=>{
      let done=0;
      for (const id of ids) {
        el('batchResult').textContent='削除中 '+done+' / '+ids.length;
        try { await eraseSite(id); done++; }
        catch { break; }
      }
      el('batchResult').textContent=done+'件削除済み。'+(done<ids.length?'中断しました。写真のみ削除された可能性があります。':'');
    });
  };
  window.showSites = () => { draw(); el('sites').showModal(); };
  async function readPhotos(id) {
    return Promise.allSettled([0,1,2].map(i=>photo(id,i,'GET')));
  }
  el('calculate').onclick = () => {
    const ids = [...records.keys()];
    if (!confirm('全'+ids.length+'件の写真を読み込みます。画像データは最大約'+Math.ceil(ids.length*0.93)+'MB。Wi-Fi環境を推奨します。')) return;
    task(async()=>{
      let bytes=0,count=0,errors=0,done=0;
      el('quota').hidden=true;
      for (const id of ids) {
        el('usage').textContent='集計中 '+(++done)+' / '+ids.length;
        for (const result of await readPhotos(id)) {
          if (result.status==='rejected') errors++;
          else if (result.value) {bytes+=result.value.size;count++;}
        }
        if (errors>=3) break;
      }
      el('quota').hidden=!!errors;
      el('quota').value=bytes;
      el('usage').textContent=errors?'取得できない枠があり、残量を計算できません。':
        count+'枚 ・ 使用 '+(bytes/1e6).toFixed(2)+' MB ・ 残り約 '+(Math.max(0,1e9-bytes)/1e6).toFixed(2)+' MB（'+new Date().toLocaleString('ja-JP')+' 時点）';
    });
  };
  const sheet=el('sheet');
  function clearSheet() {
    sheet.querySelectorAll('img').forEach(image=>URL.revokeObjectURL(image.src));
    el('pages').replaceChildren();
    sheet.hidden=true;
    document.body.classList.remove('printing');
  }
  let reportId;
  const draft = () => JSON.stringify(['kind','state','day','incident','note','restriction','custom'].map(k=>report.elements[k].value));
  let savedDraft;
  el('returnList').onclick=()=>{
    clearSheet();
    const data=records.get(reportId);
    if (data) openSite(data.lat,data.lng,reportId);
    else showSites();
  };
  el('printOne').onclick=async()=>{
    const id=selected, data=records.get(id);
    if (!data) return alert('現場を読み直してください。');
    if (draft()!==savedDraft || slots.some(s=>s.pending()))
      return alert('未保存の変更があります。「変更を共有」で保存してから報告書を作成してください。');
    dialog.inert=true;
    dialog.oncancel=e=>e.preventDefault();
    el('printOne').textContent='写真を読み込み中…';
    try { await buildReport([[id,data]],id); }
    catch { clearSheet(); alert('報告書を作成できませんでした。通信を確認してください。'); }
    finally {
      dialog.inert=false;
      dialog.oncancel=event=>{if (!canClose()) event.preventDefault();};
      el('printOne').textContent='この現場の報告書を作成';
    }
  };
  el('printList').onclick=()=>{
    const rows=visible.slice();
    if (!confirm('絞り込み結果の全'+rows.length+'件を写真付きで出力します。削除用の選択は反映しません。画像データは最大約'+Math.ceil(rows.length*0.93)+'MBの通信が発生します。')) return;
    task(()=>buildReport(rows));
  };
  // Match the image overlay's Web Mercator projection, regardless of the live map view.
  async function locationPlan(frame,d) {
    const {image,bounds}=window.reportMap;
    const position=L.latLng(d.lat,d.lng);
    if (!bounds.contains(position)) {
      frame.textContent='町道図の範囲外です。緯度・経度をご参照ください。';
      return;
    }
    const canvas=document.createElement('canvas');
    const w=800,h=510;
    canvas.width=w; canvas.height=h;
    try {
      await image.decode();
      const project=p=>L.CRS.EPSG3857.latLngToPoint(p,16);
      const start=project(bounds.getNorthWest());
      const size=project(bounds.getSouthEast()).subtract(start);
      const offset=project(position).subtract(start);
      const x=offset.x*image.naturalWidth/size.x;
      const y=offset.y*image.naturalHeight/size.y;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      let px,py,drawn=false;
      // Check for map detail before drawing the marker. Widen the crop in blank margins.
      for (const width of [1050,2100,4200,8200]) {
        const height=width*h/w;
        const left=Math.max(0,Math.min(image.naturalWidth-width,x-width/2));
        const top=Math.max(0,Math.min(image.naturalHeight-height,y-height/2));
        ctx.fillStyle='white';ctx.fillRect(0,0,w,h);
        ctx.drawImage(image,left,top,width,height,0,0,w,h);
        const pixels=ctx.getImageData(0,0,w,h).data;
        let ink=0;
        for (let i=0;i<pixels.length;i+=4) if (pixels[i+1]<225) ink++;
        if (ink<1500) continue;
        px=(x-left)*w/width;
        py=(y-top)*h/height;
        drawn=true;
        break;
      }
      if (!drawn) throw Error('empty map');
      ctx.beginPath();ctx.arc(px,py,23,0,2*Math.PI);
      ctx.strokeStyle='white';ctx.lineWidth=12;ctx.stroke();
      ctx.strokeStyle='#cb1f36';ctx.lineWidth=7;ctx.stroke();
      ctx.beginPath();ctx.arc(px,py,6,0,2*Math.PI);ctx.fillStyle='#cb1f36';ctx.fill();

      // Put the north arrow on the opposite side from the site.
      ctx.translate(px>w/2 ? 48 : w-48,16);
      ctx.fillStyle='rgba(255,255,255,.94)';ctx.fillRect(-36,0,72,122);
      ctx.fillStyle=ctx.strokeStyle='#142e50';
      ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.fillText('N',0,33);
      ctx.beginPath();ctx.moveTo(0,43);ctx.lineTo(23,108);ctx.lineTo(0,94);ctx.lineTo(-23,108);ctx.closePath();
      ctx.lineWidth=4;ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,43);ctx.lineTo(0,94);ctx.lineTo(-23,108);ctx.fill();

      // Mobile print engines can lose the canvas backing store during print layout.
      const plan=new Image();
      plan.alt='位置図（赤丸が登録地点、上が北）';
      plan.src=canvas.toDataURL('image/png');
      await plan.decode();
      const source=document.createElement('figcaption');
      source.textContent='町道図　｜　赤丸が登録地点　・　上が北';
      frame.append(plan,source);
    } catch {
      frame.textContent='位置図を取得できません。地図の読み込み後に報告書を再作成してください。';
    } finally {
      canvas.width=canvas.height=0;
    }
  }

  async function buildReport(rows,idToPrint=null) {
    clearSheet();
    reportId=idToPrint;
    el('returnList').textContent=reportId?'現場に戻る':'一覧に戻る';
    const pages=el('pages');
    pages.classList.toggle('single',!!reportId);
    const issued=new Date().toLocaleDateString('ja-JP');
    for (const [index,[id,d]] of rows.entries()) {
      el('batchResult').textContent='帳票作成中 '+(index+1)+' / '+rows.length;
      const entry=document.createElement('article');
      entry.innerHTML=`
        <div class="folio"><b>SMART NAVI　 /　 現場記録</b><span></span></div>
        <div class="report-title">
          <h2>現場報告書</h2>
          <table aria-label="決裁欄">
            <thead><tr><th>町長</th><th>副町長</th><th>課長</th><th>係長</th><th>係員</th><th>報告者</th></tr></thead>
            <tbody><tr><td></td><td></td><td></td><td></td><td></td><td></td></tr></tbody>
          </table>
        </div>
        <div class="overview">
          <section><h3>01　現場概要</h3><dl></dl></section>
          <section><h3>02　位置図</h3><figure></figure></section>
        </div>
        <h3>03　現場メモ</h3><p></p>
        <h3>04　現場写真</h3><div class="gallery"></div>`;
      entry.querySelector('.folio span').textContent='出力日 '+issued+'　　'+(index+1)+' / '+rows.length;
      const facts=entry.querySelector('dl');
      for (const [label,value] of [['発生日',d.day],['案件名',d.event],['種別',d.custom||d.kind],['通行規制',d.restriction],['対応状況',d.state],['登録者',names.get(d.owner)||(namesReady?'氏名未設定':'未取得')],['緯度',d.lat.toFixed(6)],['経度',d.lng.toFixed(6)]]) {
        const key=document.createElement('dt'),text=document.createElement('dd');
        key.textContent=label;
        text.textContent=value || '—';
        facts.append(key,text);
      }
      entry.querySelector('p').textContent=d.note || '—';
      await locationPlan(entry.querySelector('figure'),d);
      const gallery=entry.querySelector('.gallery');
      const results=await readPhotos(id);
      for (const [i,result] of results.entries()) {
        if (result.status==='fulfilled' && !result.value) continue;
        const frame=document.createElement('figure');
        const caption=document.createElement('figcaption');
        caption.textContent='写真 '+(i+1);
        frame.append(caption);
        gallery.append(frame);
        if (result.status==='fulfilled') {
          const img=new Image();
          img.src=URL.createObjectURL(result.value);
          frame.prepend(img);
          try {
            await img.decode();
            if (img.naturalHeight>img.naturalWidth) frame.className='portrait';
            continue;
          } catch { img.hidden=true; }
        }
        caption.textContent+='　取得失敗（再作成してください）';
      }
      const count=gallery.childElementCount;
      if (!count) gallery.textContent='登録写真なし';
      const portraits=gallery.querySelectorAll('.portrait').length;
      gallery.classList.add(count===1?'solo':count===3 ? (portraits===3?'vertical':portraits?'mixed':'trio') : 'pair');
      if (count===3 && portraits && portraits<3) gallery.querySelector('.portrait').classList.add('featured');
      pages.append(entry);
    }
    el('batchResult').textContent='';
    (reportId ? dialog : el('sites')).close();
    sheet.hidden=false;
    sheet.scrollTop=0;
    document.body.classList.add('printing');
  }
  window.openSite = (lat,lng,id = null) => {
    const data = records.get(id);
    if (id && !data) return;
    map.closePopup();
    selected = id;
    position = {lat,lng};
    const editable = window.canPost && (!data || data.owner === user.uid || role === 'admin');
    report.reset();
    showOwner(data?.owner || user.uid);
    if (data) for (const key of ['kind','state','note','day','incident','restriction','custom']) report.elements[key].value = data[key==='incident'?'event':key];
    customField();
    report.querySelector('fieldset').disabled = !editable;
    el('saveSite').hidden = !editable;
    el('saveSite').textContent = id ? '変更を共有' : '職員に共有';
    el('deleteSite').hidden = !editable || !id;
    el('point').textContent = lat.toFixed(6) + ', ' + lng.toFixed(6) +
      (data?.updated ? ' ・ ' + data.updated.toDate().toLocaleString('ja-JP') : '');
    el('notice').textContent = '';
    el('photoHelp').hidden = !editable || !photosEnabled;
    el('slots').replaceChildren();
    slots = photosEnabled ? [0,1,2].map(i => makeSlot(i,editable)) : [];
    if (!photosEnabled) el('slots').textContent = '写真共有は未設定です。';
    dialog.scrollTop = 0;
    savedDraft=draft();
    el('printOne').hidden=!id;
    dialog.showModal();
  };
  let slots = [];
  let saving = false;
  function lock(active) {
    saving = active;
    for (const control of dialog.querySelectorAll('input,button,fieldset')) control.disabled = active;
  }
  function canClose() {
    return !saving && (!slots.some(s => s.pending()) || confirm('保存を確認できていない写真があります。閉じますか？'));
  }
  dialog.querySelector('.dismiss').onclick = () => { if (canClose()) dialog.close(); };
  dialog.oncancel = event => { if (!canClose()) event.preventDefault(); };

  report.onsubmit = async event => {
    event.preventDefault();
    if (saving || el('saveSite').hidden) return;
    const notice = el('notice');
    if (!navigator.onLine) {
      notice.textContent = '通信が戻ってから登録してください。';
      return;
    }
    const pending = slots.filter(s => s.pending());
    if (pending.length && !confirm('選択した写真を職員全員に共有します。該当の枠にある写真は上書きされます。よろしいですか？')) return;
    const id = selected;
    const ref = id ? doc(sites,id) : doc(sites);
    if (report.elements.kind.value==='その他' && !el('custom').value.trim() &&
        !(records.get(id)?.kind==='その他' && !records.get(id).custom)) {
      el('custom').focus();
      return notice.textContent='その他の内容を入力してください。';
    }
    const note = packedNote();
    if (note.length>300) return notice.textContent='発生日・災害名を含めた保存上限を'+(note.length-300)+'文字超えています。メモを短くしてください。';
    const fields = {...Object.fromEntries(new FormData(report)),note,updated:serverTimestamp()};
    if (fields.kind.startsWith('舗装')) fields.kind='道路損傷';
    lock(true);
    notice.textContent = '現場情報を保存中…';
    try {
      if (id) await updateDoc(ref,fields);
      else await setDoc(ref,{...fields,...position,owner:user.uid});
      selected = ref.id;
      savedDraft=draft();
      el('printOne').hidden=false;
      el('deleteSite').hidden = false;
      el('saveSite').textContent = '変更を共有';
      if (!pending.length) {
        if (id) dialog.close();
        else notice.textContent = '現場情報を保存しました。';
        return;
      }
      notice.textContent = '写真を保存・確認中です。画面を閉じずにお待ちください。';
      for (const slot of pending) await slot.save();
      const failed = pending.filter(s => s.pending()).length;
      notice.textContent = failed
        ? '現場情報は保存済みです。写真' + failed + '枚の保存を確認できません。各枠の表示を確認し「変更を共有」で再試行してください。'
        : '現場情報と写真' + pending.length + '枚の保存を確認しました。';
      if (!failed) notice.scrollIntoView({block:'nearest'});
    } catch {
      notice.textContent = '現場情報を保存できません。写真は未送信です。権限と通信を確認してください。';
    } finally { lock(false); }
  };
  el('deleteSite').onclick = async () => {
    const id = selected;
    if (!id || !confirm('共有した写真と現場を削除しますか？')) return;
    lock(true);
    try {
      await eraseSite(id);
      if (selected === id) dialog.close();
    } catch { el('notice').textContent = '削除が完了していません。通信復旧後に再試行してください。'; }
    finally { lock(false); }
  };

  async function photo(id,i,method,body) {
    const token = await user.getIdToken();
    const res = await fetch(endpoint + '?site=' + id + '&slot=' + i,{
      method,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer ' + token}
    });
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw Object.assign(Error('photo'),{status:res.status});
    return method === 'GET' ? res.blob() : body;
  }
  async function compress(file) {
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    try {
      for (const length of [1600,1280,960,640]) {
        const scale = Math.min(1,length / Math.max(image.width,image.height));
        canvas.width = Math.max(1,Math.round(image.width*scale));
        canvas.height = Math.max(1,Math.round(image.height*scale));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        const jpg = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.78));
        if (jpg && jpg.size <= 300000) return jpg;
      }
      throw Error('size');
    } finally { image.close(); }
  }
  function makeSlot(i,editable) {
    const box = document.createElement('div');
    box.innerHTML = `
      <strong>写真${i+1}</strong><p role="status"></p><img hidden alt="現場写真">
      <div class="photo-actions">
        <button type="button">カメラで撮影</button>
        <button type="button">写真を選ぶ</button>
        <input hidden type="file" accept="image/*" capture="environment">
        <input hidden type="file" accept="image/*">
      </div>
      <button>再読み込み</button><button hidden>写真を削除</button>`;
    const [,status,img,actions,load,remove] = box.children;
    const [shoot,browse,camera,library] = actions.children;
    img.onclick=()=>{
      const zoom=el('zoomPhoto');
      zoom.querySelector('img').src=img.src;
      zoom.showModal();
    };
    actions.hidden = !editable;
    shoot.onclick = () => camera.click();
    browse.onclick = () => library.click();
    el('slots').append(box);
    let file, generation = 0;
    function show(blob,message) {
      if (img.src) URL.revokeObjectURL(img.src);
      img.hidden = !blob;
      if (blob) img.src = URL.createObjectURL(blob);
      else img.removeAttribute('src');
      status.textContent = message;
      remove.hidden = !editable || !blob;
      remove.textContent = file ? '選択を取り消す' : '保存済みの写真を削除';
      load.hidden = !!file || !selected;
    }
    function reason(err) {
      const codes = {401:'再ログインしてください',403:'職員権限または現場を確認してください',
        413:'画像サイズを確認できません',502:'写真サーバーで処理できませんでした'};
      return err.status ? (codes[err.status] || '写真の通信エラー') + '（HTTP ' + err.status + '）'
        : '通信状態を確認してください';
    }
    async function read() {
      const version = ++generation;
      show(null,selected ? '読み込み中…' : '未選択');
      if (!selected) return;
      try {
        const blob = await photo(selected,i,'GET');
        if (version === generation && box.isConnected && dialog.open)
          show(blob,blob ? '保存済み' : '写真なし');
      } catch (err) {
        if (version === generation) show(null,'取得失敗 ・ ' + reason(err));
      }
    }
    camera.onchange = library.onchange = event => {
      const input = event.currentTarget;
      if (!input.files[0]) return;
      generation++;
      file = input.files[0];
      input.value = '';
      show(file,'未保存 ・ 共有ボタンで送信します');
      el('notice').textContent = '写真を選択しました。共有ボタンを押してください。';
    };
    load.onclick = read;
    remove.onclick = async () => {
      if (file) {
        file = null;
        el('notice').textContent = '';
        return read();
      }
      if (!confirm('保存済みの写真を削除しますか？')) return;
      lock(true);
      try {
        await photo(selected,i,'DELETE');
        show(null,'削除しました');
        el('notice').textContent = '';
      } catch (err) { status.textContent = '削除失敗 ・ ' + reason(err); }
      finally { lock(false); }
    };
    read();
    return {
      pending: () => !!file,
      async save() {
        let stage = '圧縮';
        try {
          status.textContent = '圧縮中…';
          const body = await compress(file);
          stage = '送信';
          status.textContent = '送信中…';
          await photo(selected,i,'POST',body);
          stage = '再取得';
          status.textContent = '保存を確認中…';
          const stored = await photo(selected,i,'GET');
          if (!stored || stored.size !== body.size) throw Error('mismatch');
          const original = new Uint8Array(await body.arrayBuffer());
          const received = new Uint8Array(await stored.arrayBuffer());
          if (!original.every((byte,k) => byte === received[k])) throw Error('mismatch');
          file = null;
          show(stored,'保存確認済み');
        } catch (err) {
          const detail = stage === '圧縮' ? 'JPEGまたはPNGでお試しください'
            : err.message === 'mismatch' ? '保存先の写真と一致しません' : reason(err);
          status.textContent = stage + '失敗 ・ ' + detail + '（表示は端末のプレビュー）';
        }
      }
    };
  }
  dialog.addEventListener('close',() => {
    if (dialog.open) return;
    dialog.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src));
    el('slots').replaceChildren();
    slots = [];
  });
})().catch(() => {
  document.getElementById('msg').textContent = '接続に失敗しました。通信と設定を確認して再読み込みしてください。';
});
