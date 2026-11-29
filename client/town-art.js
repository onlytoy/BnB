// 小区贴图和锚点来源见 README 的 visolleon/bnb 链接。
import { TOWN_GROUND, TOWN_LAYOUT } from './maps.js';

const images = {};
const names = { o: 'BlockRed', y: 'BlockYellow', x: 'Box', B: 'HouseBlue', R: 'HouseRed', Y: 'HouseYellow', t: 'Tree' };
const colors = { o: '#cc5944', y: '#efbf48', x: '#ba8147', B: '#4274a7', R: '#a65047', Y: '#bfa953', t: '#397444' };
export let townReady = false;
export const townLoaded = Promise.all(['Ground', ...Object.values(names)].map((name) => new Promise(resolve => {
  const image = new Image();
  images[name] = image;
  image.onload = image.onerror = resolve;
  image.src = `/assets/town/${name}.png`;
}))).then(() => { townReady = true; });

export function drawTownFloor(ctx, x, y, size) {
  const ground = images.Ground;
  if (ground.naturalWidth) {
    const frame = Number(TOWN_GROUND[y][x]) - 1;
    ctx.drawImage(ground, frame * 40, 0, 40, 40, x * size, y * size, size, size);
  } else {
    ctx.fillStyle = '#92b666';
    ctx.fillRect(x * size, y * size, size, size);
  }
}

export function drawTownObstacle(ctx, ch, x, y, size) {
  if (ch === '.') return;
  // 木箱可被推往别处；其他障碍的外观由其初始位置决定。
  const kind = ch === 'x' ? 'x' : TOWN_LAYOUT[y][x];
  const image = images[names[kind]];
  if (image?.naturalWidth) {
    const height = image.naturalHeight * size / 40;
    ctx.drawImage(image, x * size, (y + 1) * size - height, size, height);
  } else {
    ctx.fillStyle = colors[kind] ?? '#82634a';
    ctx.fillRect(x * size, y * size, size, size);
  }
}
