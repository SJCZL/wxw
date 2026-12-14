import http from 'node:http';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rename, unlink, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const data = process.env.WXW_DATA || join(root, '.wxw-data');
await mkdir(data, { recursive: true, mode: 0o700 });
const index = join(data, 'works.json');
const profilePath = join(data, 'profile.json');
const profileLimits = { headline: 120, heroIntro: 500, headerLocation: 70, name: 40, city: 70, intro: 500, bio: 2000, experience: 2000, email: 254, wechat: 100, xiaohongshu: 400, bilibili: 400 };
let profile = {};
let profileWrite = Promise.resolve();
try { profile = JSON.parse(await readFile(profilePath, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

let works;
try { works = JSON.parse(await readFile(index, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; works = []; }
const adminPassword = process.env.WXW_ADMIN_PASSWORD;
const minimumPasswordLength = process.env.WXW_ALLOW_SHORT_ADMIN_PASSWORD === '1' ? 7 : 12;
if (!adminPassword || adminPassword.length < minimumPasswordLength) throw new Error('管理员密码长度不符合当前部署设置。');
const visitorPasswordPath = join(data, 'visitor-password');
try {
  await writeFile(visitorPasswordPath, randomBytes(18).toString('base64url'), { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const visitorPassword = (await readFile(visitorPasswordPath, 'utf8')).trim();
if (!visitorPassword || visitorPassword === adminPassword) throw new Error('访客密码配置无效。');
const secure = process.env.WXW_SECURE_COOKIE === '1' ? '; Secure' : '';
const sessions = new Map();
const attempts = new Map();
const ttl = 8 * 3600_000;
let pending = Promise.resolve();
function change(update) {
  const result = pending.then(async () => {
    const next = update(works);
    await writeFile(index + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await rename(index + '.tmp', index);
    works = next;
  });
  pending = result.catch(() => {});
  return result;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of sessions) if (value.until <= now) sessions.delete(key);
  for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
}, 60_000).unref();

const caseSlots = new Set(['work/advert', 'work/coco', 'work/shakeshack', 'work/jdh', 'work/shengdu']);
const slots = new Set([...caseSlots, 'work/shorts', 'work/rethink', 'notes/opening', 'notes/coffee', 'notes/editing']);
const types = {
  'image/jpeg': '图片', 'image/png': '图片', 'image/webp': '图片', 'image/gif': '图片',
  'video/mp4': '视频', 'video/webm': '视频', 'video/quicktime': '视频',
  'text/plain': '文稿', 'application/pdf': '文稿'
};
const shortHosts = new Set(['b23.tv', 'v.douyin.com']);
async function expandShort(raw) {
  let url = new URL(raw);
  for (let hop = 0; hop < 4 && shortHosts.has(url.hostname); hop++) {
    url.protocol = 'https:';
    const response = await fetch(url, {
      redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' }
    }).catch(() => null);
    const next = response?.headers.get('location');
    if (!next) throw fail(400, '短链接解析失败，请粘贴视频的完整链接');
    url = new URL(next, url);
  }
  return url;
}
function canonicalVideo(url) {
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host === 'bilibili.com') {
    const id = /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/.exec(url.pathname)?.[1];
    if (id) return 'https://www.bilibili.com/video/' + id;
  }
  if (host === 'douyin.com' || host === 'iesdouyin.com') {
    const id = /^\/(?:video|share\/video)\/(\d{15,21})(?:\/|$)/.exec(url.pathname)?.[1];
    if (id) return 'https://www.douyin.com/video/' + id;
  }
  return null;
}
async function videoLinks(raw, limit) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length > 4000) throw fail(400, '视频链接内容太长');
  const found = text.match(/https?:\/\/[^\s"'<>，。、；！？【】（）]+/g) || [];
  if (text && !found.length) throw fail(400, '没有找到视频链接，请粘贴以 https:// 开头的链接');
  if (found.length > limit) throw fail(400, `最多添加 ${limit} 个视频链接`);
  const result = [];
  for (const item of found) {
    if (!URL.canParse(item)) throw fail(400, '视频链接格式不正确');
    const url = await expandShort(item);
    const video = canonicalVideo(url);
    if (!video && shortHosts.has(new URL(item).hostname)) throw fail(400, '短链接没有指向视频，请粘贴视频的完整链接');
    const link = video ?? url.href;
    const final = new URL(link);
    if (final.protocol !== 'https:' || final.username || final.password) throw fail(400, '请填写有效的 HTTPS 视频链接');
    result.push(link);
  }
  return [...new Set(result)].join('\n');
}
const icons = new Map(await Promise.all(['favicon-32.png', 'favicon-192.png', 'apple-touch-icon.png']
  .map(async name => ['/' + name, await readFile(new URL('./assets/' + name, import.meta.url))])));
const showcaseDir = join(data, 'showcase');
const showcaseTypes = { mp4: 'video/mp4', jpg: 'image/jpeg' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
async function renderShowcase() {
  let brands;
  try { brands = JSON.parse(await readFile(join(data, 'showcase.json'), 'utf8')); } catch { return []; }
  return brands;
}
function reelsHtml(brand) {
  {
    return brand.items.map(item => {
      const title = escapeHtml(item.title || '');
      if (/^\d{15,21}$/.test(item.douyin || '')) {
        return `<figure class="reel dy"><div class="reel-frame"><iframe src="https://open.douyin.com/player/video?vid=${item.douyin}&amp;autoplay=0" title="${title}" loading="lazy" scrolling="no" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation"></iframe></div><figcaption>${title}</figcaption></figure>`;
      }
      if (/^[a-z0-9-]+$/.test(item.file || '')) {
        const ratio = Number(item.ratio) > 0 ? Number(item.ratio) : 0.5625;
        return `<figure class="reel" style="--r:${ratio}"><div class="reel-frame"><video src="/showcase/${item.file}.mp4" poster="/showcase/${item.file}.jpg" controls playsinline preload="none" title="${title}"></video></div><figcaption>${title}</figcaption></figure>`;
      }
      return '';
    }).join('');
  }
}
const caseSlug = brand => /^[a-z]+$/.test(brand.slug || '') && caseSlots.has('work/' + brand.slug) ? brand.slug : '';
function shelvesHtml(brands) {
  return brands.map((brand, index) => {
    const slug = caseSlug(brand);
    const link = slug ? `<a class="case-link" href="#work/${slug}">看完整拆解 →</a>` : '';
    const summary = brand.summary ? `<p class="shelf-summary">${escapeHtml(brand.summary)}</p>` : '';
    return `<article class="brand-shelf"><header><span class="no">${String(index + 1).padStart(2, '0')}</span><h3>${escapeHtml(brand.brand)}</h3><p>${escapeHtml(brand.meta || '')} · ${brand.items.length} 条</p>${link}</header>${summary}<div class="reel-row">${reelsHtml(brand)}</div></article>`;
  }).join('');
}
function fillCase(html, slug, content) {
  if (!content) return html;
  const set = (key, inner) => {
    html = html.replace(new RegExp(`<(\\w+)([^>]*\\sdata-case="${key}"[^>]*)>[\\s\\S]*?</\\1>`), (_, tag, attrs) => `<${tag}${attrs}>${inner}</${tag}>`);
  };
  const labels = ['开场', '卖点', '收尾'];
  let frame = 0;
  html = html.replace(/<div data-site-image( style="[^"]*")>\[关键帧\]<\/div>/g, (match, style) => {
    frame += 1;
    return content.beats?.[frame - 1] ? `<div data-site-image class="site-visual keyframe"${style}><img src="/showcase/${slug}-k${frame}.jpg" alt="" loading="lazy"></div>` : match;
  });
  (content.beats || []).slice(0, 3).forEach((beat, index) => {
    set('time' + (index + 1), escapeHtml(beat.time));
    if (beat.label && labels[index]) html = html.replace(`>${labels[index]}<`, `>${escapeHtml(beat.label)}<`);
    set('decision' + (index + 1), `<strong style="font-weight: 700;">${escapeHtml(beat.title)}</strong> ${escapeHtml(beat.text)}<br><span style="color: #5E5A58;">理由：${escapeHtml(beat.reason)}</span>`);
  });
  (content.shots || []).slice(0, 3).forEach((row, r) => row.slice(0, 4).forEach((cell, c) => set(`script${r + 1}${c + 1}`, escapeHtml(cell))));
  if (content.video) html = html.replace('>按时间码记录关键剪辑决定，以及做这些选择的理由。<', `>以《${escapeHtml(content.video)}》为例，按时间码记录关键剪辑决定和理由。<`);
  return html;
}
function casesHtml(brands) {
  const start = portfolio.indexOf('<main data-page="work/advert"');
  const template = portfolio.slice(start, portfolio.indexOf('</main>', start) + 7);
  const cased = brands.filter(caseSlug);
  return cased.map((brand, index) => {
    const no = String(index + 1).padStart(2, '0'), total = String(cased.length).padStart(2, '0');
    const next = cased[index + 1];
    const platform = (brand.meta || '').split('·').pop().trim();
    const swaps = [
      ['<main data-page="work/advert" data-title="[品牌] [产品] 广告片"', `<main data-page="work/${caseSlug(brand)}" data-title="${escapeHtml(brand.brand)}" class="case-page"`],
      ['>CLIP 01 / 03<', `>CASE ${no} / ${total}<`],
      ['>CLIP 01 · 广告视频<', `>CASE ${no} · ${escapeHtml(brand.meta || '')}<`],
      ['>[品牌] [产品] 广告片</h1>', `>${escapeHtml(brand.brand)}</h1>`],
      ['>[品牌名]<', `>${escapeHtml(brand.brand)}<`],
      ['>时长<', '>数量<'],
      ['>00:00:30:00<', `>${brand.items.length} 条<`],
      ['>[抖音 / 电梯屏]<', `>${escapeHtml(platform)}<`],
      ['>2025<', `>${escapeHtml(brand.year || '')}<`],
      ['>[X] 人<', '><'],
      ['>[谁负责] · 我参与了脚本讨论，提出 [具体建议]<', '>内容策划由品牌方 / 团队完成，我没有参与。<'],
      ['border: 1px solid #151314; color: #5E5A58; border-radius: 3px;">拍摄</span><span data-case="role2" style="font-size: 15px; line-height: 1.8; color: #5E5A58;">[谁负责]<',
       brand.footage === 'live'
         ? 'background: #151314; color: #F5F4F1; border-radius: 3px;">拍摄</span><span data-case="role2" style="font-size: 15px; line-height: 1.8;">现场实拍，口播和工地实景镜头都由我拍摄。<'
         : 'background: #151314; color: #F5F4F1; border-radius: 3px;">AI 生成</span><span data-case="role2" style="font-size: 15px; line-height: 1.8;">按脚本和分镜用即梦、LibTV 生成镜头，片中画面几乎全部由 AI 生成；同时控制角色一致、修复画面瑕疵。<'],
      ['>从 [X] 小时素材里粗剪、精剪到定版，前后出了 [X] 版。<', `>从${brand.footage === 'live' ? '实拍' : '生成的'}素材里挑镜头、组接、卡节奏，一直剪到定版。<`],
      ['>调色</span>', '>调色包装</span>'],
      ['>[色调方向，为什么这样调]<', '>统一调色，字幕包装、转场特效和音频精修。<'],
      ['class="case-player">视频待添加</div>', `class="case-player"><div class="reel-row">${reelsHtml(brand)}</div></div>`],
      ['href="#work/shorts"', `href="#work${next ? '/' + caseSlug(next) : ''}"`],
      ['>NEXT · CLIP 02<', next ? `>NEXT · CASE ${String(index + 2).padStart(2, '0')}<` : '>BACK<'],
      ['>[品牌] 信息流短视频系列 →<', next ? `>${escapeHtml(next.brand)} →<` : '>回到作品集 →<'],
    ];
    let html = template;
    for (const [from, to] of swaps) {
      if (!html.includes(from)) throw new Error('案例模板缺少 ' + from);
      html = html.replace(from, to);
    }
    return fillCase(html, caseSlug(brand), brand.case);
  }).join('\n');
}
const coverCache = new Map();
async function videoCover(links) {
  for (const link of String(links || '').split('\n')) {
    const bvid = /^https:\/\/www\.bilibili\.com\/video\/(BV[0-9A-Za-z]{10})$/.exec(link)?.[1];
    if (!bvid) continue;
    try {
      const response = await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid, {
        signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const pic = (await response.json())?.data?.pic;
      if (typeof pic !== 'string' || !URL.canParse(pic)) continue;
      const url = new URL(pic);
      url.protocol = 'https:';
      if (url.hostname.endsWith('.hdslb.com')) return url.href;
    } catch {}
  }
  return '';
}
const json = (res, code, value) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
};
const hash = value => createHash('sha256').update(value).digest();
const token = req => /(?:^|;\s*)wxw=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
const cookie = (res, value, age) => res.setHeader('Set-Cookie',
  `wxw=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function body(req) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 500_000) throw fail(413, '内容过长');
  }
  try { return JSON.parse(raw); } catch { throw fail(400, '请求格式错误'); }
}
function details(value) {
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  if (!title || title.length > 120) throw fail(400, '请输入 1–120 字的标题');
  return { title, description: String(value.description || '').trim().slice(0, 4000), published: value.published === true };
}

const html = await readFile(join(root, 'index.html'));
const script = await readFile(join(root, 'client.js'));
const portfolio = await readFile(join(root, '..', 'wxw-portfolio.html'), 'utf8');
const portfolioScript = portfolio.split('<script>')[1].split('</script>')[0];
const portfolioHash = hash(portfolioScript).toString('base64');
const server = http.createServer({ maxHeaderSize: 64 * 1024 }, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' https:; media-src 'self' https:; frame-src https://player.bilibili.com https://open.douyin.com; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const session = sessions.get(token(req));
    const role = session?.until > Date.now() ? session.role : null;
    if (req.method === 'GET' && path === '/portfolio') {
      res.setHeader('Content-Security-Policy', res.getHeader('Content-Security-Policy').replace("'self'; style-src", `'self' 'sha256-${portfolioHash}'; style-src`));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const brands = await renderShowcase() || [];
      return res.end(portfolio.replace('<!--showcase-->', shelvesHtml(brands)).replace('<!--cases-->', casesHtml(brands)));
    }
    const icon = req.method === 'GET' && icons.get(path === '/favicon.ico' ? '/favicon-32.png' : path);
    if (icon) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
      return res.end(icon);
    }
    const showcaseFile = /^\/showcase\/([a-z0-9-]+)\.(mp4|jpg)$/.exec(path);
    if (showcaseFile && ['GET', 'HEAD'].includes(req.method)) {
      const file = join(showcaseDir, showcaseFile[1] + '.' + showcaseFile[2]);
      const size = await stat(file).then(info => info.size, () => { throw fail(404, '找不到文件'); });
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      let start = 0, end = size - 1;
      if (match && (match[1] || match[2])) {
        if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
        else start = Math.max(0, size - Number(match[2]));
        if (start >= size || start > end) { res.setHeader('Content-Range', `bytes */${size}`); return json(res, 416, { error: '文件范围无效' }); }
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      }
      res.writeHead(match && (match[1] || match[2]) ? 206 : 200, {
        'Content-Type': showcaseTypes[showcaseFile[2]], 'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400'
      });
      if (req.method === 'HEAD') return res.end();
      return await pipeline(createReadStream(file, { start, end }), res);
    }
    const biliCover = /^\/cover\/bilibili\/(BV[0-9A-Za-z]{10})$/.exec(path);
    if (biliCover && req.method === 'GET') {
      if (!coverCache.has(biliCover[1])) coverCache.set(biliCover[1], await videoCover('https://www.bilibili.com/video/' + biliCover[1]));
      const pic = coverCache.get(biliCover[1]);
      if (!pic) { coverCache.delete(biliCover[1]); throw fail(404, '找不到封面'); }
      res.writeHead(302, { Location: pic, 'Cache-Control': 'public, max-age=86400' });
      return res.end();
    }
    if (req.method === 'GET' && path === '/' && !url.searchParams.has('work')) {
      res.writeHead(302, { Location: '/portfolio' });
      return res.end();
    }
    if (req.method === 'GET' && ['/', '/admin'].includes(path)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'GET' && path === '/client.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(script);
    }
    if (req.method === 'POST' && req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, '请求来源无效');
    if (req.method === 'POST' && path === '/api/login') {
      const key = req.socket.remoteAddress;
      const now = Date.now();
      let limit = attempts.get(key);
      if (!limit || limit.until <= now) limit = { count: 0, until: now + 300_000 };
      if (limit.count >= 12) throw fail(429, '尝试次数过多，请五分钟后再试');
      const { password } = await body(req);
      const supplied = hash(typeof password === 'string' ? password : '');
      const isAdmin = timingSafeEqual(supplied, hash(adminPassword));
      const isVisitor = timingSafeEqual(supplied, hash(visitorPassword));
      const login = isAdmin ? 'admin' : isVisitor ? 'visitor' : null;
      if (!login) {
        limit.count += 1;
        attempts.set(key, limit);
        throw fail(401, '密码不正确');
      }
      attempts.delete(key);
      sessions.delete(token(req));
      const id = randomBytes(32).toString('hex');
      sessions.set(id, { role: login, until: now + ttl });
      cookie(res, id, ttl / 1000);
      return json(res, 200, { role: login });
    }
    if (req.method === 'POST' && path === '/api/logout') {
      sessions.delete(token(req));
      cookie(res, '', 0);
      return json(res, 200, {});
    }
    if (req.method === 'GET' && path === '/api/session') return json(res, 200, { role });
    if (req.method === 'GET' && path === '/api/visitor-password') {
      if (!role) throw fail(401, '请输入访问密码');
      if (role !== 'admin') throw fail(403, '仅管理员可查看访客密码');
      return json(res, 200, { password: visitorPassword });
    }
    if (req.method === 'GET' && path === '/api/works') {
      return json(res, 200, works.filter(work => !work.slot && !work.siteBlock && (work.published || role === 'admin')).toReversed());
    }
    if (path === '/api/profile' && req.method === 'GET') {
      const { _private = [], ...values } = profile;
      if (role === 'admin') return json(res, 200, profile);
      return json(res, 200, Object.fromEntries(Object.entries(values).filter(([key]) => !_private.includes(key))));
    }
    if (path === '/api/profile' && req.method === 'POST') {
      if (role !== 'admin') throw fail(403, '仅管理员可以修改网站信息');
      const input = await body(req);
      const single = Object.hasOwn(profileLimits, input?.field);
      if (input?.field !== undefined && !single) throw fail(400, '找不到该信息字段');
      const fields = single ? [[input.field, profileLimits[input.field]]] : Object.entries(profileLimits);
      const values = {};
      for (const [key, limit] of fields) {
        const raw = single ? input.value : input?.[key];
        const value = typeof raw === 'string' ? raw.trim() : '';
        if (value.length > limit) throw fail(400, '网站信息超过长度限制');
        if (value && ['xiaohongshu', 'bilibili'].includes(key) &&
            (!URL.canParse(value) || new URL(value).protocol !== 'https:')) throw fail(400, '请填写以 https:// 开头的社媒链接');
        if (value && key === 'email' && !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(value)) throw fail(400, '邮箱格式不正确');
        values[key] = value;
      }
      const save = profileWrite.then(async () => {
        const hidden = new Set(profile._private || []);
        if (single) {
          if (input.published === true) hidden.delete(input.field);
          else hidden.add(input.field);
        }
        const next = { ...profile, ...values, _private: [...hidden] };
        await writeFile(profilePath + '.tmp', JSON.stringify(next), { mode: 0o600 });
        await rename(profilePath + '.tmp', profilePath);
        profile = next;
      });
      profileWrite = save.catch(() => {});
      await save;
      return json(res, 200, profile);
    }
    if (req.method === 'GET' && path === '/api/portfolio-entries') {
      return json(res, 200, works.filter(item => item.slot && !item.mime && (item.published || role === 'admin'))
        .map(item => ({ ...item, files: item.files.map(id => {
          const { title, mime } = works.find(file => file.id === id);
          return { id, title, mime };
        }) })));
    }
    const media = /^\/media\/([a-f0-9]{32})$/.exec(path);
    if (media && ['GET', 'HEAD'].includes(req.method)) {
      const work = works.find(item => item.id === media[1] && item.mime && (item.published || role === 'admin'));
      if (!work) throw fail(404, '找不到作品');
      const file = join(data, work.mediaId || work.id);
      const { size } = await stat(file);
      const range = req.headers.range;
      let start = 0, end = size - 1;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match?.[1]) {
          start = Number(match[1]);
          if (match[2]) end = Math.min(end, Number(match[2]));
        } else if (match?.[2]) start = Math.max(0, size - Number(match[2]));
        else start = size;
        if (start >= size || start > end) {
          res.setHeader('Content-Range', `bytes */${size}`);
          return json(res, 416, { error: '文件范围无效' });
        }
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      }
      res.writeHead(range ? 206 : 200, {
        'Content-Type': work.mime, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes'
      });
      if (req.method === 'HEAD') return res.end();
      return await pipeline(createReadStream(file, { start, end }), res);
    }
    if (req.method === 'GET' && path === '/api/site-blocks') {
      return json(res, 200, works.filter(item => item.siteBlock && (item.published || role === 'admin')));
    }
    if (role !== 'admin') throw fail(role ? 403 : 401, '请以管理员身份登录');
    if (req.method === 'POST' && path === '/api/site-blocks') {
      const input = await body(req);
      const { key, kind } = input;
      if (typeof key !== 'string' || !/^[a-z/-]+:[tm][0-9]+$/.test(key) ||
          !['text', 'media'].includes(kind) || !key.split(':')[1].startsWith(kind[0])) {
        throw fail(400, '找不到该页面内容');
      }
      let value = typeof input.value === 'string' ? input.value.trim() : '';
      if (kind === 'media' && value && URL.canParse(value)) { const url = await expandShort(value); value = canonicalVideo(url) ?? url.href; }
      const file = typeof input.file === 'string' ? input.file : '';
      if (value.length > (kind === 'text' ? 5000 : 2000)) throw fail(400, '内容太长');
      if (kind === 'media' && value &&
          (!URL.canParse(value) || new URL(value).protocol !== 'https:' ||
            new URL(value).username || new URL(value).password)) throw fail(400, '请填写有效的 HTTPS 链接');
      const published = input.published === true;
      await change(list => {
        if (file && (kind !== 'media' || !list.some(item => item.slot === 'site-media' && item.id === file))) {
          throw fail(400, '找不到上传文件');
        }
        const mime = file ? list.find(item => item.id === file).mime : '';
        const next = [...list.filter(item => item.siteBlock !== key), { siteBlock: key, kind, value, file, mime, published }];
        return next.map(item => item.slot === 'site-media'
          ? { ...item, published: next.some(block => block.siteBlock && block.file === item.id && block.published) } : item);
      });
      return json(res, 200, {});
    }
    if (req.method === 'POST' && path === '/api/portfolio-entries') {
      const value = await body(req);
      if (!slots.has(value.slot)) throw fail(404, '找不到详情页');
      const fields = details(value);
      const files = Array.isArray(value.files) ? [...new Set(value.files)] : [];
      const text = typeof value.text === 'string' ? value.text.trim() : '';
      const videoUrl = await videoLinks(value.videoUrl, 6);
      const cover = await videoCover(videoUrl);
      const caseFields = {};
      if (caseSlots.has(value.slot)) {
        for (const [key, content] of Object.entries(value.caseFields ?? {})) {
          if (!/^(brand|duration|placement|year|team|role[1-4]|decision[1-3]|time[1-3]|script[1-3][1-4]|review)$/.test(key) || typeof content !== 'string') continue;
          if (content.length > 4000) throw fail(400, '案例字段最多 4000 字');
          caseFields[key] = content.trim();
        }
      }
      if (!text && !files.length && !videoUrl && !Object.values(caseFields).some(Boolean)) throw fail(400, '请填写案例内容、正文，或添加素材链接');
      if (files.length > 20) throw fail(400, '每篇最多添加 20 个素材');
      await change(list => {
        if (files.some(id => !list.some(file => file.id === id && file.slot === value.slot && file.mime))) {
          throw fail(400, '找不到所选素材');
        }
        const previous = list.find(item => item.slot === value.slot && !item.mime);
        const entry = { id: previous?.id || randomBytes(16).toString('hex'), slot: value.slot, ...fields, files, text, videoUrl, cover, caseFields };
        return [...list.filter(item => item !== previous).map(item => item.slot === value.slot && item.mime
          ? { ...item, published: fields.published && files.includes(item.id) } : item), entry];
      });
      return json(res, 200, {});
    }
    if (req.method === 'POST' && path === '/api/text') {
      const value = await body(req);
      const text = String(value.text || '').trim();
      if (!text) throw fail(400, '请输入文稿正文');
      const work = { id: randomBytes(16).toString('hex'), ...details(value), type: value.type === '日常想法' ? '日常想法' : '脚本', text };
      await change(list => [...list, work]);
      return json(res, 201, work);
    }
    if (req.method === 'POST' && path === '/api/upload') {
      const mime = req.headers['content-type'];
      if (!Object.hasOwn(types, mime)) throw fail(415, '文件格式不支持');
      let metadata;
      try { metadata = JSON.parse(decodeURIComponent(req.headers['x-wxw-details'] || '')); }
      catch { throw fail(400, '作品资料格式错误'); }
      const slot = url.searchParams.get('slot');
      if (slot && ((!slots.has(slot) && slot !== 'site-media') || !/^(image|video)\//.test(mime))) throw fail(400, '此处只支持图片和视频');
      const work = { id: randomBytes(16).toString('hex'), ...details(metadata), type: types[mime], mime };
      if (slot) Object.assign(work, { slot, published: false });
      const file = join(data, work.id);
      let size = 0;
      try {
        if (Number(req.headers['content-length']) > 200 * 1024 * 1024) throw fail(413, '文件最多 200 MB');
        const limit = new Transform({ transform(chunk, encoding, callback) {
          size += chunk.length;
          callback(size > 200 * 1024 * 1024 ? fail(413, '文件最多 200 MB') : null, chunk);
        } });
        await pipeline(req, limit, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
        if (!size) throw fail(400, '文件为空');
        await change(list => [...list, work]);
      } catch (error) {
        await unlink(file).catch(() => {});
        throw error;
      }
      return json(res, 201, work);
    }
    const edit = /^\/api\/works\/([a-f0-9]{32})$/.exec(path);
    if (req.method === 'POST' && edit) {
      const value = await body(req);
      const fields = details(value);
      await change(list => {
        const work = list.find(item => item.id === edit[1]);
        if (!work || work.slot) throw fail(404, '找不到作品');
        if (value.mediaId) {
          const replacement = list.find(item => item.id === value.mediaId && item.slot === 'site-media');
          if (!work.mime || !replacement?.mime || replacement.type !== work.type) throw fail(400, '请上传相同类型的素材');
          fields.mediaId = replacement.id;
          fields.mime = replacement.mime;
        }
        if (work.text !== undefined) {
          if (['脚本', '日常想法'].includes(value.type)) fields.type = value.type;
          fields.text = String(value.text || '').trim();
          if (!fields.text) throw fail(400, '请输入文稿正文');
        }
        return list.map(item => item.id === work.id ? { ...item, ...fields } : item);
      });
      return json(res, 200, {});
    }
    throw fail(404, '页面不存在');
  } catch (error) {
    if (!error.status && !res.destroyed) console.error(error);
    if (!res.headersSent && !res.destroyed) json(res, error.status || 500, { error: error.status ? error.message : '操作失败，请重试' });
  }
});
server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () => {
  console.log(`wxw 已启动 http://127.0.0.1:${server.address().port}`);
});
