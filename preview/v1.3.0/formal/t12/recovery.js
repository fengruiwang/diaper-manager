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
  const VIEWS = Object.freeze(['overview', 'days', 'food', 'activity', 'care', 'warnings']);
  const validObject = x => Boolean(x && typeof x === 'object' && !Array.isArray(x));

  function requireValue(condition, description) {
    if (!condition) throw new Error('T12 content: ' + description);
  }

  const nonempty = text => typeof text === 'string' && text.trim().length > 0;
  function validSources(sources) {
    return Array.isArray(sources) && sources.length > 0 && sources.every(source => {
      if (!validObject(source) || !nonempty(source.title) || !nonempty(source.url)) return false;
      try {
        const url = new URL(source.url);
        return url.protocol === 'https:' && !url.username && !url.password;
      } catch (_) {
        return false;
      }
    });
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
    const emergency = documents.warnings.researchPreview?.emergency;
    requireValue(nonempty(emergency), '缺少就医指南的紧急提示');
    for (const item of catalog.warnings.values()) {
      const copy = item.researchPreview;
      requireValue(validObject(copy) && nonempty(copy.title) && nonempty(copy.body) &&
        nonempty(copy.evidenceNote) && validSources(copy.sources), '缺少警示原文或依据：' + item.id);
    }
    return {manifest, catalog, weeks, emergency};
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

  function selectReadingDay(pack, day, deliveryMode = '') {
    if (!Number.isInteger(day) || day < 1) return {kind: 'preview'};
    if (day > 180) return {kind: 'complete', day};
    if (day > 42) return {kind: 'week', day, record: pack.weeks.find(w => w.start <= day && day <= w.end)};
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
    const browse = byId('t12BrowseDay'), research = byId('t12Research'), review = byId('t12ResearchStatus');
    const version = byId('t12Version'), body = byId('t12Body'), retry = byId('t12Retry');
    if (![open,close,nav,options,date,delivery,browse,research,review,version,body,retry].every(Boolean)) return;
    const buttons = Array.from(nav.querySelectorAll('[data-t12-view]'));
    for (let n = 1; n <= 42; n++) {
      const option = doc.createElement('option');
      option.value = String(n);
      option.textContent = '产后第 ' + n + ' 天';
      browse.append(option);
    }
    let view = 'overview', state = 'idle', pack = null, pending = null, researchEnabled = false;
    const access = () => doc.body.dataset.formalFamilyReady === 'true' && panel.classList.contains('active');
    const warningCopy = '就医指南尚在审核，本预览不提供分诊或自动报警。身体不适请联系医护；紧急情况请及时求助，不要等待本页内容。';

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
        if (card.evidence?.length) {
          const details = add('details', '', section);
          add('summary', '依据与审核状态', details);
          add('p', '研究资料引用，待临床专业人员审核。', details);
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

    function render() {
      buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.t12View === view)));
      options.hidden = !pack || (view !== 'days' && view !== 'care');
      browse.parentElement.hidden = date.parentElement.hidden = view !== 'days';
      retry.hidden = state !== 'error';
      research.hidden = !pack;
      research.setAttribute('aria-pressed', String(researchEnabled));
      research.textContent = researchEnabled ? '退出研究稿预览' : '打开研究稿预览';
      review.textContent = researchEnabled
        ? '研究稿预览 · 待临床审核，不是正式护理或训练指导。'
        : '正式指导尚未开放。研究稿须主动打开，仅供评审。';
      version.textContent = pack ? '内容版本 ' + pack.manifest.contentVersion + ' · 待审核' : '';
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
        body.textContent = n('menus') + ' 组菜单、' + n('recipes') + ' 道菜谱的目录已建立，具体内容后续开放。';
      } else if (view === 'activity') {
        body.textContent = n('activities') + ' 类活动已登记。没有列出可跟练动作，也不会按日期自动开启训练。';
      } else if (view === 'care') {
        body.textContent = researchEnabled ? '通用照护单独查阅，日卡不会重复展示。' : '这部分收录共通、顺产和剖宫产照护。打开研究稿预览后可读待审文字。';
      } else if (view === 'warnings') {
        body.textContent = warningCopy;
      } else {
        selection = browse.value ? selectReadingDay(pack, Number(browse.value), delivery.value)
          : selectDay(pack, date.value, localDate(new Date()), delivery.value);
        if (selection.kind === 'preview') body.textContent = '可直接选择第 1–42 天。未填实际分娩日期、日期无效或日期还没到时，不计算产后天数。';
        if (selection.kind === 'day') {
          const label = selection.mode === 'vaginal' ? '顺产补充' : selection.mode === 'caesarean' ? '剖宫产补充' : '共通内容';
          body.textContent = '产后第 ' + selection.day + ' 天 · ' + label + '。日期是阅读索引，不代表恢复进度。';
          if (!researchEnabled) add('p','打开研究稿预览后可读每日重点和阶段说明。',body);
        }
        if (selection.kind === 'week') body.textContent = '产后第 ' + selection.day + ' 天 · 第 ' + selection.record.start + '–' + selection.record.end + ' 天续期目录。续期正文将在后续任务接入。';
        if (selection.kind === 'complete') body.textContent = '已超出 180 天内容范围，仍可浏览其他栏目，不会从第 1 天重新计算。';
      }
      renderCards(getResearchView(pack, view, {enabled: researchEnabled, selection, deliveryMode: delivery.value}));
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
      browse.value = '';
      researchEnabled = false;
      dialog.showModal();
      if (state === 'idle') void load();
      else render();
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      view = 'overview';
      date.value = '';
      delivery.value = '';
      browse.value = '';
      researchEnabled = false;
      // Drop research text even while the dialog is closed.
      body.textContent = '';
      if (access()) open.focus();
    });
    buttons.forEach(button => button.addEventListener('click', () => {
      if (!dialog.open || !access() || !VIEWS.includes(button.dataset.t12View)) return;
      view = button.dataset.t12View;
      render();
    }));
    retry.addEventListener('click', () => { if (dialog.open && access()) void load(); });
    research.addEventListener('click', () => {
      if (!dialog.open || !access() || !pack) return;
      researchEnabled = !researchEnabled;
      render();
    });
    for (const input of [date, delivery, browse]) input.addEventListener('change', () => {
      if (!dialog.open || !access()) return;
      if (input === date) browse.value = '';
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

  return Object.freeze({checkManifest, validateContent, loadContent, selectDay, selectReadingDay, getResearchView, mount});
});
