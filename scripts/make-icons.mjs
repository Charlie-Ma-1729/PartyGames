#!/usr/bin/env node
// 產生「簡單卡通」圖庫（盲畫指揮、記憶重畫用）：用幾何形狀自己畫的簡化角色，全部是程式生成的 SVG（沒有版權問題），
// 形狀單純、好描述（「一個大黃色方塊、兩顆大眼睛…」），給新手玩的簡單題。
// 執行：node scripts/make-icons.mjs → data/icons/*.svg ＋ data/icons/index.json（兩者都進 git）
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './icon-shapes.mjs';

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'data', 'icons');
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300"><rect width="400" height="300" fill="#fff"/>${body}</svg>`;
const eye = (x, y, r = 14, pr = 6) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#222" stroke-width="3"/><circle cx="${x + 2}" cy="${y}" r="${pr}" fill="#222"/>`;
const dot = (x, y, r = 6, c = '#222') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;

const ICONS = [
  { id: 'spongebob', title: '海綿寶寶', alias: ['SpongeBob', 'SpongeBob SquarePants'], body: `
    <rect x="110" y="40" width="180" height="170" rx="10" fill="#f7d63c" stroke="#222" stroke-width="4"/>
    ${eye(160, 100, 24, 8)}${eye(240, 100, 24, 8)}
    <path d="M150 150 Q200 190 250 150" fill="none" stroke="#222" stroke-width="5"/>
    <rect x="182" y="162" width="16" height="18" fill="#fff" stroke="#222" stroke-width="2"/><rect x="202" y="162" width="16" height="18" fill="#fff" stroke="#222" stroke-width="2"/>
    ${dot(135, 132, 5, '#e08a3c')}${dot(265, 132, 5, '#e08a3c')}
    <rect x="110" y="210" width="180" height="22" fill="#fff" stroke="#222" stroke-width="4"/>
    <polygon points="190,212 210,212 205,240 195,240" fill="#d33" stroke="#222" stroke-width="3"/>
    <rect x="110" y="232" width="180" height="34" fill="#8b5a2b" stroke="#222" stroke-width="4"/>
    <rect x="135" y="266" width="12" height="26" fill="#f7d63c" stroke="#222" stroke-width="3"/><rect x="253" y="266" width="12" height="26" fill="#f7d63c" stroke="#222" stroke-width="3"/>` },
  { id: 'hellokitty', title: 'Hello Kitty', alias: ['凱蒂貓', 'Kitty'], body: `
    <polygon points="95,110 110,40 165,80" fill="#fff" stroke="#222" stroke-width="4"/><polygon points="305,110 290,40 235,80" fill="#fff" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="165" rx="125" ry="95" fill="#fff" stroke="#222" stroke-width="4"/>
    ${dot(150, 160, 9)}${dot(250, 160, 9)}<ellipse cx="200" cy="182" rx="14" ry="10" fill="#f7c02c" stroke="#222" stroke-width="2"/>
    <path d="M80 160 L125 168 M80 190 L125 184 M320 160 L275 168 M320 190 L275 184" stroke="#222" stroke-width="4"/>
    <circle cx="272" cy="78" r="16" fill="#e8445a" stroke="#222" stroke-width="3"/><polygon points="272,78 318,52 318,104" fill="#e8445a" stroke="#222" stroke-width="3"/><polygon points="272,78 232,52 232,104" fill="#e8445a" stroke="#222" stroke-width="3"/>` },
  { id: 'pikachu', title: '皮卡丘', alias: ['Pikachu', '寶可夢'], body: `
    <polygon points="110,120 60,20 150,70" fill="#f8d030" stroke="#222" stroke-width="4"/><polygon points="60,20 78,48 96,38" fill="#222"/>
    <polygon points="290,120 340,20 250,70" fill="#f8d030" stroke="#222" stroke-width="4"/><polygon points="340,20 322,48 304,38" fill="#222"/>
    <ellipse cx="200" cy="175" rx="140" ry="110" fill="#f8d030" stroke="#222" stroke-width="4"/>
    ${dot(145, 150, 12)}${dot(255, 150, 12)}<circle cx="149" cy="146" r="4" fill="#fff"/><circle cx="259" cy="146" r="4" fill="#fff"/>
    ${dot(95, 195, 24, '#e8403c')}${dot(305, 195, 24, '#e8403c')}
    <path d="M178 195 Q190 208 200 196 Q210 208 222 195" fill="none" stroke="#222" stroke-width="4"/><ellipse cx="200" cy="178" rx="5" ry="4" fill="#222"/>` },
  { id: 'doraemon', title: '哆啦A夢', alias: ['小叮噹', '機器貓', 'Doraemon'], body: `
    <circle cx="200" cy="135" r="115" fill="#1a8fe3" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="155" rx="88" ry="78" fill="#fff" stroke="#222" stroke-width="3"/>
    ${eye(168, 88, 22, 7)}${eye(232, 88, 22, 7)}
    <circle cx="200" cy="122" r="15" fill="#e8302c" stroke="#222" stroke-width="3"/><line x1="200" y1="137" x2="200" y2="190" stroke="#222" stroke-width="4"/>
    <path d="M125 175 Q200 250 275 175" fill="none" stroke="#222" stroke-width="4"/>
    <path d="M60 130 L150 138 M60 160 L150 152 M340 130 L250 138 M340 160 L250 152" stroke="#222" stroke-width="3"/>
    <rect x="95" y="238" width="210" height="26" rx="13" fill="#e8302c" stroke="#222" stroke-width="3"/><circle cx="200" cy="274" r="16" fill="#f8d030" stroke="#222" stroke-width="3"/>` },
  { id: 'mickey', title: '米老鼠', alias: ['米奇', 'Mickey Mouse'], body: `
    <circle cx="105" cy="75" r="62" fill="#222"/><circle cx="295" cy="75" r="62" fill="#222"/>
    <circle cx="200" cy="170" r="105" fill="#222"/>
    <path d="M110 150 Q200 70 290 150 Q300 230 200 262 Q100 230 110 150Z" fill="#f6d2a8"/>
    ${eye(165, 150, 18, 8)}${eye(235, 150, 18, 8)}<ellipse cx="200" cy="195" rx="20" ry="14" fill="#222"/>
    <path d="M160 222 Q200 258 240 222" fill="#a31f1f" stroke="#222" stroke-width="3"/>` },
  { id: 'kirby', title: '星之卡比', alias: ['卡比', 'Kirby'], body: `
    <ellipse cx="80" cy="255" rx="62" ry="30" fill="#d9304a" stroke="#222" stroke-width="4"/><ellipse cx="320" cy="255" rx="62" ry="30" fill="#d9304a" stroke="#222" stroke-width="4"/>
    <circle cx="200" cy="150" r="125" fill="#ffb3d1" stroke="#222" stroke-width="4"/>
    <ellipse cx="165" cy="120" rx="13" ry="28" fill="#222"/><ellipse cx="235" cy="120" rx="13" ry="28" fill="#222"/>
    <ellipse cx="165" cy="108" rx="7" ry="12" fill="#fff"/><ellipse cx="235" cy="108" rx="7" ry="12" fill="#fff"/>
    <ellipse cx="120" cy="165" rx="22" ry="13" fill="#ff7aa8"/><ellipse cx="280" cy="165" rx="22" ry="13" fill="#ff7aa8"/>
    <path d="M185 175 Q200 195 215 175" fill="#c2184b" stroke="#222" stroke-width="3"/>
    <ellipse cx="40" cy="150" rx="40" ry="25" fill="#ffb3d1" stroke="#222" stroke-width="4"/><ellipse cx="360" cy="150" rx="40" ry="25" fill="#ffb3d1" stroke="#222" stroke-width="4"/>` },
  { id: 'minion', title: '小小兵', alias: ['Minion', 'Minions'], body: `
    <rect x="125" y="20" width="150" height="260" rx="75" fill="#f8d030" stroke="#222" stroke-width="4"/>
    <rect x="125" y="170" width="150" height="110" rx="0" fill="#2a63b5" stroke="#222" stroke-width="4"/><rect x="125" y="240" width="150" height="40" rx="20" fill="#2a63b5" stroke="#222" stroke-width="4"/>
    <rect x="125" y="78" width="150" height="26" fill="#444"/>
    <circle cx="200" cy="91" r="40" fill="#cfd3d8" stroke="#222" stroke-width="5"/><circle cx="200" cy="91" r="26" fill="#fff" stroke="#222" stroke-width="3"/><circle cx="203" cy="91" r="11" fill="#6b4423"/><circle cx="203" cy="91" r="5" fill="#222"/>
    <path d="M168 150 Q200 178 232 150" fill="none" stroke="#222" stroke-width="5"/>
    <rect x="160" y="190" width="80" height="44" rx="4" fill="#2a63b5" stroke="#222" stroke-width="4"/>` },
  { id: 'angrybird', title: '憤怒鳥', alias: ['Angry Birds', '紅鳥'], body: `
    <circle cx="190" cy="165" r="110" fill="#e8302c" stroke="#222" stroke-width="4"/>
    <ellipse cx="190" cy="225" rx="68" ry="42" fill="#f2dcc0"/>
    ${eye(150, 135, 20, 7)}${eye(215, 135, 20, 7)}
    <path d="M122 100 L172 125 M255 98 L205 125" stroke="#222" stroke-width="12" stroke-linecap="round"/>
    <polygon points="165,165 235,165 200,205" fill="#f8b02c" stroke="#222" stroke-width="3"/>
    <path d="M110 70 Q130 20 160 60 M135 62 Q160 5 185 55" fill="none" stroke="#e8302c" stroke-width="12" stroke-linecap="round"/>` },
  { id: 'pacman', title: '小精靈', alias: ['吃豆人', 'Pac-Man', 'Pacman'], body: `
    <path d="M150 150 L255 70 A130 130 0 1 0 255 230 Z" fill="#f8d030" stroke="#222" stroke-width="4"/>
    ${dot(175, 70, 12)}${dot(310, 150, 12, '#f2a')}${dot(360, 150, 12, '#f2a')}` },
  { id: 'panda', title: '熊貓', alias: ['貓熊', 'Panda'], body: `
    <circle cx="105" cy="60" r="45" fill="#222"/><circle cx="295" cy="60" r="45" fill="#222"/>
    <circle cx="200" cy="160" r="125" fill="#fff" stroke="#222" stroke-width="4"/>
    <ellipse cx="148" cy="145" rx="30" ry="40" transform="rotate(-20 148 145)" fill="#222"/><ellipse cx="252" cy="145" rx="30" ry="40" transform="rotate(20 252 145)" fill="#222"/>
    ${dot(150, 142, 9, '#fff')}${dot(250, 142, 9, '#fff')}<ellipse cx="200" cy="190" rx="20" ry="14" fill="#222"/>
    <path d="M165 215 Q200 245 235 215" fill="none" stroke="#222" stroke-width="5"/>` },
  { id: 'winnie', title: '小熊維尼', alias: ['維尼', 'Winnie the Pooh', 'Pooh'], body: `
    <circle cx="115" cy="70" r="32" fill="#e8a838" stroke="#222" stroke-width="4"/><circle cx="285" cy="70" r="32" fill="#e8a838" stroke="#222" stroke-width="4"/>
    <circle cx="200" cy="120" r="95" fill="#e8a838" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="150" rx="40" ry="30" fill="#f6d9a0"/><ellipse cx="200" cy="135" rx="12" ry="8" fill="#222"/>
    ${dot(165, 105, 7)}${dot(235, 105, 7)}<path d="M185 165 Q200 178 215 165" fill="none" stroke="#222" stroke-width="3"/>
    <path d="M110 215 Q200 190 290 215 L300 290 L100 290Z" fill="#d93030" stroke="#222" stroke-width="4"/>` },
  { id: 'shinchan', title: '蠟筆小新', alias: ['小新', 'Shin-chan', 'Crayon Shin-chan'], body: `
    <path d="M85 120 Q200 -10 315 120 Q335 250 200 275 Q65 250 85 120Z" fill="#f9d6b0" stroke="#222" stroke-width="4"/>
    <path d="M135 110 L185 100 M265 110 L215 100" stroke="#222" stroke-width="14" stroke-linecap="round"/>
    ${dot(155, 140, 8)}${dot(245, 140, 8)}<path d="M180 190 L220 190 L215 225 L185 225 Z" fill="#fff" stroke="#222" stroke-width="3"/>
    <path d="M175 190 Q200 210 225 190" fill="none" stroke="#222" stroke-width="3"/>` },
  { id: 'duck', title: '黃色小鴨', alias: ['小鴨', 'Rubber Duck'], body: `
    <ellipse cx="190" cy="215" rx="150" ry="65" fill="#f8d030" stroke="#222" stroke-width="4"/>
    <circle cx="140" cy="105" r="65" fill="#f8d030" stroke="#222" stroke-width="4"/>
    <ellipse cx="230" cy="215" rx="70" ry="40" fill="#f2b92a" stroke="#222" stroke-width="3"/>
    <polygon points="190,100 255,92 255,130 190,128" fill="#ee8a2a" stroke="#222" stroke-width="4"/>
    ${dot(135, 90, 9)}${dot(138, 87, 3, '#fff')}` },
  { id: 'cat', title: '招財貓', alias: ['貓', 'Maneki-neko', 'Lucky Cat'], body: `
    <polygon points="110,95 120,25 170,70" fill="#fff" stroke="#222" stroke-width="4"/><polygon points="290,95 280,25 230,70" fill="#fff" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="120" rx="95" ry="75" fill="#fff" stroke="#222" stroke-width="4"/>
    <path d="M140 108 Q155 95 170 108 M230 108 Q245 95 260 108" fill="none" stroke="#222" stroke-width="5"/>
    <ellipse cx="200" cy="130" rx="9" ry="6" fill="#e86a7a"/><path d="M185 145 Q200 158 215 145" fill="none" stroke="#222" stroke-width="3"/>
    <rect x="120" y="190" width="160" height="95" rx="40" fill="#fff" stroke="#222" stroke-width="4"/>
    <circle cx="200" cy="215" r="22" fill="#f8d030" stroke="#222" stroke-width="3"/>
    <ellipse cx="302" cy="130" rx="30" ry="48" fill="#fff" stroke="#222" stroke-width="4"/>` },
  { id: 'sid', title: '喜德', alias: ['Sid', '懶惰喜德', '冰原歷險記', 'Ice Age'], body: `
    <path d="M170 38 Q160 5 180 20 Q195 -5 205 22 Q225 5 228 38" fill="#8a6b45" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="215" rx="95" ry="75" fill="#b39b74" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="100" rx="88" ry="72" fill="#b39b74" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="125" rx="62" ry="45" fill="#e6d8b4"/>
    <circle cx="170" cy="78" r="28" fill="#fff" stroke="#222" stroke-width="4"/><circle cx="230" cy="78" r="28" fill="#fff" stroke="#222" stroke-width="4"/>
    <circle cx="176" cy="82" r="9" fill="#222"/><circle cx="224" cy="82" r="9" fill="#222"/>
    <ellipse cx="200" cy="112" rx="16" ry="10" fill="#3a2a1a"/>
    <path d="M150 135 Q200 170 250 135" fill="#7a2e2e" stroke="#222" stroke-width="4"/>
    <rect x="186" y="140" width="13" height="24" rx="3" fill="#fff" stroke="#222" stroke-width="3"/><rect x="201" y="140" width="13" height="24" rx="3" fill="#fff" stroke="#222" stroke-width="3"/>
    <ellipse cx="95" cy="205" rx="22" ry="48" transform="rotate(25 95 205)" fill="#b39b74" stroke="#222" stroke-width="4"/><ellipse cx="305" cy="205" rx="22" ry="48" transform="rotate(-25 305 205)" fill="#b39b74" stroke="#222" stroke-width="4"/>` },
  { id: 'manny', title: '曼尼', alias: ['猛瑪象曼尼', 'Manny', '冰原歷險記', 'Ice Age'], body: `
    <path d="M40 80 Q10 200 70 250 Q110 180 100 110Z" fill="#8a5a36" stroke="#222" stroke-width="4"/><path d="M360 80 Q390 200 330 250 Q290 180 300 110Z" fill="#8a5a36" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="120" rx="115" ry="95" fill="#8a5a36" stroke="#222" stroke-width="4"/>
    <path d="M120 40 Q200 -10 280 40 Q200 70 120 40Z" fill="#6e4528" stroke="#222" stroke-width="3"/>
    ${eye(160, 105, 14, 6)}${eye(240, 105, 14, 6)}
    <path d="M180 130 Q175 230 215 260 Q235 240 225 215 Q215 190 220 130Z" fill="#8a5a36" stroke="#222" stroke-width="4"/>
    <path d="M115 150 Q90 235 150 252 Q130 215 140 175Z" fill="#f4ecd0" stroke="#222" stroke-width="3"/><path d="M285 150 Q310 235 250 252 Q270 215 260 175Z" fill="#f4ecd0" stroke="#222" stroke-width="3"/>` },
  { id: 'scrat', title: '斯誇特', alias: ['Scrat', '松鼠', '冰原歷險記', 'Ice Age'], body: `
    <path d="M300 250 Q390 200 360 110 Q350 60 310 75 Q345 110 320 160 Q300 200 270 215Z" fill="#8f7a58" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="200" rx="65" ry="75" fill="#8f7a58" stroke="#222" stroke-width="4"/>
    <polygon points="145,80 150,15 180,60" fill="#8f7a58" stroke="#222" stroke-width="4"/><polygon points="255,80 250,15 220,60" fill="#8f7a58" stroke="#222" stroke-width="4"/>
    <ellipse cx="200" cy="105" rx="68" ry="58" fill="#8f7a58" stroke="#222" stroke-width="4"/>
    ${eye(172, 92, 20, 7)}${eye(228, 92, 20, 7)}<ellipse cx="200" cy="130" rx="9" ry="7" fill="#222"/>
    <rect x="190" y="136" width="9" height="20" fill="#fff" stroke="#222" stroke-width="2"/><rect x="201" y="136" width="9" height="20" fill="#fff" stroke="#222" stroke-width="2"/>
    <ellipse cx="120" cy="225" rx="32" ry="26" fill="#6b4a22" stroke="#222" stroke-width="4"/><path d="M95 215 Q120 190 145 215" fill="#4a3216" stroke="#222" stroke-width="3"/>` },
];

// 再加上 scripts/icon-shapes.mjs 的上百個日常物品／動物／食物（簡單題庫）
const all = [...ICONS, ...SHAPES];
mkdirSync(OUT, { recursive: true });
const images = [];
for (const i of all) {
  writeFileSync(path.join(OUT, `${i.id}.svg`), svg(i.body.replace(/\n\s+/g, '')));
  images.push({ id: `icon-${i.id}`, title: i.title, alias: i.alias, character: null, kind: 'icon', file: `${i.id}.svg`, w: 400, h: 300, difficulty: 1, source: '程式生成的簡化圖（scripts/make-icons.mjs）' });
}
writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ generated: 'make-icons', source: 'generated', images }, null, 1));
console.log(`完成：${images.length} 張簡單卡通 → ${OUT}`);
