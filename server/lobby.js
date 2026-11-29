// 大厅与房间管理：建房/进房/准备/选角/聊天/开局/Bot 补位/断线处理/游戏循环驱动

import { Game, TICK_RATE, TILE } from './game.js';
import { BotBrain } from './bot.js';
import { C, S } from './protocol.js';
import { CHARACTERS, DEFAULT_CHAR, isValidChar } from './characters.js';
import { SPAWNS } from './map.js';

import { DEFAULT_MAP, MAP_NAMES } from '../client/maps.js';

const MAX_PLAYERS = SPAWNS.length;
const MIN_PLAYERS = 2;
const isRoomSize = (size) => Number.isInteger(size) && size >= MIN_PLAYERS && size <= MAX_PLAYERS;
const roomCapacity = (room) => room.seats.filter(Boolean).length;

export class Lobby {
  constructor({ random = Math.random } = {}) {
    this.random = random;
    this.clients = new Map(); // ws -> {id, name, roomId, ws}
    this.byId = new Map();    // playerId -> client（O(1) 查找，广播用）
    this.rooms = new Map();   // roomId -> room
    this.seq = 1;
  }

  handle(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const client = this.clients.get(ws);
    switch (msg.t) {
      case C.HELLO: return this.onHello(ws, msg);
      case C.CREATE_ROOM: return client && this.onCreateRoom(client, msg);
      case C.SET_ROOM_SIZE: return client && this.onSetRoomSize(client, msg);
      case C.SET_MAP: return client && this.onSetMap(client, msg);
      case C.SET_SEAT: return client && this.onSetSeat(client, msg);
      case C.JOIN_ROOM: return client && this.onJoinRoom(client, msg);
      case C.LEAVE_ROOM: return client && this.onLeaveRoom(client);
      case C.READY: return client && this.onReady(client, msg);
      case C.SELECT_CHAR: return client && this.onSelectChar(client, msg);
      case C.CHAT: return client && this.onChat(client, msg);
      case C.START: return client && this.onStart(client);
      case C.INPUT: return client && this.onInput(client, msg);
      case C.PLACE_BOMB: return client && this.onPlaceBomb(client);
      case C.USE_ITEM: return client && this.onUseItem(client);
      default: break;
    }
    return undefined;
  }

  send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  sendTo(playerId, obj) {
    const c = this.byId.get(playerId);
    if (c) this.send(c.ws, obj);
  }

  isConnected(playerId) {
    return this.byId.has(playerId);
  }

  error(client, msg) {
    this.send(client.ws, { t: S.ERROR, msg });
  }

  onHello(ws, msg) {
    if (this.clients.has(ws)) return;
    let name = String(msg.name ?? '').trim().slice(0, 12) || '玩家';
    const taken = new Set([...this.clients.values()].map((c) => c.name));
    if (taken.has(name)) {
      let i = 2;
      while (taken.has(`${name}#${i}`)) i++;
      name = `${name}#${i}`;
    }
    const client = { id: `p${this.seq++}`, name, roomId: null, ws };
    this.clients.set(ws, client);
    this.byId.set(client.id, client);
    this.send(ws, { t: S.WELCOME, id: client.id, name: client.name });
    this.send(ws, { t: S.LOBBY, rooms: this.roomList() });
  }

  roomList() {
    return [...this.rooms.values()].map((r) => ({
      id: r.id, name: r.name, mapId: r.mapId, players: r.players.length, max: roomCapacity(r), inGame: r.inGame,
    }));
  }

  publicRoom(room) {
    return {
      id: room.id, name: room.name, mapId: room.mapId, hostId: room.hostId, inGame: room.inGame,
      max: roomCapacity(room), seats: room.seats,
      // colorIndex 按 slot 顺序分配：进入房间时每个玩家一个颜色（同款角色也有不同颜色版本）
      players: room.players.map((p, i) => ({
        id: p.id, name: p.name, ready: p.ready, isBot: !!p.isBot, char: p.char, colorIndex: i, seat: p.seat,
      })),
    };
  }

  broadcastLobby() {
    const raw = JSON.stringify({ t: S.LOBBY, rooms: this.roomList() }); // 同一 payload 只序列化一次
    for (const [ws, c] of this.clients) if (!c.roomId && ws.readyState === 1) ws.send(raw);
  }

  broadcastRoom(room, obj) {
    const raw = JSON.stringify(obj); // 同一 payload 只序列化一次
    for (const p of room.players) {
      if (p.isBot) continue;
      const c = this.byId.get(p.id);
      if (c && c.ws.readyState === 1) c.ws.send(raw);
    }
  }

  broadcastRoomState(room) {
    this.broadcastRoom(room, { t: S.ROOM, room: this.publicRoom(room) });
  }

  onCreateRoom(client, { maxPlayers = MAX_PLAYERS }) {
    if (!isRoomSize(maxPlayers)) {
      return this.error(client, `请选择 ${MIN_PLAYERS}–${MAX_PLAYERS} 人的对局`);
    }
    if (client.roomId) this.onLeaveRoom(client);
    const room = {
      id: `r${this.seq++}`, name: `${client.name} 的房间`, hostId: client.id,
      mapId: DEFAULT_MAP,
      seats: Array.from({ length: MAX_PLAYERS }, (_, index) => index < maxPlayers),
      players: [{
        id: client.id, name: client.name, ready: false, isBot: false, char: DEFAULT_CHAR, seat: 0,
      }],
      inGame: false, game: null, brains: null, interval: null,
    };
    this.rooms.set(room.id, room);
    client.roomId = room.id;
    this.broadcastRoomState(room);
    this.broadcastLobby();
  }

  onSetRoomSize(client, { maxPlayers }) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame) return;
    if (room.hostId !== client.id) return this.error(client, '只有房主可以调整对局人数');
    if (!isRoomSize(maxPlayers)) return this.error(client, `请选择 ${MIN_PLAYERS}–${MAX_PLAYERS} 人的对局`);
    if (maxPlayers < room.players.length) return this.error(client, '人数不能少于已在房间的玩家数');
    const occupied = new Set(room.players.map((p) => p.seat));
    let remaining = maxPlayers - occupied.size;
    // 保留已入座玩家，优先保留原本开放的空席。
    const empty = room.seats.map((open, seat) => ({ open, seat }))
      .filter(({ seat }) => !occupied.has(seat))
      .sort((a, b) => Number(b.open) - Number(a.open));
    for (const { seat } of empty) room.seats[seat] = remaining-- > 0;
    this.broadcastRoomState(room);
    this.broadcastLobby();
  }

  onSetMap(client, { mapId }) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame) return;
    if (room.hostId !== client.id) return this.error(client, '只有房主可以切换地图');
    if (typeof mapId !== 'string' || !Object.hasOwn(MAP_NAMES, mapId)) return this.error(client, '地图不存在');
    if (room.mapId === mapId) return;
    room.mapId = mapId;
    this.broadcastRoomState(room);
    this.broadcastLobby();
  }

  onSetSeat(client, { seat, open }) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame) return;
    if (room.hostId !== client.id) return this.error(client, '只有房主可以调整席位');
    if (!Number.isInteger(seat) || seat < 0 || seat >= MAX_PLAYERS || typeof open !== 'boolean') return;
    if (room.seats[seat] === open) return;
    if (!open && room.players.some((p) => p.seat === seat)) return this.error(client, '不能关闭有玩家的席位');
    if (!open && roomCapacity(room) <= MIN_PLAYERS) return this.error(client, '至少需要保留 2 个席位');
    room.seats[seat] = open;
    this.broadcastRoomState(room);
    this.broadcastLobby();
  }

  onJoinRoom(client, msg) {
    const room = this.rooms.get(msg.roomId);
    if (!room) return this.error(client, '房间不存在');
    if (client.roomId === room.id) return undefined;
    if (room.inGame) return this.error(client, '该房间正在对战中');
    const seat = room.seats.findIndex((open, index) => open && !room.players.some((p) => p.seat === index));
    if (seat === -1) return this.error(client, '房间已满');
    if (client.roomId) this.onLeaveRoom(client);
    // 加入房间默认就是准备状态，可在房间内取消
    room.players.push({
      id: client.id, name: client.name, ready: true, isBot: false, char: DEFAULT_CHAR, seat,
    });
    client.roomId = room.id;
    this.broadcastRoomState(room);
    this.broadcastLobby();
    return undefined;
  }

  onLeaveRoom(client) {
    const room = this.rooms.get(client.roomId);
    client.roomId = null;
    if (room) {
      if (room.inGame && room.game) {
        // 对局中离开 = 阵亡，游戏结束时统一清理
        room.game.markDisconnected(client.id);
        room.players = room.players.filter((p) => p.id !== client.id);
      } else {
        room.players = room.players.filter((p) => p.id !== client.id);
        if (room.players.length === 0) {
          this.rooms.delete(room.id);
        } else {
          if (room.hostId === client.id) room.hostId = room.players[0].id; // 房主移交
          this.broadcastRoomState(room);
        }
      }
    }
    this.send(client.ws, { t: S.LOBBY, rooms: this.roomList() });
    this.broadcastLobby();
  }

  onReady(client, msg) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame) return;
    const p = room.players.find((pl) => pl.id === client.id);
    if (p) {
      p.ready = !!msg.ready;
      this.broadcastRoomState(room);
    }
  }

  onSelectChar(client, msg) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame || !isValidChar(msg.char)) return;
    const p = room.players.find((pl) => pl.id === client.id);
    if (p) {
      p.char = msg.char;
      this.broadcastRoomState(room);
    }
  }

  // 房间聊天：广播给全房（含发送者回显）；colorIndex 与 slot 颜色一致
  onChat(client, msg) {
    const room = this.rooms.get(client.roomId);
    if (!room) return;
    const text = String(msg.text ?? '').trim().slice(0, 64);
    if (!text) return;
    const idx = room.players.findIndex((p) => p.id === client.id);
    if (idx < 0) return;
    this.broadcastRoom(room, {
      t: S.CHAT, id: client.id, name: room.players[idx].name, text, colorIndex: idx,
    });
  }

  onStart(client) {
    const room = this.rooms.get(client.roomId);
    if (!room || room.inGame) return;
    if (room.hostId !== client.id) return this.error(client, '只有房主可以开始游戏');
    const others = room.players.filter((p) => !p.isBot && p.id !== room.hostId);
    if (!others.every((p) => p.ready)) return this.error(client, '所有玩家准备后才能开始');
    this.startGame(room);
    return undefined;
  }

  onInput(client, msg) {
    const room = this.rooms.get(client.roomId);
    if (room?.game) room.game.setInput(client.id, msg.dir);
  }

  onPlaceBomb(client) {
    const room = this.rooms.get(client.roomId);
    if (room?.game) room.game.placeBomb(client.id);
  }

  onUseItem(client) {
    const room = this.rooms.get(client.roomId);
    if (room?.game) room.game.useItem(client.id);
  }

  startGame(room) {
    // 开局才将空位补成 Bot，等候时留给真人加入。
    for (const [seat, open] of room.seats.entries()) {
      if (!open || room.players.some((p) => p.seat === seat)) continue;
      const ch = CHARACTERS[Math.floor(this.random() * CHARACTERS.length)];
      room.players.push({
        id: `b${this.seq++}`, name: `${ch.name}(Bot)`, ready: true, isBot: true, char: ch.id, seat,
      });
    }
    room.inGame = true;
    room.game = new Game(
      room.players.map((p) => ({
        id: p.id, name: p.name, isBot: p.isBot, char: p.char,
      })),
      { random: this.random, mapId: room.mapId },
    );
    room.brains = new Map();
    for (const p of room.players) if (p.isBot) room.brains.set(p.id, new BotBrain(p.id));
    const desc = room.players.map((p, i) => ({
      id: p.id, name: p.name, isBot: !!p.isBot, char: p.char, colorIndex: i,
    }));
    for (const p of room.players) {
      if (p.isBot) continue;
      this.sendTo(p.id, {
        t: S.GAME_START, mapId: room.mapId, map: room.game.gridRows(), players: desc, yourId: p.id, tileSize: TILE,
      });
    }
    room.interval = setInterval(() => this.tickRoom(room), 1000 / TICK_RATE);
    this.broadcastLobby();
  }

  tickRoom(room) {
    const game = room.game;
    if (!game) return;
    try {
      for (const [botId, brain] of room.brains) {
        const act = brain.decide(game);
        game.setInput(botId, act.dirs);
        if (act.place) game.placeBomb(botId);
        if (act.use) game.useItem(botId);
      }
      game.tick();
    } catch (e) {
      console.error('游戏循环异常', e);
    }
    this.broadcastRoom(room, { t: S.STATE, ...game.snapshot() });
    if (game.over) this.endGame(room);
  }

  endGame(room) {
    clearInterval(room.interval);
    const winner = room.game.winner;
    this.broadcastRoom(room, {
      t: S.GAME_OVER, winnerId: winner?.id ?? null, winnerName: winner?.name ?? null,
    });
    // 移除 Bot 与断线者，恢复默认准备状态，回到房间
    room.players = room.players.filter((p) => !p.isBot && this.isConnected(p.id));
    for (const p of room.players) p.ready = true;
    room.inGame = false;
    room.game = null;
    room.brains = null;
    room.interval = null;
    if (room.players.length === 0) {
      this.rooms.delete(room.id);
    } else {
      if (!room.players.some((p) => p.id === room.hostId)) room.hostId = room.players[0].id;
      this.broadcastRoomState(room);
    }
    this.broadcastLobby();
  }

  disconnect(ws) {
    const client = this.clients.get(ws);
    if (!client) return;
    this.clients.delete(ws);
    this.byId.delete(client.id);
    const room = this.rooms.get(client.roomId);
    if (room) {
      if (room.inGame && room.game) {
        room.game.markDisconnected(client.id); // 对局中断线按死亡处理
      } else {
        room.players = room.players.filter((p) => p.id !== client.id);
        if (room.players.length === 0) {
          this.rooms.delete(room.id);
        } else {
          if (room.hostId === client.id) room.hostId = room.players[0].id;
          this.broadcastRoomState(room);
        }
      }
    }
    this.broadcastLobby();
  }

  shutdown() {
    for (const room of this.rooms.values()) if (room.interval) clearInterval(room.interval);
  }
}
