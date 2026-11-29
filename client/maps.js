// 房间、缩略图和服务端开局共用的地图定义。
export const DEFAULT_MAP = 'pirate14';
export const MAP_NAMES = { pirate14: '海盗14', town: '小区' };

export const PIRATE_LAYOUT = [
  'oooo...o...oooo',
  'o#o.xxx.xxx.o#o',
  'oo.x.o.x.o.x.oo',
  'o.x.ooo.ooo.x.o',
  'o.xooooHoooox.o',
  'o.x.ooHHHoo.x.o',
  'o.xoooHHHooox.o',
  'oo.x.ooooo.x.oo',
  'ooo.xooooox.ooo',
  'oooo.x.o.x.oooo',
  'oo.oo.xxx.oo.oo',
  'o#.ooo...ooo.#o',
  'o..ooooooooo..o',
];

// 来源 visolleon/bnb 的 bnbMap.js，地表和障碍物分别绘制。
export const TOWN_GROUND = [
  '111111313111111',
  '221111313111121',
  '233333333333333',
  '322111131311112',
  '211111131311111',
  '122111131311112',
  '211111131311111',
  '122111131311112',
  '211111131311111',
  '122111131311112',
  '233333333333333',
  '322111131311112',
  '211111131311111',
];

export const TOWN_LAYOUT = [
  '.xoRot.t.toBoB.',
  '..x..o...oyoy..',
  'xRxRotxtxtoBoB.',
  '.xyotxxoxxtoyoy',
  'ototxxt.txxtoto',
  'y.x..tooot..x.y',
  'ytot.yxxxy.toty',
  'y.x..tooot..x.y',
  'ototxxtytxxtoto',
  'yoyotxxoxxtoyoy',
  '.BoBotxtxtoYoY.',
  '..yoyo...oyoy..',
  '.BoBot.t.toYoY.',
];
