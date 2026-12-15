(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root.document?.currentScript) {
    const script = root.document.currentScript;
    if (script.hasAttribute('data-t12-product')) {root.XBT12Content=api;return;}
    api.mount(root.document,root,script.src,script.hasAttribute('data-t12-updates'),
      script.hasAttribute('data-t12-family-reference'));
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const KINDS = Object.freeze([
    'days', 'weeks', 'stages', 'care-topics', 'menus', 'recipes', 'activities',
    'warnings', 'evidence', 'media'
  ]);
  const MODES = Object.freeze(['vaginal', 'caesarean']);
  const MEAL_LABELS = Object.freeze({breakfast:'早餐', lunch:'午餐', dinner:'晚餐', snack:'可选加餐'});
  const MEDIA_TARGET = Object.freeze({recipe_video:'recipes', activity_video:'activities'});
  const DAY_MS = 86400000;
  const VIEWS = Object.freeze(['overview', 'days', 'food', 'activity', 'care', 'warnings']);
  const validObject = x => Boolean(x && typeof x === 'object' && !Array.isArray(x));

  function requireValue(condition, description) {
    if (!condition) throw new Error('T12 content: ' + description);
  }

  const nonempty = text => typeof text === 'string' && text.trim().length > 0;
  function safeHttps(value) {
    if (!nonempty(value)) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch (_) {
      return false;
    }
  }
  function validSources(sources) {
    return Array.isArray(sources) && sources.length > 0 && sources.every(source =>
      validObject(source) && nonempty(source.title) && safeHttps(source.url));
  }

  function checkManifest(manifest) {
    requireValue(validObject(manifest) && manifest.schemaVersion === 1, '不支持的结构版本');
    requireValue(typeof manifest.contentVersion === 'string' &&
      /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(manifest.contentVersion), '内容版本无效');
    requireValue(manifest.releaseStatus === 'research_only', '本版只读取研究目录');
    requireValue(validObject(manifest.files) && Object.keys(manifest.files).length === KINDS.length &&
      KINDS.every(kind => manifest.files[kind] === kind + '.json'), '资源清单不完整或路径无效');
    return manifest;
  }

  function validateContent(manifest, documents) {
    checkManifest(manifest);
    const catalog = Object.create(null);
    const allIds = new Set();
    for (const kind of KINDS) {
      const doc = documents[kind];
      requireValue(validObject(doc) && doc.schemaVersion === manifest.schemaVersion &&
        doc.contentVersion === manifest.contentVersion && Array.isArray(doc.items), '内容包不完整或版本不一致：' + kind);
      const items = new Map();
      for (const item of doc.items) {
        requireValue(validObject(item) && typeof item.id === 'string' &&
          /^[A-Za-z0-9]+(?:[-:][A-Za-z0-9]+)*$/.test(item.id), 'ID 无效：' + kind);
        requireValue(!allIds.has(item.id), 'ID 重复：' + item.id);
        const reviews = kind === 'media' ? ['research_only','approved','rejected'] : ['research_only'];
        requireValue(reviews.includes(item.reviewStatus), '未识别的审核状态：' + item.id);
        allIds.add(item.id);
        items.set(item.id, item);
      }
      catalog[kind] = items;
    }
    for (const kind of KINDS) {
      for (const item of catalog[kind].values()) {
        if (!('refs' in item)) continue;
        requireValue(validObject(item.refs), '关联结构无效：' + item.id);
        for (const [target, ids] of Object.entries(item.refs)) {
          requireValue(KINDS.includes(target) && Array.isArray(ids) &&
            new Set(ids).size === ids.length && ids.every(id => catalog[target].has(id)), '关联缺失或重复：' + item.id);
        }
      }
    }

    const household = documents.recipes.householdContext;
    requireValue(validObject(household) && household.kind === 'household_cooking_example' &&
      [household.applicability, household.portion, household.foodSafety].every(nonempty), '缺少家常菜适用或食安说明');
    requireValue(catalog.menus.size === 14 && catalog.recipes.size === 20, '菜单或菜谱覆盖不完整');
    for (const item of catalog.recipes.values()) {
      const recipe = item.householdRecipe;
      requireValue(validObject(recipe) && [recipe.title,recipe.ingredients,recipe.time,recipe.cookingNote,recipe.substitution].every(nonempty) &&
        Array.isArray(recipe.steps) && recipe.steps.length >= 2 && recipe.steps.every(nonempty) &&
        item.refs?.evidence?.length > 0, '菜谱详情或依据不完整：' + item.id);
    }
    for (const item of catalog.menus.values()) {
      const meals = item.householdExample?.meals;
      const slots = Object.keys(MEAL_LABELS);
      requireValue(Array.isArray(meals) && meals.length === slots.length &&
        meals.every((m,i) => validObject(m) && m.slot === slots[i] &&
          typeof m.accompaniment === 'string' && Array.isArray(m.recipeIds) && m.recipeIds.length &&
          new Set(m.recipeIds).size === m.recipeIds.length && m.recipeIds.every(id => catalog.recipes.has(id))), '菜单餐次不完整：' + item.id);
      const actual = [...new Set(meals.flatMap(m => m.recipeIds))];
      requireValue(actual.length === item.refs?.recipes?.length &&
        actual.every(id => item.refs.recipes.includes(id)), '菜谱与菜单引用不一致：' + item.id);
    }
    requireValue(nonempty(documents.activities.researchContext) && catalog.activities.size === 7, '活动目录不完整');
    for (let i = 0; i < 7; i++) {
      const item = catalog.activities.get('X' + i), card = item?.researchPreview;
      requireValue(validObject(card) && [card.title,card.purpose,card.before,card.amount,card.stop].every(nonempty) &&
        Array.isArray(card.steps) && card.steps.length >= 2 && card.steps.every(nonempty) &&
        validObject(card.deliveryNotes) && Object.keys(card.deliveryNotes).length === MODES.length &&
        MODES.every(mode => nonempty(card.deliveryNotes[mode])) &&
        item.refs?.evidence?.length > 0, '活动研究说明或依据不完整：X' + i);
    }
    for (const item of catalog.media.values()) {
      const target = MEDIA_TARGET[item.kind];
      requireValue(Object.hasOwn(MEDIA_TARGET,item.kind) && item.refs?.[target]?.length === 1 &&
        Object.values(MEDIA_TARGET).every(kind => kind === target || !item.refs[kind]?.length), '视频须只关联一种具体内容：' + item.id);
    }
    requireValue(catalog.days.size === 42, '日卡覆盖不完整');
    for (let n = 1; n <= 42; n++) {
      const day = catalog.days.get('D' + String(n).padStart(2, '0'));
      requireValue(day?.day === n && Array.isArray(day.deliveryModes) &&
        new Set(day.deliveryModes).size === day.deliveryModes.length &&
        day.deliveryModes.every(mode => MODES.includes(mode)), '日卡或分娩分支无效');
      requireValue(['stages','menus','recipes','activities'].every(kind => day.refs?.[kind]?.length === 1) &&
        day.refs?.evidence?.length > 0, '日卡缺少关键关联：' + day.id);
      const copy = day.researchPreview;
      requireValue(validObject(copy) && nonempty(copy.title) && nonempty(copy.focus) &&
        validObject(copy.deliveryNotes) && Object.keys(copy.deliveryNotes).length === day.deliveryModes.length &&
        day.deliveryModes.every(mode => nonempty(copy.deliveryNotes[mode])), '缺少日卡研究原文或分娩分支不符：' + day.id);
      const stage = catalog.stages.get(day.refs.stages[0]);
      requireValue(Number.isInteger(stage.start) && Number.isInteger(stage.end) &&
        stage.start <= n && n <= stage.end, '日卡与阶段不匹配：' + day.id);
    }
    for (const stage of catalog.stages.values()) {
      const copy = stage.researchPreview;
      requireValue(validObject(copy) && nonempty(copy.title) && nonempty(copy.focus) &&
        nonempty(copy.applicability), '缺少阶段研究说明：' + stage.id);
    }
    for (const item of catalog['care-topics'].values()) {
      const copy = item.researchPreview;
      requireValue(validObject(copy) && nonempty(copy.title) && nonempty(copy.body) &&
        (copy.deliveryMode === 'all' || MODES.includes(copy.deliveryMode)) &&
        item.refs?.evidence?.length > 0, '缺少通用照护或依据：' + item.id);
    }
    for (const item of catalog.evidence.values()) {
      requireValue(nonempty(item.summary) && validSources(item.sources), '依据缺失或链接无效：' + item.id);
    }

    const weekContext=documents.weeks.researchContext;
    requireValue(validObject(weekContext) && nonempty(weekContext.applicability) && nonempty(weekContext.feeding) &&
      validObject(weekContext.deliveryNotes) && MODES.every(mode=>nonempty(weekContext.deliveryNotes[mode])), '缺少续期公共说明');
    let next = 43;
    const weeks = [...catalog.weeks.values()].sort((a, b) => a.start - b.start);
    requireValue(weeks.length === 20, '续期覆盖不完整');
    for (const [index, week] of weeks.entries()) {
      const end = Math.min(next + 6, 180);
      requireValue(week.id === 'week:W' + String(index + 7).padStart(2, '0') &&
        week.start === next && week.end === end, '续期区间无效：' + week.id);
      const copy = week.researchPreview;
      requireValue(validObject(copy) && [copy.title,copy.focus,copy.detail,copy.food,copy.family,copy.activity].every(nonempty) &&
        week.refs?.activities?.length === 1 && week.refs?.['care-topics']?.length === 1 && week.refs?.evidence?.length > 0,
        '续期文字或引用不完整：' + week.id);
      next = end + 1;
    }
    requireValue(next === 181, '续期结束日期无效');
    requireValue(catalog.warnings.size === 7 && Array.from({length:7}, (_, i) => i + 1)
      .every(n => catalog.warnings.has('warning:W' + n)), '警示目录不完整');
    const emergency = documents.warnings.researchPreview?.emergency;
    requireValue(nonempty(emergency), '缺少就医指南的紧急提示');
    for (const item of catalog.warnings.values()) {
      const copy = item.researchPreview;
      requireValue(validObject(copy) && nonempty(copy.title) && nonempty(copy.body) &&
        nonempty(copy.evidenceNote) && validSources(copy.sources), '缺少警示原文或依据：' + item.id);
    }
    return {manifest, catalog, weeks, emergency, household, activityContext:documents.activities.researchContext, weekContext};
  }

  async function loadContent(fetchResource, scriptUrl) {
    const base = new URL('./content/', scriptUrl);
    const get = async filename => {
      const r = await fetchResource(new URL(filename, base).href, {
        credentials: 'omit', cache: 'no-store', redirect: 'error'
      });
      if (!r.ok) throw new Error('T12 静态内容暂不可用');
      return r.json();
    };
    const manifest = checkManifest(await get('manifest.json'));
    const rows = await Promise.all(KINDS.map(async kind => [kind, await get(manifest.files[kind])]));
    return validateContent(manifest, Object.fromEntries(rows));
  }

  const CONTENT_LOCATOR = 'channel.json';
  const CONTENT_SEED = 'bundled.json';
  const CONTENT_TIMEOUT_MS = 5500;
  const HEX = /^[a-f0-9]{64}$/;

  function checkChannel(m) {
    requireValue(validObject(m) && m.protocolVersion === 1 && m.schemaVersion === 1 &&
      Number.isSafeInteger(m.sequence) && m.sequence > 0 && m.releaseStatus === 'research_only' &&
      typeof m.contentVersion === 'string' && /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(m.contentVersion) &&
      HEX.test(m.sha256) && typeof m.sha256 === 'string' &&
      Array.isArray(m.revoked) && m.revoked.every(h=>typeof h==='string' && HEX.test(h)) &&
      new Set(m.revoked).size === m.revoked.length && !m.revoked.includes(m.sha256), '内容频道或撤回清单无效');
    return m;
  }

  async function verifiedBundle(descriptor, raw, digest) {
    requireValue(typeof raw === 'string' && (await digest(raw)) === descriptor.sha256, '内容包哈希校验失败');
    const {manifest, documents} = JSON.parse(raw);
    requireValue(manifest?.schemaVersion === descriptor.schemaVersion &&
      manifest.contentVersion === descriptor.contentVersion &&
      manifest.releaseStatus === descriptor.releaseStatus, '内容包元数据不匹配');
    return validateContent(manifest,documents);
  }

  async function loadVersionedContent(host, scriptUrl, previous = null) {
    const base = new URL('./content/',scriptUrl), statePrefix=new URL('./local-snapshot-',base).href;
    const legacyPrefix = new URL('./local-state-',base).href;
    const cacheKey = (sequence,complete) => statePrefix+(complete?'complete-':'channel-')+sequence+'.json';
    const digest = async raw => {
      const bytes=await host.crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
    };
    const get = async filename => {
      const result=await host.fetch(new URL(filename,base).href,{
        credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(CONTENT_TIMEOUT_MS)
      });
      if(!result.ok) throw Error('T12 静态内容暂不可用');
      return result;
    };
    let cache=null, storageFailed=false;
    const states = new Map(), verified = new Map();
    function remember(descriptor, raw) {
      checkChannel(descriptor);
      const before=states.get(descriptor.sequence);
      if (before) {
        const key = m => JSON.stringify([m.schemaVersion,m.contentVersion,m.sha256,[...m.revoked].sort()]);
        requireValue(key(before.descriptor)===key(descriptor),'同一发布序号指向不同内容');
        if (!raw) return before;
      }
      const value={descriptor,raw};
      states.set(descriptor.sequence,value);
      return value;
    }
    const store = async ({descriptor,raw}) => {
      if (!cache) return;
      try {
        await cache.put(cacheKey(descriptor.sequence,Boolean(raw)),new Response(JSON.stringify({descriptor,raw})));
      } catch (_) {storageFailed=true;}
    };
    if (previous) for (const value of previous.states) remember(value.descriptor,value.raw);
    try {
      cache = await host.caches?.open('xiaobao-t12-content-v1');
      if (!cache) storageFailed=true;
      for (const request of (cache ? await cache.keys() : [])) {
        const legacy = request.url.startsWith(legacyPrefix) && /^\d+\.json$/.test(request.url.slice(legacyPrefix.length));
        const current = request.url.startsWith(statePrefix) && /^(?:channel|complete)-\d+\.json$/.test(request.url.slice(statePrefix.length));
        if (!legacy && !current) continue;
        try {
          const result=await cache.match(request);
          const {descriptor,raw}=await result.json();
          if (request.url===cacheKey(descriptor.sequence,Boolean(raw)) ||
              (legacy && request.url===legacyPrefix+descriptor.sequence+'.json')) remember(descriptor,raw);
        } catch (_) { /* another complete snapshot may still be usable */ }
      }
    } catch (_) {storageFailed=true;}

    async function verify({descriptor,raw}) {
      if (!raw) return null;
      const key=JSON.stringify([descriptor.sha256,descriptor.contentVersion,raw]);
      if (verified.has(key)) return verified.get(key);
      const pack=await verifiedBundle(descriptor,raw,digest);
      verified.set(key,pack);
      return pack;
    }
    let updateFailed=false;
    const seedNeeded=!states.size;
    async function loadSeed() {
      const {descriptor,raw}=await (await get(CONTENT_SEED)).json();
      checkChannel(descriptor);
      await verify({descriptor,raw});
      const value=remember(descriptor,raw);
      await store(value);
    }
    if (seedNeeded) {
      // On first use, even when offline, the application shell may already hold this verified bundled copy.
      try {await loadSeed();} catch (_) { /* leave the result honest if no bundle is readable */ }
    }
    try {
      const channel=checkChannel(await (await get(CONTENT_LOCATOR)).json());
      requireValue(channel.sequence>=Math.max(0,...states.keys()),'内容频道比已知发布旧');
      const existing=states.get(channel.sequence);
      const learned=remember(channel,null);
      // Remember a newer release's revocations even if its payload is not yet reachable.
      if (!existing) await store(learned);
      const revoked=new Set([...states.values()].flatMap(value=>value.descriptor.revoked));
      requireValue(!revoked.has(channel.sha256),'此内容包已撤回');
      let raw=[...states.values()].find(x=>x.descriptor.sha256===channel.sha256 && x.raw)?.raw;
      let pack=null;
      if (raw) {
        try { pack=await verify({descriptor:channel,raw}); } catch (_) { /* retry from network */ }
      }
      if (!pack) {
        raw=await (await get('packages/'+channel.sha256+'.json')).text();
        await verify({descriptor:channel,raw});
      }
      if (learned.raw!==raw) await store(remember(channel,raw));
    } catch (_) {updateFailed=true;}

    let revoked=new Set([...states.values()].flatMap(value=>value.descriptor.revoked));
    const eligible=()=>[...states.values()].sort((a,b)=>b.descriptor.sequence-a.descriptor.sequence);
    for(let attempt=0;attempt<2;attempt++){
      for (const value of eligible()) {
        if (revoked.has(value.descriptor.sha256)) continue;
        try {
          const pack=await verify(value);
          if (pack) return {pack,sequence:value.descriptor.sequence,sha256:value.descriptor.sha256,updateFailed,storageFailed,states:[...states.values()]};
        } catch (_) { /* do not mix a damaged package with another version */ }
      }
      if (seedNeeded || attempt===1) break;
      try {await loadSeed();} catch (_) {break;}
      revoked=new Set([...states.values()].flatMap(value=>value.descriptor.revoked));
    }
    return {pack:null,sequence:null,updateFailed:true,storageFailed,states:[...states.values()]};
  }

  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const timestamp = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
  }

  function selectReadingDay(pack, day, deliveryMode = '') {
    if (!Number.isInteger(day) || day < 1) return {kind: 'preview'};
    if (day > 180) return {kind: 'complete', day};
    if (day > 42) return {kind: 'week', day, record: pack.weeks.find(w => w.start <= day && day <= w.end), mode: MODES.includes(deliveryMode) ? deliveryMode : ''};
    const record = pack.catalog.days.get('D' + String(day).padStart(2, '0'));
    const mode = record.deliveryModes.includes(deliveryMode) ? deliveryMode : '';
    return {kind: 'day', day, record, mode};
  }

  function selectDay(pack, deliveryDate, today, deliveryMode = '') {
    const start = parseDate(deliveryDate), end = parseDate(today);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return {kind: 'preview'};
    return selectReadingDay(pack, (end - start) / DAY_MS + 1, deliveryMode);
  }

  function evidenceFor(pack, item) {
    return (item.refs?.evidence ?? []).map(id => pack.catalog.evidence.get(id));
  }

  // B/C share the catalog; clinical prose is strictly opt-in research material, never a default guide.
  function getResearchView(pack, section, {enabled = false, selection, deliveryMode = ''} = {}) {
    if (!enabled || !pack || pack.manifest.releaseStatus !== 'research_only') return [];
    if (section === 'days' && selection?.kind === 'day') {
      const {record, mode} = selection;
      const copy = record.researchPreview;
      const stage = pack.catalog.stages.get(record.refs.stages[0]).researchPreview;
      const modeLabel = mode === 'vaginal' ? '顺产' : '剖宫产';
      return [
        {title: '每日重点 · ' + copy.title, lines: [copy.focus,
          ...(mode ? [modeLabel + '补充：' + copy.deliveryNotes[mode]] : [])],
          evidence: evidenceFor(pack, record)},
        {title: '阶段特点 · ' + stage.title, lines: [stage.focus, stage.applicability]}
      ];
    }
    if (section === 'days' && selection?.kind === 'week') {
      const {record,mode} = selection, copy=record.researchPreview;
      const notes = mode ? [(mode === 'vaginal'?'顺产：':'剖宫产：')+pack.weekContext.deliveryNotes[mode]] : [];
      return [{title:copy.title,lines:[copy.focus,copy.detail],extra:[
        ...notes, '生活与家庭支持：'+copy.family, '饮食参考：'+copy.food, '活动阅读提示：'+copy.activity
      ],evidence:evidenceFor(pack,record)}];
    }
    if (section === 'care') {
      return [...pack.catalog['care-topics'].values()]
        .filter(item => item.researchPreview.deliveryMode === 'all' || item.researchPreview.deliveryMode === deliveryMode)
        .map(item => ({title:item.researchPreview.title, lines:[item.researchPreview.body], evidence:evidenceFor(pack,item)}));
    }
    if (section === 'warnings') {
      return [{title:'紧急情况',lines:[pack.emergency],urgent:true},
        ...[...pack.catalog.warnings.values()].map(item => ({
          title:item.researchPreview.title, lines:[item.researchPreview.body],
          evidence:[{sources:item.researchPreview.sources}]
        }))];
    }
    return [];
  }

  function mealFor(pack, selection, menuOverride = '') {
    const day = selection?.kind === 'day' ? selection.record : null;
    const menu = pack.catalog.menus.get(menuOverride) ?? (day && pack.catalog.menus.get(day.refs.menus[0]));
    const recipe = day && pack.catalog.recipes.get(day.refs.recipes[0]);
    return {
      menu: menu ?? null,
      featured: recipe && !menu?.refs.recipes.includes(recipe.id) ? recipe : null
    };
  }

  function videosFor(pack, kind, id, today) {
    if (!Object.hasOwn(MEDIA_TARGET,kind) || !pack.catalog[MEDIA_TARGET[kind]].has(id)) return [];
    const now = parseDate(today);
    return [...pack.catalog.media.values()].filter(item => {
      if (item.kind !== kind || item.refs?.[MEDIA_TARGET[kind]]?.[0] !== id ||
        item.reviewStatus !== 'approved' || item.releaseStatus !== 'released' ||
        item.linkStatus !== 'valid' || !safeHttps(item.url) ||
        ![item.title,item.source,item.applicability,item.notes].every(nonempty)) return false;
      const checked = parseDate(item.checkedOn), expires = parseDate(item.validUntil);
      return Number.isFinite(now) && Number.isFinite(checked) && Number.isFinite(expires) &&
        checked <= now && now <= expires;
    });
  }

  const recipeVideos = (pack, id, today) => videosFor(pack,'recipe_video',id,today);
  const activityVideos = (pack, id, today) => videosFor(pack,'activity_video',id,today);

  function localDate(now) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now);
    const take = type => parts.find(x => x.type === type).value;
    return take('year') + '-' + take('month') + '-' + take('day');
  }

  function mount(doc, host, scriptUrl, useUpdates = false, familyReference = false) {
    const byId = id => doc.getElementById(id);
    const panel = byId('maternal-health'), entry = byId('t12Entry'), dialog = byId('t12Guide');
    if (!panel || !entry || !dialog || typeof dialog.showModal !== 'function' ||
      typeof host.fetch !== 'function') return;
    const open = byId('t12Open'), offlineOpen = familyReference ? byId('t12OfflineOpen') : null, close = byId('t12Close'), nav = byId('t12Nav');
    const options = byId('t12Options'), date = byId('t12Date'), delivery = byId('t12Delivery');
    const browse = byId('t12BrowseDay'), research = byId('t12Research'), review = byId('t12ResearchStatus');
    const version = byId('t12Version'), body = byId('t12Body'), retry = byId('t12Retry');
    if (![open,close,nav,options,date,delivery,browse,review,version,body,retry].every(Boolean) || (!familyReference && !research)) return;
    const buttons = Array.from(nav.querySelectorAll('[data-t12-view]'));
    for (let n = 1; n <= 180; n++) {
      const option = doc.createElement('option');
      option.value = String(n);
      option.textContent = '产后第 ' + n + ' 天';
      browse.append(option);
    }
    let view = 'overview', state = 'idle', pack = null, pending = null, researchEnabled = familyReference;
    let versionState = null, checkedAt = -Infinity;
    let readingScroll = null, careFromReading = false, careTopicId='';
    function clearReadingLinks() { readingScroll=null;careFromReading=false;careTopicId=''; }
    function rememberReading() { readingScroll=dialog.scrollTop; }
    function returnToReading() {
      view='days';
      render();
      if (Number.isFinite(readingScroll)) dialog.scrollTop=readingScroll;
      readingScroll=null;
    }
    let activityId = '', activityFromReading = false;
    function resetActivity() { activityId = ''; activityFromReading = false; }
    let foodPane = 'menu', recipeId = '', previousFoodPane = 'menu', menuOverride = '', foodFromDay = false;

    function resetFood() {
      foodPane = 'menu';
      recipeId = '';
      previousFoodPane = 'menu';
      menuOverride = '';
      foodFromDay = false;
    }
    let offlineReading = false;
    const liveAccess = () => doc.body.dataset.formalFamilyReady === 'true' && panel.classList.contains('active');
    const isOffline = () => host.navigator?.onLine === false;
    // The offline entry opens only the compiled public reference. It never enables account data.
    const access = () => offlineReading || liveAccess();
    const showOfflineEntry = () => { if (offlineOpen) offlineOpen.hidden = !isOffline(); };
    const referenceCopy = '家庭健康参考，内容未经临床专业人员审核，不替代医嘱或就医。';
    const warningCopy = familyReference
      ? '本页不能判断病情。如有紧急情况，请立即求助，不要等待页面加载。'
      : '就医指南尚在审核，本预览不提供分诊或自动报警。身体不适请联系医护；紧急情况请及时求助，不要等待本页内容。';

    function add(tag, text, parent) {
      const el = doc.createElement(tag);
      if (text) el.textContent = text;
      parent.append(el);
      return el;
    }

    function renderCards(cards) {
      for (const card of cards) {
        const section = add('section', '', body);
        section.className = card.urgent ? 't12-card t12-urgent' : 't12-card';
        add('h4', card.title, section);
        for (const line of card.lines) add('p', line.replace(/\*\*/g, ''), section);
        if (card.extra?.length) {
          const details = add('details','',section);
          add('summary','适用说明与家人能帮的事',details);
          for (const line of card.extra) add('p',line,details);
        }
        if (card.evidence?.length) {
          const details = add('details', '', section);
          add('summary', '依据与审核状态', details);
          add('p', familyReference ? '资料依据，未经临床专业人员审核。' : '研究资料引用，待临床专业人员审核。', details);
          for (const item of card.evidence) {
            if (item.summary) add('p', item.summary, details);
            const list = add('ul', '', details);
            for (const source of item.sources) {
              const a = add('a', source.title, add('li','',list));
              a.href = source.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
            }
          }
        }
      }
    }

    function button(text, parent, activate) {
      const el = add('button', text, parent);
      el.type = 'button';
      el.className = 'btn secondary t12-food-button';
      el.addEventListener('click', () => {
        if (!dialog.open || !access() || !researchEnabled) return;
        activate();
        body.focus({preventScroll:true});
      });
      return el;
    }

    function currentSelection() {
      const today = localDate(new Date());
      return browse.value ? selectReadingDay(pack, Number(browse.value), delivery.value)
        : selectDay(pack, date.value, today, delivery.value);
    }

    function recipeButton(id, where) {
      const item = pack.catalog.recipes.get(id);
      return button(item.householdRecipe.title, where, () => {
        previousFoodPane = foodPane;
        foodPane = 'recipe';
        recipeId = id;
        render();
      });
    }

    function renderVideos(videos, title, container) {
      if (!videos.length) return;
      add('h4',title,container);
      for (const video of videos) {
        const a = add('a',video.title,container);
        a.href = video.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        add('p',video.source + ' · ' + video.applicability + ' · ' + video.notes,container);
      }
    }

    function renderActivity() {
      if (!researchEnabled) {
        body.textContent = pack.catalog.activities.size + ' 类活动研究资料。这里没有列出可跟练动作，也不会按日期自动开启训练。';
        return;
      }
      add('p',pack.activityContext,body);
      if (!activityId) {
        for (const item of pack.catalog.activities.values()) {
          button(item.researchPreview.title,body,()=>{ activityId=item.id;render(); });
        }
      } else {
        button('返回活动目录',body,()=>{ activityId='';render(); });
        const item = pack.catalog.activities.get(activityId), card = item.researchPreview;
        const mode = delivery.value;
        renderCards([{title:card.title,lines:[
          card.purpose, '开始前：' + card.before, ...card.steps.map((step,i)=> (i+1) + '．' + step),
          '活动量参考：' + card.amount,
          ...(mode === 'caesarean' ? [] : ['顺产补充：' + card.deliveryNotes.vaginal]),
          ...(mode === 'vaginal' ? [] : ['剖宫产补充：' + card.deliveryNotes.caesarean]),
          '何时暂停：' + card.stop
        ],evidence:evidenceFor(pack,item)}]);
        const videos = activityVideos(pack,item.id,localDate(new Date()));
        if (videos.length) {
          const group = add('section','',body);group.className='t12-card';
          add('p','示范供查看，不代表可以跟练；开始与调整以专业指导为准。',group);
          renderVideos(videos,'活动示范视频',group);
        }
        button('身体异常与就医指南',body,()=>{ view='warnings';render(); });
      }
      if (activityFromReading) button('返回当前阅读',body,returnToReading);
    }

    function openActivity(id) {
      rememberReading();
      activityId=id;
      activityFromReading=true;
      view='activity';
      render();
    }

    function renderRecipe(item) {
      const recipe = item.householdRecipe;
      button(previousFoodPane === 'catalog' ? '返回全部菜谱' : '返回配餐示例', body, () => {
        foodPane = previousFoodPane;
        recipeId = '';
        render();
      });
      const section = add('section', '', body);
      section.className = 't12-card';
      add('h4', recipe.title + ' · ' + item.id, section);
      add('p', '家常做法 · ' + recipe.time, section);
      add('h4', '食材和参考用量', section);
      add('p', recipe.ingredients, section);
      add('h4', '怎么做', section);
      const steps = add('ol', '', section);
      recipe.steps.forEach(text => add('li', text, steps));
      add('p', '烹饪提醒：' + recipe.cookingNote, section);
      add('p', '可替换：' + recipe.substitution, section);
      const menus = [...pack.catalog.menus.values()].filter(x=>x.refs.recipes.includes(item.id)).map(x=>x.id);
      add('p', menus.length ? '关联配餐：' + menus.join('、') : '可单独浏览；尚未编入这 14 组轮换配餐。', section);
      const details = add('details', '', section);
      add('summary', '适用说明、食安与资料依据', details);
      add('p', pack.household.applicability, details);
      add('p', pack.household.portion, details);
      add('p', pack.household.foodSafety, details);
      add('p', familyReference ? '以下为膳食和食安资料，不代表这道菜有医学功效。' : '待审核研究稿。以下是膳食或食安背景，不证明这道菜具有医学功效。', details);
      const evidence = add('ul', '', details);
      for (const source of evidenceFor(pack,item).flatMap(e=>e.sources)) {
        const a = add('a',source.title,add('li','',evidence));
        a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';
      }
      renderVideos(recipeVideos(pack,item.id,localDate(new Date())),'做菜视频',section);
    }

    function renderFood() {
      if (!researchEnabled) {
        body.textContent = '这里收录 ' + pack.catalog.menus.size + ' 组配餐与 ' +
          pack.catalog.recipes.size + ' 道家常菜。打开研究稿预览可查看；不提供个性化营养指导。';
        return;
      }
      if (foodPane === 'recipe') {
        renderRecipe(pack.catalog.recipes.get(recipeId));
        return;
      }
      if (foodPane === 'catalog') {
        button('返回配餐示例',body,()=>{foodPane='menu';render();});
        const section=add('section','',body);section.className='t12-card';
        add('h4','全部家常菜谱（' + pack.catalog.recipes.size + ' 道）',section);
        const list=add('div','',section);list.className='t12-food-list';
        for (const id of pack.catalog.recipes.keys()) recipeButton(id,list);
        return;
      }
      if (foodFromDay) button(currentSelection().kind==='week'?'返回续期重点':'返回每日重点',body,returnToReading);
      button('浏览全部菜谱',body,()=>{foodPane='catalog';render();});
      const selection = currentSelection();
      const {menu, featured} = mealFor(pack, selection, menuOverride);
      const panel = add('section','',body);panel.className='t12-card';
      const day = selection.kind === 'day' ? '产后第 ' + selection.day + ' 天 · ' : '';
      add('h4',day+'家常配餐参考',panel);
      add('p','可按家人的习惯和耐受情况换菜。顺产或剖宫产不自动更改菜单；这里不是需要按时完成的饮食处方。',panel);
      add('p',pack.household.applicability,panel);
      const label=add('label','更换一组配餐示例 ',panel);
      const choose=add('select','',label);
      const initial=add('option', day ? '按当天配餐参考' : '请选择一组配餐',choose);
      initial.value='';
      for (const id of pack.catalog.menus.keys()) add('option','配餐 '+id,choose).value=id;
      choose.value=menuOverride;
      choose.addEventListener('change',()=>{
        if(!dialog.open||!access()||!researchEnabled)return;
        menuOverride=pack.catalog.menus.has(choose.value)?choose.value:'';
        render();
        body.focus();
      });
      if (!menu) {
        add('p','未选择第 1–42 天时，可手选一组配餐，也可以直接浏览全部菜谱。',panel);
        return;
      }
      add('h4', '配餐 ' + menu.id, panel);
      for (const meal of menu.householdExample.meals) {
        const row=add('div','',panel);row.className='t12-meal';
        add('h4',MEAL_LABELS[meal.slot],row);
        for (const id of meal.recipeIds) recipeButton(id,row);
        if (meal.accompaniment) add('p','可搭配：'+meal.accompaniment,row);
      }
      if (featured) {
        const aside=add('div','',panel);aside.className='t12-meal';
        add('h4','日卡另有一道家常菜参考',aside);
        recipeButton(featured.id,aside);
      }
    }

    function render() {
      dialog.scrollTop=0;
      buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.t12View === view)));
      options.hidden = !pack || (!['days','care','activity'].includes(view));
      browse.parentElement.hidden = date.parentElement.hidden = view !== 'days';
      retry.hidden = state !== 'error' && !useUpdates;
      retry.disabled = Boolean(pending);
      retry.textContent = useUpdates ? '检查内容更新' : '重新读取内容';
      if (research) {
        research.hidden = !pack;
        research.setAttribute('aria-pressed', String(researchEnabled));
        research.textContent = researchEnabled ? '退出研究稿预览' : '打开研究稿预览';
      }
      review.textContent = familyReference ? referenceCopy : researchEnabled
        ? '研究稿预览 · 待临床审核，不是正式护理或训练指导。'
        : '正式指导尚未开放。研究稿须主动打开，仅供评审。';
      version.textContent = pack ? '内容版本 ' + pack.manifest.contentVersion + ' · 待审核' +
        (versionState?.updateFailed ? ' · 暂用已核验的本地内容' : '') +
        (versionState?.storageFailed ? ' · 本机暂无法保存更新' : '') : '';
      body.textContent = '';
      if (!pack) {
        body.textContent = view === 'warnings' ? warningCopy : state === 'error'
          ? '内容暂时没能加载，可以联网后重试。现有妈妈健康记录照常使用。' : '正在读取静态内容…';
        return;
      }
      const n = kind => pack.catalog[kind].size;
      let selection;
      if (view === 'overview') {
        body.textContent = n('days') + ' 天日卡、' + n('weeks') + ' 段续期。可以先选日期或天数；不用记录身体信息。';
      } else if (view === 'food') {
        renderFood();
        return;
      } else if (view === 'activity') {
        renderActivity();
        return;
      } else if (view === 'care') {
        body.textContent = researchEnabled ? '通用照护单独查阅，日卡不会重复展示。' : '这部分收录共通、顺产和剖宫产照护。打开研究稿预览后可读待审文字。';
      } else if (view === 'warnings') {
        body.textContent = familyReference ? '' : warningCopy;
      } else {
        selection = currentSelection();
        if (selection.kind === 'preview') body.textContent = '可直接选择第 1–180 天。未填实际分娩日期、日期无效或日期还没到时，不计算产后天数。';
        if (selection.kind === 'day') {
          const label = selection.mode === 'vaginal' ? '顺产补充' : selection.mode === 'caesarean' ? '剖宫产补充' : '共通内容';
          body.textContent = '产后第 ' + selection.day + ' 天 · ' + label + '。日期是阅读索引，不代表恢复进度。';
          if (!researchEnabled) add('p','打开研究稿预览后可读每日重点和阶段说明。',body);
        }
        if (selection.kind === 'week') {
          const {start,end}=selection.record;
          body.textContent = '产后第 ' + selection.day + ' 天 · 续期第 ' + start + '–' + end + ' 天。';
          if (researchEnabled) {
            add('p',pack.weekContext.applicability,body);
            const details=add('details','',body);add('summary','关于喂养方式和这些主题',details);
            add('p',pack.weekContext.feeding,details);
          } else add('p','打开研究稿预览可查看对应主题。',body);
        }
        if (selection.kind === 'complete') body.textContent = '已超出 180 天内容范围，仍可浏览其他栏目，不会从第 1 天重新计算。';
      }
      let cards = getResearchView(pack, view, {enabled: researchEnabled, selection, deliveryMode: delivery.value});
      if (view==='care' && careFromReading && researchEnabled) {
        button('返回续期重点',body,returnToReading);
        const topic=pack.catalog['care-topics'].get(careTopicId);
        if (topic) cards=cards.sort((a,b)=>Number(b.title===topic.researchPreview.title)-Number(a.title===topic.researchPreview.title));
      }
      renderCards(cards);
      if (view === 'days' && selection?.kind === 'week' && researchEnabled) {
        button('浏览家常配餐与菜谱',body,()=>{
          rememberReading();resetFood();foodFromDay=true;view='food';render();
        });
        button('查看关联活动资料',body,()=>openActivity(selection.record.refs.activities[0]));
        button('查看相关通用照护',body,()=>{
          rememberReading();careFromReading=true;careTopicId=selection.record.refs['care-topics'][0];view='care';render();
        });
      }
      if (view === 'days' && selection?.kind === 'day' && researchEnabled) {
        button('查看关联活动资料',body,()=>openActivity(selection.record.refs.activities[0]));
        button('查看当天配餐与菜谱',body,()=>{
          rememberReading();
          resetFood();
          foodFromDay = true;
          view = 'food';
          render();
        });
      }
    }

    async function load(force = false) {
      if (pending || (pack && (!useUpdates || (!force && Date.now()-checkedAt < 5*60*1000)))) return;
      state = 'loading';
      pending = useUpdates ? loadVersionedContent(host,scriptUrl,versionState) : loadContent(host.fetch.bind(host),scriptUrl);
      if (!pack) render();
      if (useUpdates) retry.disabled=true;
      try {
        const prior=versionState?.sha256;
        if (useUpdates) {
          versionState=await pending;
          pack=versionState.pack;
          checkedAt=Date.now();
          if (!pack || prior !== versionState.sha256) {
            resetActivity();
            resetFood();
            clearReadingLinks();
          }
        } else pack=await pending;
        state=pack?'ready':'error';
      } catch (_) {
        state='error';
      } finally {
        pending=null;
        if (dialog.open && access()) {
          const scroll=dialog.scrollTop, focused=doc.activeElement;
          render();
          if (Number.isFinite(scroll)) dialog.scrollTop=scroll;
          if (focused && focused.isConnected === false) body.focus({preventScroll:true});
        }
      }
    }

    function openGuide(fromOffline) {
      if (dialog.open || (fromOffline ? !isOffline() : !liveAccess())) return;
      offlineReading = fromOffline;
      close.textContent = fromOffline ? '关闭参考' : '返回妈妈健康';
      view = 'overview';
      date.value = '';
      delivery.value = '';
      browse.value = '';
      researchEnabled = familyReference;
      resetFood();
      resetActivity();
      clearReadingLinks();
      dialog.showModal();
      if (state === 'idle') void load();
      else {
        render();
        if (useUpdates) void load();
      }
    }
    open.addEventListener('click',()=>openGuide(false));
    offlineOpen?.addEventListener('click',()=>openGuide(true));
    if (offlineOpen) {
      showOfflineEntry();
      host.addEventListener('online',showOfflineEntry);
      host.addEventListener('offline',showOfflineEntry);
    }
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      view = 'overview';
      date.value = '';
      delivery.value = '';
      browse.value = '';
      researchEnabled = familyReference;
      resetFood();
      resetActivity();
      clearReadingLinks();
      // Drop research text even while the dialog is closed.
      body.textContent = '';
      if (offlineReading && isOffline()) offlineOpen?.focus();
      else if (liveAccess()) open.focus();
      offlineReading=false;
    });
    buttons.forEach(button => button.addEventListener('click', () => {
      if (!dialog.open || !access() || !VIEWS.includes(button.dataset.t12View)) return;
      clearReadingLinks();
      if (view !== button.dataset.t12View && button.dataset.t12View === 'food') resetFood();
      if (button.dataset.t12View === 'activity') resetActivity();
      view = button.dataset.t12View;
      render();
    }));
    retry.addEventListener('click', () => { if (dialog.open && access()) void load(true); });
    if (useUpdates) {
      host.addEventListener('online',()=>{ if (dialog.open && access()) void load(true); });
      doc.addEventListener('visibilitychange',()=>{
        if (!doc.hidden && dialog.open && access()) void load();
      });
    }
    research?.addEventListener('click', () => {
      if (!dialog.open || !access() || !pack) return;
      researchEnabled = !researchEnabled;
      if (!researchEnabled) { resetFood();resetActivity();clearReadingLinks(); }
      render();
    });
    for (const input of [date, delivery, browse]) input.addEventListener('change', () => {
      if (!dialog.open || !access()) return;
      if (input === date) browse.value = '';
      if (input !== delivery) menuOverride = '';
      render();
    });
    const observer = new host.MutationObserver(() => {
      if (dialog.open && !access()) {
        date.value = '';
        delivery.value = '';
        dialog.close();
      }
    });
    observer.observe(panel, {attributes: true, attributeFilter: ['class']});
    observer.observe(doc.body, {attributes: true, attributeFilter: ['data-formal-family-ready']});
    entry.hidden = false;
  }

  return Object.freeze({checkManifest, validateContent, loadContent, selectDay, selectReadingDay, getResearchView, mealFor, recipeVideos, activityVideos, checkChannel, loadVersionedContent, localDate, mount});
});
