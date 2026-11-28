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
  shop: ['電器行', '鐘錶', '銀樓', '當舖', '印刷', '機車行', '刻印', '茶行', '書局', '文具', '寢具', '傘店', '手機配件', '相館', '洗衣店', '補習班', '網咖', '撞球', '彩券行', '五金行'],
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
const POOL_SIZE: Record<Zone3, number> = { ximen: 150, wanhua: 175, market: 75 };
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

// Upper-floor businesses for vertical signs (二樓以上: KTV, 旅社, 補習班, 牙醫…): a separate pool so verticals don't repeat
// the storefront names (the vertical sign atlas has room for ~600 texts, the storefront pool uses ~400).
const UPPER = ['KTV', '歡唱', '旅社', '商旅', '撞球', '網咖', '美甲', '刺青', '補習班', '舞蹈教室', '牙醫', '眼科', '整復所', '按摩', '漫畫店', '桌遊', '美睫', '攝影棚', '舞蹈社', '英文', '當舖', '寫真館', '算命', '瑜珈'];
let upperPool: { zh: string; en: string }[] | null = null;
export function upperName(rng: Rng): { zh: string; en: string } {
  if (!upperPool) {
    upperPool = [];
    const seen = new Set<string>();
    let st = 0x5eed1;
    const next = () => { st = (Math.imul(st, 1103515245) + 12345) >>> 0; return st / 4294967296; };
    const pick = <T>(a: readonly T[]) => a[Math.floor(next() * a.length)];
    for (let g = 0; g < 4000 && upperPool.length < 190; g++) {
      const pre = next() < 0.5 ? pick(LUCKY) + pick(LUCKY) : next() < 0.5 ? pick(SURNAME) + pick(['記', '氏', '家']) : pick(['西門', '萬華', '艋舺', '紅樓', '星光', '大世界', '新天地', '六福']);
      const zh = `${pre}${pick(UPPER)}`;
      if (seen.has(zh) || zh.length > 7) continue;
      seen.add(zh); upperPool.push({ zh, en: 'Upstairs' });
    }
  }
  return upperPool[rng.int(0, upperPool.length - 1)];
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
      ? rng.weighted(['restaurant', 'drinks', 'clothes', 'shoes', 'toys', 'ktv', 'hotel', 'friedchicken', 'eyeglasses', 'hair', 'cafe', 'claw', 'vintage'], [2, 6, 5, 5, 3, 2, 1.5, 4.5, 1, 1, 1.5, 2.5, 4])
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
  if (k === 'friedchicken') return { zh: `${rng.pick(['咔滋', '紅磚', '阿龍', '夜貓', '炸彈', '巨無霸', '酥酥', '阿嬤', '西門', '一番', '金脆', '爆汁'])}${rng.pick(['雞排', '鹹酥雞', '炸雞', '雞排專賣'])}`, en: 'Fried Chicken' };
  if (k === 'vintage') return { zh: `${rng.pick(['古著', '二手', '潮牌', '街頭', '復古', '選物'])}${rng.pick(['倉庫', '小舖', '研究所', '屋', '基地', '商行', 'STORE'])}`, en: 'Vintage' };
  if (k === 'drinks') return { zh: `${rng.pick(LUCKY)}${rng.pick(['茶', '飲', '甜', '涼'])}${rng.pick(DRINKS)}`, en: 'Tea Stand' };
  if (k === 'temple') return { zh: rng.pick(TEMPLE_NAMES), en: 'Temple' };
  if (k === 'bank') return BANK_NAME;
  if (k === 'claw') return { zh: rng.pick(CLAW_NAMES), en: 'Claw Machines' };
  if (k === 'convenience') { const b = rng.pick(CONVENIENCE_BRANDS); return { zh: b.zh, en: b.en }; }
  const XIMEN_CORE: Record<string, string[]> = {
    clothes: ['潮流服飾', '古著', '選物店', '街頭服飾', '韓系服飾', '帽子專賣'],
    cafe: ['咖啡', '甜點', '鬆餅屋', '霜淇淋'],
    shoes: ['球鞋', '運動鞋', '球鞋專賣', '帆布鞋'],
    toys: ['公仔', '模型', '卡牌', '扭蛋', '動漫周邊'],
  };
  const core = rng.pick((zone === 'ximen' ? XIMEN_CORE[k] : undefined) ?? SHOP_CORE[k] ?? SHOP_CORE.shop);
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

/** Ground-floor interior/business type from a shop name (render: interior card + opening hours). */
export function bizOf(name: string): number {
  if (/全日便利|好厝邊/.test(name)) return 5;
  if (/鞋/.test(name)) return 1;
  if (/服飾|西服|成衣|古著|潮流|二手|潮牌|選物|STORE|倉庫/.test(name)) return 2;
  if (/茶|飲|奶|果汁|冰|咖啡|喫茶/.test(name)) return 3;
  if (/雞排|炸雞|鹹酥雞|胡椒餅|割包|臭豆腐|甜不辣|魯味|肉圓|碗粿/.test(name)) return 4;
  if (/布行/.test(name)) return 6;
  if (/麵|飯|粥|熱炒|便當|水餃|鍋貼|海產|擔仔|當歸|藥燉|豆花|豆漿|早餐|飯糰|蛋餅|麻油/.test(name)) return 7;
  if (/五金|水電|油漆|鎖|機車行|電器/.test(name)) return 8;
  if (/藥|診所|科|眼鏡|牙醫/.test(name)) return 9;
  if (/KTV|卡拉|歡唱|旅社|飯店|旅館|旅店|網咖|撞球/.test(name)) return 10;
  if (/夾|娃娃/.test(name)) return 11;
  return 0;
}
