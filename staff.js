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
  const photosEnabled = /^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/site-photo$/.test(endpoint);
  const button = form.querySelector('button[type=submit]');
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
  form.onsubmit = async event => {
    event.preventDefault();
    reset.disabled = button.disabled = true;
    error('認証中…');
    try {
      await authApi.signInWithEmailAndPassword(auth, el('email').value.trim(), el('pw').value);
    } catch (err) {
      authError(err);
      reset.disabled = button.disabled = false;
    }
  };
  window.logout = async () => {
    stopStaff?.();
    stopSites?.();
    document.body.style.display = 'none';
    await authApi.signOut(auth);
    location.reload();
  };
  async function deny() {
    if (map) return window.logout();
    stopStaff?.();
    await authApi.signOut(auth);
    reset.disabled = button.disabled = false;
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
      const next = snapshot.data()?.role;
      if (!['viewer','editor','admin'].includes(next) || (role && next !== role)) return deny();
      if (role) return;
      role = next;
      window.canPost = role !== 'viewer';
      form.reset();
      startApp();
      markers = L.layerGroup().addTo(map);
      stopSites = onSnapshot(sites,{includeMetadataChanges:true}, render, deny);
    }, deny);
  });

  function render(snapshot) {
    el('sync').textContent = snapshot.metadata.fromCache ? '同期を確認中' : '';
    markers.clearLayers();
    records.clear();
    const list = el('entries');
    list.replaceChildren();
    const sorted = snapshot.docs.slice().sort((a,b) =>
      (b.data().updated?.seconds || 0) - (a.data().updated?.seconds || 0));
    for (const item of sorted) {
      const data = item.data();
      records.set(item.id,data);
      const point = [data.lat,data.lng];
      const color = data.state === '完了' ? '#18834b' : data.state === '対応中' ? '#b96000' : '#c72640';
      L.circleMarker(point,{radius:11,color:'white',weight:3,fillOpacity:1,fillColor:color,
        bubblingMouseEvents:false}).addTo(markers).on('click',() => openSite(...point,item.id));
      const row = document.createElement('button');
      row.textContent = data.kind + ' ・ ' + data.state + ' ' + data.note.slice(0,32);
      row.style.borderLeft = '5px solid ' + color;
      row.onclick = () => {
        el('sites').close();
        switchTab('map');
        map.setView(point,16);
        openSite(...point,item.id);
      };
      list.append(row);
    }
    if (!sorted.length) list.textContent = '共有中の現場はありません。';
  }
  window.showSites = () => el('sites').showModal();
  window.openSite = (lat,lng,id = null) => {
    const data = records.get(id);
    if (id && !data) return;
    map.closePopup();
    selected = id;
    position = {lat,lng};
    const editable = window.canPost && (!data || data.owner === user.uid || role === 'admin');
    report.reset();
    if (data) for (const key of ['kind','state','note']) report.elements[key].value = data[key];
    report.querySelector('fieldset').disabled = !editable;
    el('saveSite').hidden = !editable;
    el('saveSite').textContent = id ? '変更を共有' : '職員に共有';
    el('deleteSite').hidden = !editable || !id;
    el('point').textContent = lat.toFixed(6) + ', ' + lng.toFixed(6) +
      (data?.updated ? ' ・ ' + data.updated.toDate().toLocaleString('ja-JP') : '');
    el('notice').textContent = id ? '' : '共有後に写真を追加できます。';
    el('photos').hidden = !id;
    el('photoHelp').hidden = !editable || !photosEnabled;
    el('slots').replaceChildren();
    if (id && photosEnabled) for (let i=0;i<3;i++) makeSlot(id,i,editable);
    if (id && !photosEnabled) el('slots').textContent = '写真共有は未設定です。';
    dialog.showModal();
  };
  report.onsubmit = async event => {
    event.preventDefault();
    if (!navigator.onLine) {
      el('notice').textContent = '通信が戻ってから登録してください。';
      return;
    }
    const id = selected;
    const ref = id ? doc(sites,id) : doc(sites);
    const fields = {...Object.fromEntries(new FormData(report)),updated:serverTimestamp()};
    el('saveSite').disabled = true;
    el('notice').textContent = '送信中です。通信が戻るまでお待ちください。';
    try {
      if (id) await updateDoc(ref,fields);
      else await setDoc(ref,{...fields,...position,owner:user.uid});
      if (!dialog.open || selected !== id) return;
      dialog.close();
      if (!id) openSite(position.lat,position.lng,ref.id);
    } catch {
      el('notice').textContent = '保存できませんでした。権限と通信を確認してください。';
    } finally { el('saveSite').disabled = false; }
  };
  el('deleteSite').onclick = async () => {
    const id = selected;
    if (!id || !confirm('共有した写真と現場を削除しますか？')) return;
    el('deleteSite').disabled = true;
    try {
      if (photosEnabled) for (let i=0;i<3;i++) await photo(id,i,'DELETE');
      await deleteDoc(doc(sites,id));
      if (selected === id) dialog.close();
    } catch { el('notice').textContent = '削除が完了していません。通信復旧後に再試行してください。'; }
    finally { el('deleteSite').disabled = false; }
  };

  async function photo(id,i,method,body) {
    const token = await user.getIdToken();
    const res = await fetch(endpoint + '?site=' + id + '&slot=' + i,{
      method,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer ' + token}
    });
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw Error('photo');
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
        if (jpg && jpg.size <= 307200) return jpg;
      }
      throw Error('size');
    } finally { image.close(); }
  }
  function makeSlot(id,i,editable) {
    const box = document.createElement('div');
    box.innerHTML = '<button>写真' + (i+1) + 'を確認</button><img hidden alt="現場写真"><input type="file" accept="image/*" aria-label="写真' + (i+1) + 'を登録・差し替え"><button hidden>写真を削除</button><p role="status"></p>';
    const [load,img,input,remove,status] = box.children;
    input.hidden = !editable;
    async function run(method,file) {
      load.disabled = input.disabled = remove.disabled = true;
      status.textContent = '処理中…';
      try {
        const blob = await photo(id,i,method,file ? await compress(file) : undefined);
        if (!box.isConnected || !dialog.open) return;
        URL.revokeObjectURL(img.src);
        img.hidden = !blob;
        remove.hidden = !editable || !blob;
        if (blob) img.src = URL.createObjectURL(blob);
        status.textContent = blob ? '職員共有' : '写真なし';
      } catch { status.textContent = '写真を処理できません。現場情報は引き続き使えます。'; }
      finally { load.disabled = input.disabled = remove.disabled = false; input.value = ''; }
    }
    load.onclick = () => run('GET');
    remove.onclick = () => { if (confirm('写真を削除しますか？')) run('DELETE'); };
    input.onchange = () => {
      if (input.files[0] && confirm('この枠の写真を登録・上書きして職員に共有しますか？')) run('POST',input.files[0]);
    };
    el('slots').append(box);
  }
  dialog.addEventListener('close',() => {
    if (!dialog.open) dialog.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src));
  });
})().catch(() => {
  document.getElementById('msg').textContent = '接続に失敗しました。通信と設定を確認して再読み込みしてください。';
});
