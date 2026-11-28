// Original Taiwanese-style shop names and parody brands. Never real business names (docs/VISION.md IP rules).
import type { Rng } from '../../src/core/rng';
import type { PoiKind } from '../../src/sim/world/types';

const SURNAME = ['林', '陳', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊', '許', '鄭', '謝', '郭', '洪', '邱', '曾', '廖', '賴', '周'];
const NICK = ['阿婆', '阿伯', '阿嬤', '阿財', '阿水', '阿明', '阿美', '阿雪', '阿忠', '老王', '老李', '小林', '大頭', '胖子', '矮仔'];
const PLACE = ['艋舺', '萬華', '西門', '龍山', '大稻埕', '府城', '台南', '鹿港', '新竹', '嘉義', '台中', '宜蘭', '北港'];
const LUCKY = ['金', '福', '興', '發', '順', '億', '利', '昌', '隆', '豐', '泰', '鑫', '永', '大', '新', '正', '寶', '源', '益', '勝'];

const FOOD_CORE = ['牛肉麵', '滷肉飯', '雞排', '臭豆腐', '蚵仔煎', '胡椒餅', '豆花', '魯味', '便當', '水餃', '鍋貼', '炒飯', '擔仔麵', '米粉湯', '肉圓', '麻油雞', '熱炒', '海產粥', '冰店', '豆漿', '飯糰', '蛋餅', '鹹酥雞', '當歸鴨', '藥燉排骨', '甜不辣', '割包', '肉粽', '碗粿', '麵線'];
const FOOD_SUFFIX = ['', '', '', '專賣店', '老店', '總店', '創始店', '本舖'];
const DRINKS = ['珍珠奶茶', '手搖飲', '茶飲', '青草茶', '冬瓜茶', '木瓜牛奶', '甘蔗汁', '果汁'];
const SHOP_CORE: Record<string, string[]> = {
  hardware: ['五金行', '水電行', '油漆行', '鎖匙店'],
  clothes: ['服飾', '西服', '布行', '成衣批發', '古著', '潮流服飾'],
  shoes: ['鞋店', '球鞋', '皮鞋', '運動鞋'],
  toys: ['玩具', '公仔', '模型', '卡牌'],
  pharmacy: ['藥局', '藥房', '中西藥局'],
  clinic: ['牙醫診所', '中醫診所', '皮膚科', '耳鼻喉科', '小兒科', '眼科'],
  eyeglasses: ['眼鏡', '眼鏡公司', '光學眼鏡'],
  hair: ['理髮廳', '美容院', '髮型沙龍', '家庭理髮'],
  massage: ['腳底按摩', '養生館', '推拿'],
  religious_goods: ['佛具', '香舖', '金紙', '神像雕刻'],
  herbal: ['青草店', '中藥行', '蔘藥行'],
  lottery: ['彩券行', '公益彩券'],
  hotel: ['旅社', '大飯店', '商務旅館', '旅店'],
  shop: ['電器行', '鐘錶', '銀樓', '當舖', '印刷', '機車行', '刻印', '茶行', '書局', '文具', '寢具', '傘店', '手機配件', '相館', '洗衣店', '補習班', '網咖', '撞球'],
  ktv: ['KTV', '卡拉OK', '歡唱'],
  cinema: ['戲院', '影城'],
  cafe: ['咖啡', '茶館', '喫茶'],
  fastfood: ['漢堡', '炸雞', '早餐'],
};

export const CONVENIENCE_BRANDS = [
  { zh: '全日便利', en: 'ALLDAY', palette: 12 },
  { zh: '好厝邊', en: 'GOODNEIGHBOR', palette: 13 },
];
export const BANK_NAME = { zh: '艋舺勤儉銀行', en: 'Bangka Thrift Bank' };
export const CLAW_NAMES = ['夾夾樂', '娃娃天堂', '一夾入魂', '夾到你', '幸運夾', '萬華娃娃屋', '西門夾樂園'];
const TEMPLE_NAMES = ['福安宮', '保安堂', '慈聖宮', '靈安宮', '鎮南宮', '永福宮', '玄天宮', '福德祠', '天聖宮', '普濟堂'];

export function phoneNumber(rng: Rng): string { return `(02)23${rng.int(0, 9)}${rng.int(0, 9)}-${rng.int(1000, 9999)}`; }

// A fixed pool of names per zone keeps signage within the render atlas (src/render/world/signs.ts).
type Zone3 = 'ximen' | 'wanhua' | 'market';
const POOL_SIZE: Record<Zone3, number> = { ximen: 95, wanhua: 120, market: 55 };
let pool: Record<Zone3, { zh: string; en: string; kind: string }[]> | null = null;
function getPool(): Record<Zone3, { zh: string; en: string; kind: string }[]> {
  if (pool) return pool;
  const p = { ximen: [], wanhua: [], market: [] } as Record<Zone3, { zh: string; en: string; kind: string }[]>;
  // local deterministic generator (does not consume the caller's rng)
  let st = 0x1234567;
  const next = () => { st = (Math.imul(st, 1103515245) + 12345) >>> 0; return st / 4294967296; };
  const fake = { next, range: (a: number, b: number) => a + (b - a) * next(), int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)), pick: <T>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)], chance: (q: number) => next() < q,
    weighted: <T>(items: readonly T[], w: readonly number[]) => { let s2 = 0; for (const x of w) s2 += x; let r = next() * s2; for (let i = 0; i < items.length; i++) { r -= w[i]; if (r <= 0) return items[i]; } return items[items.length - 1]; } } as unknown as Rng;
  for (const z of ['ximen', 'wanhua', 'market'] as Zone3[]) {
    const seen = new Set<string>();
    let guard = 0;
    while (p[z].length < POOL_SIZE[z] && guard++ < 5000) {
      const k = pickKind('any', fake, z);
      const n = makeName(k, fake, z);
      if (seen.has(n.zh) || n.zh.length > 9) continue;
      seen.add(n.zh); p[z].push({ ...n, kind: k });
    }
  }
  pool = p;
  return p;
}

export function shopName(kind: PoiKind | 'any', rng: Rng, zone: Zone3): { zh: string; en: string } {
  if (kind === 'temple' || kind === 'bank' || kind === 'claw' || kind === 'convenience') return makeName(kind, rng, zone);
  const pl = getPool()[zone];
  const match = kind === 'any' ? pl : pl.filter((e) => e.kind === kind || (kind === 'stall' && e.kind === 'restaurant'));
  const src = match.length ? match : pl;
  const e = src[rng.int(0, src.length - 1)];
  return { zh: e.zh, en: e.en };
}

function pickKind(kind: PoiKind | 'any', rng: Rng, zone: Zone3): string {
  let k: string = kind;
  if (k === 'any') {
    k = zone === 'ximen'
      ? rng.weighted(['restaurant', 'drinks', 'clothes', 'shoes', 'toys', 'ktv', 'hotel', 'shop', 'eyeglasses', 'hair', 'cafe', 'fastfood'], [4, 3, 4, 3, 2, 1.5, 1.5, 2, 1, 1, 1, 1])
      : zone === 'market'
        ? rng.weighted(['restaurant', 'drinks', 'shop', 'massage', 'herbal', 'religious_goods', 'lottery'], [6, 3, 2, 1, 1, 1, 1])
        : rng.weighted(['restaurant', 'hardware', 'clinic', 'pharmacy', 'shop', 'religious_goods', 'herbal', 'hotel', 'hair', 'lottery', 'massage', 'drinks', 'eyeglasses', 'clothes'], [5, 2, 2, 2, 4, 1.5, 1, 1, 1.5, 1, 1, 2, 1, 1]);
  }
  return k;
}

function makeName(kind: PoiKind | 'any' | string, rng: Rng, zone: Zone3): { zh: string; en: string } {
  const k: string = kind === 'any' ? pickKind('any', rng, zone) : kind;
  if (k === 'restaurant' || k === 'stall' || k === 'market') {
    const pre = rng.weighted(['nick', 'surname', 'place', 'lucky', 'none'], [3, 3, 2, 2, 1]);
    const core = rng.pick(FOOD_CORE);
    const p = pre === 'nick' ? rng.pick(NICK) : pre === 'surname' ? `${rng.pick(SURNAME)}家` : pre === 'place' ? rng.pick(PLACE) : pre === 'lucky' ? rng.pick(LUCKY) + rng.pick(LUCKY) : '';
    return { zh: `${p}${core}${rng.pick(FOOD_SUFFIX)}`, en: 'Eatery' };
  }
  if (k === 'drinks') return { zh: `${rng.pick(LUCKY)}${rng.pick(['茶', '飲', '甜', '涼'])}${rng.pick(DRINKS)}`, en: 'Tea Stand' };
  if (k === 'temple') return { zh: rng.pick(TEMPLE_NAMES), en: 'Temple' };
  if (k === 'bank') return BANK_NAME;
  if (k === 'claw') return { zh: rng.pick(CLAW_NAMES), en: 'Claw Machines' };
  if (k === 'convenience') { const b = rng.pick(CONVENIENCE_BRANDS); return { zh: b.zh, en: b.en }; }
  const core = rng.pick(SHOP_CORE[k] ?? SHOP_CORE.shop);
  const pre = rng.chance(0.5) ? rng.pick(LUCKY) + rng.pick(LUCKY) : rng.chance(0.5) ? rng.pick(SURNAME) + rng.pick(['記', '氏', '家']) : rng.pick(['大中華', '新光明', '老牌', '萬華', '西門', '正', '真']);
  return { zh: `${pre}${core}`, en: 'Shop' };
}

/** Sign palettes (index -> [bg, fg]). Mirrors src/render/signs palette table. */
export const SIGN_PALETTES: [number, number][] = [
  [0xf4f1e8, 0xc8161d], [0xf7d417, 0x111111], [0x1d5fae, 0xffffff], [0xc8161d, 0xffffff], [0x0f7a4a, 0xffffff],
  [0x161616, 0xf5c518], [0xf08a1c, 0xffffff], [0xffffff, 0x1d5fae], [0x6b1d8a, 0xffffff], [0xf4f1e8, 0x111111],
  [0x8a1c1c, 0xf6d36b], [0x103a6b, 0xf6d36b], [0x0c8a5a, 0xffffff], [0x1f5fb0, 0xf6e000], [0x2b2b2b, 0x4be3ff],
  [0x2b2b2b, 0xff4fa3],
];
