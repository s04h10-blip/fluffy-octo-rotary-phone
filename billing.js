/*!
 * 거지를 못 면할 상 — Google Play 인앱결제(캐릭터 말투 팩) 웹 브리지
 *
 * · Android 앱(Capacitor) 안에서만 잠금·결제가 동작합니다.
 *   (window.Capacitor.Plugins.Billing 이 있을 때만 enabled() === true)
 * · 일반 브라우저(미니앱 / 웹 미리보기)에서는 enabled() === false 라서
 *   지금처럼 네 가지 말투 팩을 모두 미리보기로 쓸 수 있습니다.
 * · 네이티브 구현: android/app/src/main/java/com/sonhuynhui/brokefacebudget/BillingPlugin.java
 * · Play Console 인앱 상품 ID(일회성 상품):
 *     pack_boss  호랑이 상사 말투 팩
 *     pack_mom   잔소리 엄마 말투 팩
 *     pack_grim  저승사자 말투 팩   (앱 내부 페르소나 id: reaper)
 *     pack_all   말투 팩 3종 번들
 */
(function(){
  'use strict';

  var CATALOG = {
    pack_boss: { persona: 'boss',   name: '호랑이 상사 말투 팩', emoji: '🐯', desc: '“당장 지갑 문 닫아!” 잔소리 폭격형 상사 관상가', fallbackPrice: '1,900원' },
    pack_mom:  { persona: 'mom',    name: '잔소리 엄마 말투 팩', emoji: '👩', desc: '“밥은 집에서 해 먹어라” 따끔한 엄마 잔소리 관상가', fallbackPrice: '1,900원' },
    pack_grim: { persona: 'reaper', name: '저승사자 말투 팩',   emoji: '💀', desc: '“…사인은 배달과 충동쇼핑.” 냉혈한 저승사자 관상가', fallbackPrice: '2,900원' },
    pack_all:  { persona: null,     name: '말투 팩 3종 번들',   emoji: '🎁', desc: '호랑이 상사 · 잔소리 엄마 · 저승사자 한 번에 열기', fallbackPrice: '4,900원' }
  };
  var ORDER = ['pack_boss', 'pack_mom', 'pack_grim', 'pack_all'];
  var PERSONA_TO_PACK = { boss: 'pack_boss', mom: 'pack_mom', reaper: 'pack_grim' };

  var K_OWNED  = 'bfb:v1:billing:owned';   // ["pack_boss", ...]  ← 기기 캐시(진짜 권한은 Google Play가 원본)
  var K_PRICES = 'bfb:v1:billing:prices';  // { pack_boss: { price: "₩1,900" }, ... }

  function lsGet(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }
  function lsSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
  function readJson(k, fb){ try{ var v = JSON.parse(lsGet(k)); return v == null ? fb : v; }catch(e){ return fb; } }

  var owned = {};                          // { pack_boss: true }
  var prices = readJson(K_PRICES, {});     // Play에서 받은 실제 가격·이름 캐시
  var listeners = [];
  (function loadOwnedCache(){
    var arr = readJson(K_OWNED, []);
    if (Object.prototype.toString.call(arr) === '[object Array]'){
      arr.forEach(function(id){ if (CATALOG[id]) owned[id] = true; });
    }
  })();

  /* ---------- Capacitor 플러그인 연결 ---------- */
  function plugin(){
    try{
      var C = window.Capacitor;
      if (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins.Billing){
        return C.Plugins.Billing;
      }
    }catch(e){}
    return null;
  }
  function enabled(){ return !!plugin(); }

  function call(method, opts){
    var p = plugin();
    if (!p || typeof p[method] !== 'function') return Promise.reject({ code: 'billing_unavailable', message: 'billing_unavailable' });
    try{ return Promise.resolve(p[method](opts || {})); }catch(e){ return Promise.reject(e); }
  }

  /* ---------- 소유(구매) 상태 ---------- */
  function isOwned(personaId){
    var pack = PERSONA_TO_PACK[personaId];
    if (!pack) return true;  // 기본 관상가(무료)
    return !!(owned[pack] || owned.pack_all);
  }
  function isLocked(personaId){
    return enabled() && PERSONA_TO_PACK[personaId] != null && !isOwned(personaId);
  }
  function packOwned(packId){
    if (packId === 'pack_all') return !!owned.pack_all;
    if (owned.pack_all) return true;
    return !!owned[packId];
  }
  function priceLabel(personaId){
    var pack = PERSONA_TO_PACK[personaId];
    if (!pack) return '';
    return priceOf(pack);
  }
  function priceOf(packId){
    var p = prices[packId];
    if (p && p.price) return p.price;
    return (CATALOG[packId] && CATALOG[packId].fallbackPrice) || '';
  }
  function notify(){
    listeners.forEach(function(fn){ try{ fn(); }catch(e){} });
  }
  function setOwned(ids){
    var next = {};
    (ids || []).forEach(function(id){ if (CATALOG[id]) next[id] = true; });
    var changed = Object.keys(next).sort().join(',') !== Object.keys(owned).sort().join(',');
    owned = next;
    lsSet(K_OWNED, JSON.stringify(Object.keys(owned)));
    if (changed) notify();
    return changed;
  }

  function refresh(){
    if (!enabled()) return Promise.reject({ code: 'billing_unavailable' });
    return call('getPurchases').then(function(res){
      var list = (res && res.purchases) || [];
      var ids = [];
      list.forEach(function(pu){
        if (!pu || !pu.productId) return;
        ids.push(pu.productId);
        // 앱이 꺼진 사이 승인(pending)이 끝난 구매는 여기서 영수증 확인(acknowledge)을 마무리한다.
        if (pu.purchaseToken && pu.acknowledged === false){
          call('acknowledge', { purchaseToken: pu.purchaseToken }).catch(function(){});
        }
      });
      var changed = setOwned(ids);
      return { changed: changed, owned: ids };
    });
  }

  function loadProducts(){
    if (!enabled()) return Promise.reject({ code: 'billing_unavailable' });
    return call('getProducts', { productIds: ORDER }).then(function(res){
      var list = (res && res.products) || [];
      var changed = false;
      list.forEach(function(pr){
        if (pr && pr.id && CATALOG[pr.id] && pr.price){
          if (!prices[pr.id] || prices[pr.id].price !== pr.price){
            prices[pr.id] = { price: pr.price, title: pr.title || '' };
            changed = true;
          }
        }
      });
      lsSet(K_PRICES, JSON.stringify(prices));
      if (changed) notify();
      return changed;
    });
  }

  function purchase(productId){
    if (!enabled()) return Promise.reject({ code: 'billing_unavailable' });
    return call('purchase', { productId: productId }).then(function(res){
      if (res && (res.status === 'purchased' || res.status === 'acknowledged')){
        var ids = Object.keys(owned);
        var got = res.productId || productId;
        if (ids.indexOf(got) < 0) ids.push(got);
        setOwned(ids);
      }
      return res || { status: 'error' };
    });
  }

  /* ---------- 결제 모달 UI ---------- */
  var modal = null, elList, elStatus, elTitle, elLead, elRestore, elClose;
  var currentPersona = null, currentDone = null, busy = false, styleInjected = false;

  function ensureModal(){
    if (modal) return;
    if (!styleInjected){
      var st = document.createElement('style');
      st.id = 'bfbPayStyle';
      st.textContent = [
        '.bfb-pay-head{display:flex;gap:12px;align-items:flex-start}',
        '.bfb-pay-stamp{flex:none;width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:23px;background:color-mix(in srgb,var(--seal) 14%,transparent);border:1.5px solid var(--seal);transform:rotate(-5deg)}',
        '.bfb-pay-lead{margin-top:2px;font-size:13.5px!important;line-height:1.55;color:var(--text-2)}',
        '.bfb-pay-list{display:flex;flex-direction:column;gap:8px;margin-top:2px}',
        '.bfb-pay-item{display:flex;align-items:center;gap:10px;padding:11px 11px;border-radius:16px;border:1.5px solid var(--line);background:var(--field)}',
        '.bfb-pay-item.is-target{border-color:var(--seal);box-shadow:0 0 0 1px var(--seal) inset}',
        '.bfb-pay-item.is-bundle{border-style:dashed;border-color:var(--gold)}',
        '.bfb-pay-ico{flex:none;font-size:24px;line-height:1;width:30px;text-align:center}',
        '.bfb-pay-info{flex:1;min-width:0}',
        '.bfb-pay-name{font-size:14.5px;font-weight:800;line-height:1.3;color:var(--text);display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
        '.bfb-pay-badge{font-size:10.5px;font-weight:800;color:var(--seal);border:1px solid var(--seal);border-radius:99px;padding:1px 6px;white-space:nowrap}',
        '.bfb-pay-item.is-bundle .bfb-pay-badge{color:var(--gold);border-color:var(--gold)}',
        '.bfb-pay-desc{margin-top:2px;font-size:12px;line-height:1.45;color:var(--muted);word-break:keep-all}',
        '.bfb-pay-buy{flex:none;min-height:44px;min-width:84px;padding:8px 11px;font-size:13.5px;white-space:nowrap;border-radius:13px}',
        '.bfb-pay-buy[disabled]{opacity:.55}',
        '.bfb-pay-status{margin:0;font-size:13px;font-weight:700;line-height:1.5;border-radius:12px;padding:9px 11px;word-break:keep-all}',
        '.bfb-pay-status.is-ok{color:var(--jade);background:color-mix(in srgb,var(--jade) 12%,transparent)}',
        '.bfb-pay-status.is-warn{color:var(--gold);background:color-mix(in srgb,var(--gold) 12%,transparent)}',
        '.bfb-pay-status.is-err{color:var(--seal);background:color-mix(in srgb,var(--seal) 12%,transparent)}',
        '.bfb-pay-status.is-info{color:var(--text-2);background:var(--card-2)}',
        '.bfb-pay-note{margin:0;font-size:11.5px!important;line-height:1.5;color:var(--muted)!important;word-break:keep-all}',
        '.bfb-pay-dialog:focus{outline:none}',
        '@media (max-width:360px){.bfb-pay-name{font-size:13.5px}.bfb-pay-desc{font-size:11.5px}.bfb-pay-buy{min-width:74px;padding:8px 9px;font-size:13px}.bfb-pay-item{padding:10px 9px;gap:8px}}'
      ].join('\n');
      document.head.appendChild(st);
      styleInjected = true;
    }
    modal = document.createElement('div');
    modal.className = 'modal';
    modal.id = 'modalBilling';
    modal.hidden = true;
    modal.innerHTML = [
      '<div class="dialog bfb-pay-dialog" role="dialog" aria-modal="true" aria-labelledby="payTitle">',
      '  <div class="bfb-pay-head">',
      '    <span class="bfb-pay-stamp" aria-hidden="true">🔒</span>',
      '    <div>',
      '      <h2 id="payTitle">말투 팩 잠금</h2>',
      '      <p class="bfb-pay-lead" id="payLead"></p>',
      '    </div>',
      '  </div>',
      '  <div class="bfb-pay-list" id="payList"></div>',
      '  <p class="bfb-pay-status" id="payStatus" role="status" aria-live="polite" hidden></p>',
      '  <button type="button" class="btn outline block" id="payRestore">이미 산 팩 복원하기</button>',
      '  <button type="button" class="btn ghost block" id="payClose">닫기</button>',
      '  <p class="bfb-pay-note">결제·영수증·환불은 Google Play에서 처리돼요. 한 번 산 팩은 계정에 남아 다른 기기에서도 ‘복원하기’로 열 수 있어요.</p>',
      '</div>'
    ].join('\n');
    document.body.appendChild(modal);
    elList = modal.querySelector('#payList');
    elStatus = modal.querySelector('#payStatus');
    elTitle = modal.querySelector('#payTitle');
    elLead = modal.querySelector('#payLead');
    elRestore = modal.querySelector('#payRestore');
    elClose = modal.querySelector('#payClose');

    modal.addEventListener('click', function(e){ if (e.target === modal) closeModal(); });
    elClose.addEventListener('click', closeModal);
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && modal && !modal.hidden) closeModal(); });
    elRestore.addEventListener('click', onRestoreClick);
  }

  function setStatus(msg, kind){
    if (!elStatus) return;
    if (!msg){ elStatus.hidden = true; elStatus.textContent = ''; elStatus.className = 'bfb-pay-status'; return; }
    elStatus.hidden = false;
    elStatus.textContent = msg;
    elStatus.className = 'bfb-pay-status is-' + (kind || 'info');
  }

  function rowOrder(targetPack){
    var rest = ORDER.filter(function(id){ return id !== 'pack_all' && id !== targetPack; });
    return [targetPack, 'pack_all'].concat(rest);
  }

  function renderList(){
    if (!elList) return;
    var targetPack = PERSONA_TO_PACK[currentPersona];
    var order = rowOrder(targetPack);
    elList.innerHTML = '';
    order.forEach(function(packId){
      var c = CATALOG[packId];
      if (!c) return;
      var isTarget = packId === targetPack;
      var isBundle = packId === 'pack_all';
      var has = packOwned(packId);

      var row = document.createElement('div');
      row.className = 'bfb-pay-item' + (isTarget ? ' is-target' : '') + (isBundle ? ' is-bundle' : '');
      row.dataset.pack = packId;

      var ico = document.createElement('div');
      ico.className = 'bfb-pay-ico'; ico.setAttribute('aria-hidden', 'true'); ico.textContent = c.emoji;

      var info = document.createElement('div'); info.className = 'bfb-pay-info';
      var nm = document.createElement('div'); nm.className = 'bfb-pay-name';
      nm.appendChild(document.createTextNode(c.name));
      if (isTarget){ var b1 = document.createElement('span'); b1.className = 'bfb-pay-badge'; b1.textContent = '고른 팩'; nm.appendChild(b1); }
      if (isBundle){ var b2 = document.createElement('span'); b2.className = 'bfb-pay-badge'; b2.textContent = '한 번에 3종'; nm.appendChild(b2); }
      var ds = document.createElement('div'); ds.className = 'bfb-pay-desc'; ds.textContent = c.desc;
      info.appendChild(nm); info.appendChild(ds);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn primary bfb-pay-buy';
      btn.dataset.buy = packId;
      if (has){
        btn.textContent = '보유 중';
        btn.disabled = true;
      } else if (busy){
        btn.textContent = '결제 중…';
        btn.disabled = true;
      } else {
        btn.textContent = priceOf(packId) || '구매';
        btn.disabled = false;
        btn.addEventListener('click', function(){ onBuyClick(packId); });
      }
      row.appendChild(ico); row.appendChild(info); row.appendChild(btn);
      elList.appendChild(row);
    });
    elRestore.disabled = !!busy;
  }

  function friendlyError(err){
    var code = (err && err.code) || '';
    var msg = (err && err.message) || '';
    if (code === 'billing_unavailable' || /unavailable|not available|service/i.test(msg) && /billing/i.test(msg)){
      return '지금은 Google Play 결제를 사용할 수 없어요. Play 스토어에 등록된 앱인지 확인해 주세요.';
    }
    if (code === 'ITEM_ALREADY_OWNED') return '이미 산 팩이에요. ‘복원하기’를 눌러 열어 주세요.';
    if (code === 'ITEM_UNAVAILABLE' || code === 'PRODUCT_UNAVAILABLE') return '이 상품은 지금 구매할 수 없어요. Play Console에서 상품이 활성화됐는지 확인해 주세요.';
    if (code === 'NETWORK_ERROR' || code === 'SERVICE_UNAVAILABLE' || code === 'SERVICE_DISCONNECTED' || code === 'SERVICE_TIMEOUT'){
      return '인터넷 연결이나 Play 스토어 상태를 확인한 뒤 다시 시도해 주세요.';
    }
    return '결제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.' + (code ? ' (' + code + ')' : '');
  }

  function onBuyClick(packId){
    if (busy) return;
    busy = true;
    setStatus('', null);
    renderList();
    purchase(packId).then(function(res){
      busy = false;
      var status = res && res.status;
      if (status === 'purchased' || status === 'acknowledged'){
        setStatus('✅ 결제 완료! 말투 팩이 열렸어요.', 'ok');
        renderList();
        var done = currentDone;
        refresh().catch(function(){}).then(function(){
          setTimeout(function(){
            closeModal();
            if (typeof done === 'function') done(packId);
          }, 900);
        });
      } else if (status === 'cancelled'){
        setStatus('결제를 취소했어요. 이 팩은 그대로 잠겨 있어요.', 'warn');
        renderList();
      } else if (status === 'pending'){
        setStatus('결제 승인을 기다리고 있어요. 승인이 끝나면 자동으로 열려요.', 'warn');
        renderList();
      } else {
        setStatus('결제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.', 'err');
        renderList();
      }
    }).catch(function(err){
      busy = false;
      setStatus(friendlyError(err), 'err');
      renderList();
    });
  }

  function onRestoreClick(){
    if (busy) return;
    busy = true;
    setStatus('구매 내역을 확인하는 중…', 'info');
    renderList();
    refresh().then(function(res){
      busy = false;
      renderList();
      if (res && res.owned && res.owned.length){
        setStatus('✅ 구매한 팩을 복원했어요.', 'ok');
        var hasLockedTarget = currentPersona && !isOwned(currentPersona);
        if (!hasLockedTarget && typeof currentDone === 'function'){
          var done = currentDone;
          setTimeout(function(){ closeModal(); done('restored'); }, 800);
        }
      } else {
        setStatus('이 계정에서 복원할 구매 내역을 찾지 못했어요.', 'warn');
      }
    }).catch(function(err){
      busy = false;
      renderList();
      setStatus(friendlyError(err), 'err');
    });
  }

  function closeModal(){
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    busy = false;
    currentDone = null;
    currentPersona = null;
  }

  function openPurchase(personaId, onDone){
    if (!enabled() || !PERSONA_TO_PACK[personaId]) return;
    ensureModal();
    currentPersona = personaId;
    currentDone = typeof onDone === 'function' ? onDone : null;
    busy = false;
    var pname = { boss: '호랑이 상사', mom: '잔소리 엄마', reaper: '저승사자' }[personaId] || '캐릭터';
    elTitle.textContent = '🔒 ' + pname + ' 팩은 유료예요';
    elLead.textContent = '이 팩을 열면 관상 팩폭과 ‘부자 되는 상’ 한마디가 ' + pname + ' 말투로 바뀌어요. 한 번 결제하면 계속 쓸 수 있어요.';
    setStatus('', null);
    renderList();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    var dlg = modal.querySelector('.bfb-pay-dialog');
    if (dlg) dlg.setAttribute('tabindex', '-1');
    setTimeout(function(){ try{ dlg.focus({ preventScroll: true }); }catch(e){} }, 40);
    // Play에서 실제 가격·보유 상태를 새로 확인한다 (실패해도 캐시로 계속 동작)
    refresh().then(function(){ renderList(); }).catch(function(){});
    loadProducts().then(function(){ renderList(); }).catch(function(){});
  }

  /* ---------- 앱 시작 훅 ---------- */
  function init(onChange){
    if (typeof onChange === 'function') listeners.push(onChange);
    if (!enabled()) return;
    var desc = document.getElementById('personaDesc');
    if (desc) desc.textContent = '기본 관상가는 무료, 호랑이 상사·잔소리 엄마·저승사자는 캐릭터 말투 팩이에요. 팩을 열면 팩폭과 절약 조언이 바로 바뀝니다.';
    document.addEventListener('visibilitychange', function(){
      if (document.hidden) return;
      refresh().catch(function(){});
      loadProducts().catch(function(){});
    });
    refresh().catch(function(){});
    loadProducts().catch(function(){});
  }

  window.BFBStore = {
    enabled: enabled,
    isOwned: isOwned,
    isLocked: isLocked,
    priceLabel: priceLabel,
    openPurchase: openPurchase,
    refresh: refresh,
    loadProducts: loadProducts,
    init: init,
    catalog: CATALOG
  };
})();
