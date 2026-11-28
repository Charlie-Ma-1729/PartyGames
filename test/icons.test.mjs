// 簡單卡通圖庫（data/icons）與「動物與物品」題庫
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const noCartoons = mkdtempSync(path.join(tmpdir(), 'partygames-nocartoons-'));
process.env.CARTOONS_DIR = noCartoons; // 沒有真實卡通圖 → 簡單卡通會退回程式畫的 SVG
process.env.IMAGES_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-icons-')); // 空的：只剩內建的簡單卡通
process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-icons-d-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';
const images = await import('../server/images.mjs');
const { CoopDrawGame, CONCRETE, CONCRETE_CATS } = await import('../server/games/coopdraw.mjs');
const { FakeArtistGame } = await import('../server/games/fakeartist.mjs');

test('簡單卡通：至少 12 張、都是 SVG、難度 1、有海綿寶寶', () => {
  const icons = images.pickImages(100, 'icons');
  assert.ok(icons.length >= 12);
  assert.ok(icons.every((i) => i.kind === 'icon' && i.difficulty === 1 && i.file.endsWith('.svg')));
  assert.ok(icons.some((i) => i.title === '海綿寶寶'));
  for (const i of icons) {
    const svg = readFileSync(path.join(i.dir, i.file), 'utf8');
    assert.match(svg, /^<svg [^>]*viewBox="0 0 400 300"/, i.id);
    assert.ok(svg.endsWith('</svg>'));
    assert.ok(images.dataUrl(i).startsWith('data:image/svg+xml;base64,'));
  }
  assert.equal(new Set(icons.map((i) => i.id)).size, icons.length, '編號不重複');
});

test('icons 難度只抽簡單卡通，mixed 也包含它們', () => {
  assert.equal(images.poolSize('icons'), images.pickImages(1000, 'icons').length);
  assert.ok(images.imageInfo().icons >= 12);
  assert.ok(images.pickImages(1000, 'mixed').length >= images.poolSize('icons'));
});

test('合力塗鴉／假畫家預設是「動物與物品」：只出動物、食物、日常用品、交通工具的簡單題', () => {
  for (const G of [CoopDrawGame, FakeArtistGame]) {
    assert.equal(G.defaults.category, CONCRETE);
    assert.equal(G.defaults.difficulty, 'easy');
    assert.equal(G.clean({ category: CONCRETE }).category, CONCRETE);
    const g = new G({ T: {}, players: new Map() }, G.defaults);
    const pool = g.poolWords();
    assert.ok(pool.length >= 60, `題數 ${pool.length}`);
    const cats = G === FakeArtistGame ? new Set(pool.map((w) => w.cat)) : null;
    if (cats) for (const c of cats) assert.ok(CONCRETE_CATS.includes(c));
    assert.ok(pool.every((w) => w.lvl === 'easy'));
  }
});

test('簡單卡通有上百題（icon SVG）', () => {
  assert.ok(images.poolSize('icons') >= 100, `題數 ${images.poolSize('icons')}`);
});

test('有真實卡通圖時，簡單卡通＝卡通圖＋SVG；被手動調高難度的不算', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'partygames-cartoons-'));
  const list = [1, 2, 3].map((n) => ({ id: `cartoon-${n}`, title: `角色${n}`, alias: [], character: null, kind: 'cartoon', file: `${n}.jpg`, w: 1, h: 1, difficulty: 1, source: 'test' }));
  for (const i of list) writeFileSync(path.join(dir, i.file), Buffer.from('jpg'));
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ images: list }));
  process.env.CARTOONS_DIR = dir;
  try {
    images.loadImages();
    const cartoons = () => images.pickImages(1000, 'icons').filter((i) => i.kind === 'cartoon').map((i) => i.id).sort();
    assert.deepEqual(cartoons(), ['cartoon-1', 'cartoon-2', 'cartoon-3']);
    images.imageById('cartoon-2').difficulty = 3; // 後台把它調成困難
    assert.deepEqual(cartoons(), ['cartoon-1', 'cartoon-3']);
    images.imageById('cartoon-1').difficulty = 2; images.imageById('cartoon-3').difficulty = 2;
    assert.deepEqual(cartoons(), [], '真實卡通都不簡單了');
    assert.ok(images.pickImages(100, 'icons').every((i) => i.kind === 'icon'));
  } finally { process.env.CARTOONS_DIR = noCartoons; images.loadImages(); }
});
