const view = document.querySelector('#view');
const nav = document.querySelector('#nav');
const management = location.pathname === '/admin';
const selected = new URLSearchParams(location.search).get('work');
let role;
let category = '全部';
const categories = ['脚本', '视频', '图片', '日常想法'];
const workCategory = work => work.type === '文稿' ? '脚本' : work.type;
let works = [];
let visitorPassword;

function el(tag, value, attributes = {}) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  for (const [key, text] of Object.entries(attributes)) node.setAttribute(key, text);
  return node;
}
async function api(path, options) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}
function post(path, value) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
}
function formAction(form, action) {
  const error = el('p', '', { class: 'error', role: 'status' });
  form.append(error);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try { await action(new FormData(form)); }
    catch (failure) { error.textContent = failure.message; }
    finally { button.disabled = false; }
  });
}
function field(form, label, control) {
  const wrap = el('label', label);
  wrap.append(control);
  form.append(wrap);
  return control;
}
function gate() {
  const cover = el('section', undefined, { class: 'gate' });
  const brand = el('div', undefined, { class: 'brand' });
  brand.append(el('strong', 'wxw'), el('p', '新媒体作品集'));
  const panel = el('div', undefined, { class: 'panel' });
  panel.append(el('h1', '访问作品集'));
  panel.append(el('p', '输入密码进入 wxw。', { class: 'sub' }));
  const form = el('form', undefined, { class: 'form' });
  field(form, '密码', el('input', undefined, { name: 'password', type: 'password', autocomplete: 'current-password', required: '' }));
  form.append(el('button', '进入作品集', { type: 'submit', class: 'primary' }));
  formAction(form, async values => {
    ({ role } = await post('/api/login', { password: values.get('password') }));
    await load();
  });
  panel.append(form);
  cover.append(brand, panel);
  view.append(cover);
}
function editor(work) {
  const panel = el('section', undefined, { class: 'editor' });
  panel.append(el('h2', work ? '编辑作品' : '添加作品'));
  const form = el('form', undefined, { class: 'form' });
  field(form, '标题', el('input', undefined, { name: 'title', required: '', maxlength: '120', value: work?.title || '' }));
  field(form, '作品说明', el('textarea', work?.description || '', { name: 'description', maxlength: '4000' }));
  if (!work || work.text !== undefined) {
    const type = el('select', undefined, { name: 'type' });
    for (const name of ['脚本', '日常想法']) type.append(el('option', name));
    type.value = work ? workCategory(work) : '脚本';
    field(form, '文字类型', type);
    field(form, '正文', el('textarea', work?.text || '', { name: 'text' }));
  }
  if (!work) {
    field(form, '上传文件（图片、视频、PDF 或 TXT，最多 200 MB）', el('input', undefined, { type: 'file', name: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,application/pdf,text/plain' }));
  }
  const visibility = el('label', undefined, { class: 'check' });
  const check = el('input', undefined, { type: 'checkbox', name: 'published' });
  check.checked = work?.published || false;
  visibility.append(check, '向访客展示');
  form.append(visibility, el('button', '保存作品', { type: 'submit', class: 'primary' }));
  formAction(form, async values => {
    const payload = { title: values.get('title'), description: values.get('description'), text: values.get('text'), type: values.get('type'), published: values.has('published') };
    const file = values.get('file');
    if (work) await post('/api/works/' + work.id, payload);
    else if (file?.size) {
      if (payload.text.trim() || payload.type === '日常想法') throw new Error('请填写正文或上传文件。发布日常想法时请填写正文。');
      if (file.size > 200 * 1024 * 1024) throw new Error('文件最多 200 MB。');
      const { text, ...metadata } = payload;
      await api('/api/upload', { method: 'POST', headers: { 'Content-Type': file.type, 'X-WXW-Details': encodeURIComponent(JSON.stringify(metadata)) }, body: file });
    } else await post('/api/text', payload);
    if (work) location.assign('/');
    else await load();
  });
  panel.append(form);
  return panel;
}
function detail(work) {
  const section = el('article', undefined, { class: 'detail' });
  section.append(el('a', '返回作品列表', { href: '/', class: 'back' }));
  if (!work) {
    section.append(el('h1', '找不到这件作品'));
    return section;
  }
  const title = el('h1', work.title);
  const description = el('p', work.description, { class: 'copy' });
  section.append(el('p', workCategory(work), { class: 'tag' }), title);
  if (work.description || role === 'admin') section.append(description);
  const src = '/media/' + work.id;
  let text;
  if (work.type === '图片') section.append(el('img', undefined, { src, alt: work.title }));
  else if (work.type === '视频') section.append(el('video', undefined, { src, controls: '', playsinline: '', preload: 'metadata' }));
  else if (work.text !== undefined) {
    text = el('div', work.text, { class: 'copy' });
    section.append(text);
  } else section.append(el('a', '打开文稿', { href: src }));
  if (role === 'admin') {
    for (const [node, label] of [[title, '标题'], [description, '作品说明'], [text, '正文']]) {
      if (!node) continue;
      node.contentEditable = 'plaintext-only';
      node.setAttribute('aria-label', label);
      node.setAttribute('data-edit-placeholder', '点这里填写' + label);
      node.classList.add('direct-work-edit');
    }
    const form = el('form', undefined, { class: 'form editor' });
    const type = work.type === '图片' ? 'image' : work.type === '视频' ? 'video' : '';
    if (type) field(form, '更换画面', el('input', undefined, { type: 'file', name: 'replacement', accept: type + '/*' }));
    form.append(el('button', '保存修改', { type: 'submit', class: 'primary' }));
    formAction(form, async values => {
      const file = values.get('replacement');
      if (file?.size > 200 * 1024 * 1024) throw new Error('单个文件最多 200 MB');
      const choice = await workVisibility();
      if (choice === 'cancel') return;
      let mediaId;
      if (file?.size) {
        const media = await api('/api/upload?slot=site-media', {
          method: 'POST', body: file,
          headers: { 'Content-Type': file.type, 'X-WXW-Details': encodeURIComponent(JSON.stringify({ title: '作品素材' })) }
        });
        mediaId = media.id;
      }
      await post('/api/works/' + work.id, {
        title: title.innerText.trim(), description: description.innerText.trim(),
        text: text?.innerText, mediaId, published: choice === 'yes'
      });
      location.reload();
    });
    section.append(form);
  }
  return section;
}
function workVisibility() {
  const dialog = el('dialog');
  const form = el('form', undefined, { method: 'dialog' });
  for (const [value, label] of [['yes', '是 · 访客可见'], ['no', '否 · 仅我可见'], ['cancel', '取消']]) {
    form.append(el('button', label, { value, type: 'submit' }));
  }
  dialog.append(el('h2', '是否让访客观看？'), form);
  document.body.append(dialog);
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue);
      dialog.remove();
    }, { once: true });
    dialog.showModal();
  });
}
function sharePanel() {
  const panel = el('section', undefined, { class: 'editor' });
  panel.append(el('h2', '分享作品集'));
  const form = el('div', undefined, { class: 'form' });
  const password = field(form, '访客密码', el('input', undefined, { readonly: '', value: visitorPassword }));
  const status = el('p', '', { role: 'status', class: 'sub' });
  const copy = el('button', '复制访客密码', { class: 'primary', type: 'button' });
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(password.value);
      status.textContent = '已复制访客密码。';
    } catch {
      password.select();
      status.textContent = '密码已选中，可按 ⌘C 或 Ctrl+C 复制。';
    }
  };
  form.append(copy, status);
  panel.append(form);
  return panel;
}
function render() {
  view.replaceChildren();
  nav.replaceChildren(el('a', '作品集首页', { href: '/portfolio' }));
  if (role) {
    const logout = el('button', '退出', { class: 'link', type: 'button' });
    logout.onclick = async () => { await post('/api/logout', {}); await load(); };
    nav.append(logout);
  }
  if (!role && !selected) return gate();
  const isAdmin = role === 'admin';
  if (management && !isAdmin) { location.replace('/portfolio'); return; }
  if (selected) return view.append(detail(works.find(work => work.id === selected)));
  if (management) {
    view.append(el('h1', '网站管理'), el('a', '到作品集页面直接编辑基本信息', { href: '/portfolio' }));
    const tools = el('div', undefined, { class: 'admin-tools' });
    for (const [label, content] of [['发布作品或笔记', editor()], ['分享作品集', sharePanel()]]) {
      const section = el('details');
      section.append(el('summary', label), content);
      tools.append(section);
    }
    view.append(tools, el('p', '已有作品'));
    for (const work of works) view.append(el('a', work.title + (work.published ? '' : ' · 草稿'), { href: '/?work=' + work.id, style: 'display:block' }));
    return;
  }
  const gallery = el('section', undefined, { class: 'gallery', 'aria-label': '横向作品集' });
  const toolbar = el('div', undefined, { class: 'gallery-toolbar' });
  const tabs = el('div', undefined, { class: 'tabs', role: 'group', 'aria-label': '作品分类' });
  const rail = el('div', undefined, { class: 'gallery-rail', tabindex: '0', role: 'region', 'aria-label': '作品翻页，使用左右方向键' });
  const controls = el('div', undefined, { class: 'gallery-controls' });
  const previous = el('button', '上一页', { class: 'page-button', type: 'button' });
  const next = el('button', '下一页', { class: 'page-button', type: 'button' });
  const count = el('span', '', { class: 'page-count', role: 'status' });
  controls.append(previous, count, next);
  toolbar.append(tabs, controls);
  gallery.append(toolbar, rail);
  view.append(gallery);

  let page = 0;
  function sync() {
    previous.disabled = page === 0;
    next.disabled = page >= rail.children.length - 1;
    const label = `${page + 1} / ${rail.children.length}`;
    if (count.textContent !== label) count.textContent = label;
  }
  function turn(index) {
    page = Math.max(0, Math.min(rail.children.length - 1, index));
    const left = rail.children[page].offsetLeft - rail.firstElementChild.offsetLeft;
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    rail.scrollTo({ left, behavior });
    sync();
  }
  previous.onclick = () => turn(page - 1);
  next.onclick = () => turn(page + 1);
  rail.addEventListener('scroll', () => {
    const step = rail.children[1]?.offsetLeft - rail.firstElementChild.offsetLeft;
    page = step > 0 ? Math.min(rail.children.length - 1, Math.round(rail.scrollLeft / step)) : 0;
    sync();
  }, { passive: true });
  rail.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = { ArrowLeft: page - 1, ArrowRight: page + 1, Home: 0, End: rail.children.length - 1 };
    turn(target[event.key]);
  });
  function refresh() {
    renderWorks(rail, isAdmin);
    rail.scrollTo({ left: 0, behavior: 'instant' });
    page = 0;
    sync();
  }
  for (const name of ['全部', ...categories]) {
    const button = el('button', name, { class: 'tab', type: 'button', 'aria-pressed': String(name === category) });
    button.onclick = () => {
      category = name;
      for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab === button));
      refresh();
    };
    tabs.append(button);
  }
  refresh();
  if (isAdmin) {
    const tools = el('div', undefined, { class: 'admin-tools' });
    for (const [label, content] of [['分享作品集', sharePanel()], ['添加作品', editor()]]) {
      const section = el('details');
      section.append(el('summary', label), content);
      tools.append(section);
    }
    view.append(tools);
  }
}
function renderWorks(rail, isAdmin) {
  rail.replaceChildren();
  if (category === '全部') {
    const intro = el('article', undefined, { class: 'gallery-slide gallery-cover' });
    intro.append(
      el('p', '个人介绍', { class: 'tag' }),
      el('h1', '你好，我是 wxw。'),
      el('p', '我做新媒体工作。这里收录我的脚本、视频、图片和日常想法。', { class: 'intro-copy' })
    );
    rail.append(intro);
  }
  for (const name of category === '全部' ? categories : [category]) {
    const group = works.filter(work => workCategory(work) === name);
    if (!group.length) {
      const empty = el('article', undefined, { class: 'gallery-slide gallery-cover gallery-empty' });
      empty.append(el(rail.children.length ? 'h2' : 'h1', name), el('p', '暂无作品', { class: 'sub' }));
      rail.append(empty);
    }
    for (const work of group) appendWorkSlide(rail, work, isAdmin);
  }
}
function appendWorkSlide(rail, work, isAdmin) {
  const slide = el('article', undefined, { class: 'gallery-slide' });
  const link = el('a', undefined, { href: '/?work=' + work.id, class: 'slide-link' });
  if (work.type === '图片') link.append(el('img', undefined, { src: '/media/' + work.id, alt: '', loading: 'lazy' }));
  const text = el('div', undefined, { class: 'slide-body' });
  text.append(
    el('p', workCategory(work) + (isAdmin && !work.published ? ' · 草稿' : ''), { class: 'tag' }),
    el('h2', work.title)
  );
  if (work.description) text.append(el('p', work.description.slice(0, 120), { class: 'sub slide-description' }));
  link.append(text);
  slide.append(link);
  rail.append(slide);
}
async function load() {
  ({ role } = await api('/api/session'));
  visitorPassword = undefined;
  works = role || selected ? await api('/api/works') : [];
  if (role === 'admin') {
    ({ password: visitorPassword } = await api('/api/visitor-password'));
  }
  render();
}
load().catch(error => view.append(el('p', error.message, { role: 'alert' })));
