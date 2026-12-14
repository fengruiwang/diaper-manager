(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root.document?.currentScript) {
    api.mount(root.document, root, root.document.currentScript.src);
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const KINDS = Object.freeze([
    'days', 'weeks', 'stages', 'care-topics', 'menus', 'recipes', 'activities',
    'warnings', 'evidence', 'media'
  ]);
  const MODES = Object.freeze(['vaginal', 'caesarean']);
  const DAY_MS = 86400000;
  const VIEWS = Object.freeze(['overview', 'days', 'food', 'activity', 'warnings']);
  const validObject = x => Boolean(x && typeof x === 'object' && !Array.isArray(x));

  function requireValue(condition, description) {
    if (!condition) throw new Error('T12 content: ' + description);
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
        requireValue(item.reviewStatus === 'research_only', '未识别的审核状态：' + item.id);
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

    requireValue(catalog.days.size === 42, '日卡覆盖不完整');
    for (let n = 1; n <= 42; n++) {
      const day = catalog.days.get('D' + String(n).padStart(2, '0'));
      requireValue(day?.day === n && Array.isArray(day.deliveryModes) &&
        new Set(day.deliveryModes).size === day.deliveryModes.length &&
        day.deliveryModes.every(mode => MODES.includes(mode)), '日卡或分娩分支无效');
      requireValue(['stages','menus','recipes','activities'].every(kind => day.refs?.[kind]?.length === 1) &&
        day.refs?.evidence?.length > 0, '日卡缺少关键关联：' + day.id);
      const stage = catalog.stages.get(day.refs.stages[0]);
      requireValue(Number.isInteger(stage.start) && Number.isInteger(stage.end) &&
        stage.start <= n && n <= stage.end, '日卡与阶段不匹配：' + day.id);
    }
    let next = 43;
    const weeks = [...catalog.weeks.values()].sort((a, b) => a.start - b.start);
    requireValue(weeks.length === 20, '续期覆盖不完整');
    for (const [index, week] of weeks.entries()) {
      const end = Math.min(next + 6, 180);
      requireValue(week.id === 'week:W' + String(index + 7).padStart(2, '0') &&
        week.start === next && week.end === end, '续期区间无效：' + week.id);
      next = end + 1;
    }
    requireValue(next === 181, '续期结束日期无效');
    requireValue(catalog.warnings.size === 7 && Array.from({length:7}, (_, i) => i + 1)
      .every(n => catalog.warnings.has('warning:W' + n)), '警示目录不完整');
    return {manifest, catalog, weeks};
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

  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const timestamp = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
  }

  function selectDay(pack, deliveryDate, today, deliveryMode = '') {
    const start = parseDate(deliveryDate), end = parseDate(today);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return {kind: 'preview'};
    const day = (end - start) / DAY_MS + 1;
    if (day > 180) return {kind: 'complete', day};
    if (day > 42) return {kind: 'week', day, record: pack.weeks.find(w => w.start <= day && day <= w.end)};
    const record = pack.catalog.days.get('D' + String(day).padStart(2, '0'));
    const mode = record.deliveryModes.includes(deliveryMode) ? deliveryMode : '';
    return {kind: 'day', day, record, mode};
  }

  function localDate(now) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now);
    const take = type => parts.find(x => x.type === type).value;
    return take('year') + '-' + take('month') + '-' + take('day');
  }

  function mount(doc, host, scriptUrl) {
    const byId = id => doc.getElementById(id);
    const panel = byId('maternal-health'), entry = byId('t12Entry'), dialog = byId('t12Guide');
    if (!panel || !entry || !dialog || typeof dialog.showModal !== 'function' ||
      typeof host.fetch !== 'function') return;
    const open = byId('t12Open'), close = byId('t12Close'), nav = byId('t12Nav');
    const options = byId('t12Options'), date = byId('t12Date'), delivery = byId('t12Delivery');
    const version = byId('t12Version'), body = byId('t12Body'), retry = byId('t12Retry');
    if (![open,close,nav,options,date,delivery,version,body,retry].every(Boolean)) return;
    const buttons = Array.from(nav.querySelectorAll('[data-t12-view]'));
    let view = 'overview', state = 'idle', pack = null, pending = null;
    const access = () => doc.body.dataset.formalFamilyReady === 'true' && panel.classList.contains('active');
    const warningCopy = '就医指南尚在审核，本预览不提供分诊或自动报警。身体不适请联系医护；紧急情况请及时求助，不要等待本页内容。';

    function render() {
      buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.t12View === view)));
      options.hidden = view !== 'days' || !pack;
      retry.hidden = state !== 'error';
      version.textContent = pack ? '内容版本 ' + pack.manifest.contentVersion + ' · 研究目录／待审核' : '';
      if (view === 'warnings') { body.textContent = warningCopy; return; }
      if (!pack) {
        body.textContent = state === 'error' ? '内容暂时没能加载，可以联网后重试。现有妈妈健康记录照常使用。' : '正在读取静态内容…';
        return;
      }
      const n = kind => pack.catalog[kind].size;
      if (view === 'overview') {
        body.textContent = n('days') + ' 天日卡、' + n('weeks') + ' 段续期，已建立静态目录。这里不记录身体信息，不提供未审护理建议。';
      } else if (view === 'food') {
        body.textContent = n('menus') + ' 组菜单、' + n('recipes') + ' 道菜谱的目录已建立，具体内容后续开放。';
      } else if (view === 'activity') {
        body.textContent = n('activities') + ' 类活动、' + n('care-topics') + ' 项通用照护已登记。没有列出可跟练动作，也不会按日期自动开启训练。';
      } else {
        const result = selectDay(pack, date.value, localDate(new Date()), delivery.value);
        if (result.kind === 'preview') body.textContent = '现在是浏览模式。不填日期或日期还没到时，不计算恢复天数。日期和分娩方式只用于本次浏览。';
        if (result.kind === 'day') {
          const mode = result.mode === 'vaginal' ? '顺产' : result.mode === 'caesarean' ? '剖宫产' : '共通';
          body.textContent = '第 ' + result.day + ' 天 · ' + mode + '目录（' + result.record.id + '）。不代表恢复进度。';
        }
        if (result.kind === 'week') body.textContent = '第 ' + result.day + ' 天 · 续期目录（第 ' + result.record.start + '–' + result.record.end + ' 天）。';
        if (result.kind === 'complete') body.textContent = '已超出 180 天内容范围，仍可浏览其他栏目，不会从第 1 天重新计算。';
      }
    }

    async function load() {
      if (pending || pack) return;
      state = 'loading';
      render();
      pending = loadContent(host.fetch.bind(host), scriptUrl);
      try {
        pack = await pending;
        state = 'ready';
      } catch (_) {
        state = 'error';
      } finally {
        pending = null;
        if (dialog.open && access()) render();
      }
    }

    open.addEventListener('click', () => {
      if (!access() || dialog.open) return;
      view = 'overview';
      date.value = '';
      delivery.value = '';
      dialog.showModal();
      if (state === 'idle') void load();
      else render();
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      view = 'overview';
      date.value = '';
      delivery.value = '';
      if (access()) open.focus();
    });
    buttons.forEach(button => button.addEventListener('click', () => {
      if (!dialog.open || !access() || !VIEWS.includes(button.dataset.t12View)) return;
      view = button.dataset.t12View;
      render();
    }));
    retry.addEventListener('click', () => { if (dialog.open && access()) void load(); });
    for (const input of [date, delivery]) input.addEventListener('change', () => {
      if (dialog.open && access()) render();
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

  return Object.freeze({checkManifest, validateContent, loadContent, selectDay, mount});
});
