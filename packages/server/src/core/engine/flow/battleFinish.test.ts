import { describe, expect, it } from 'vitest';
import { GameRoomStateSchema, presetFactions, presetShips } from '@vt/data';
import { Room } from '../../../server/rooms/Room.js';
import { editHandlers } from '../../../server/socketio/handlers/edit.js';
import type { RpcContext } from '../../../server/socketio/RpcServer.js';
import { createDeployedToken } from '../../state/tokenFactory.js';
import { replaceInitiativeOrder } from './TurnFlowController.js';

function table() {
  const room = new Room({ sendToPlayer() {}, broadcast() {} }, { roomName: '双舰推演', creatorSessionId: 'host' });
  const state = room.getStateManager();
  room.joinPlayer('session', 'host', '主持');
  const ctx = { room, state, playerId: 'host', requireHost() {} } as RpcContext;
  const [red, blue] = presetFactions.map(f => f.$id) as [string, string];
  const deploy = (id: string, faction: string) => state.setToken(id, createDeployedToken({
    $id: id, inventory: presetShips[0]!, position: { x: 0, y: 0 }, heading: 0, faction, ownerId: 'host', displayName: id,
  }));
  const finish = () => editHandlers.room({ action: 'finish_battle' }, ctx);
  const next = () => editHandlers.room({ action: 'force_end_turn' }, ctx);
  return { state, finish, next, deploy, red, blue };
}

describe('房主结案', () => {
  it('布阵或仍有敌舰存活时不能结案；最后一舰被击毁才产生可存档的战果', async () => {
    const { state, finish, next, deploy, red, blue } = table();
    await expect(finish()).rejects.toThrow('未达到歼灭条件');
    deploy('r', red);
    await expect(finish()).rejects.toThrow('未达到歼灭条件');
    deploy('b1', blue); deploy('b2', blue);
    state.updateTokenRuntime('b1', { hull: 0, destroyed: true });
    await expect(finish()).rejects.toThrow('未达到歼灭条件');
    state.updateTokenRuntime('b2', { hull: 0, destroyed: true });
    await finish();
    const saved = GameRoomStateSchema.parse(JSON.parse(JSON.stringify(state.getState())));
    expect(saved.battleResult).toEqual({ winnerFaction: red, turn: 1 });
    expect(saved.phase).toBe('SETTLEMENT');
    expect(saved.activeFaction).toBeUndefined();
    expect(saved.logs.at(-1)?.data.message).toContain('获胜');
    await expect(next()).rejects.toThrow('推演已结束');
    await expect(finish()).rejects.toThrow('推演已结束');
  });

  it('多方均无存活舰时保存平局，而不是把胜利给先攻方', async () => {
    const { state, finish, deploy, red, blue } = table();
    for (const faction of [red, blue]) {
      deploy(faction, faction);
      state.updateTokenRuntime(faction, { hull: 0, destroyed: true });
    }
    await finish();
    expect(state.getState().battleResult).toEqual({ winnerFaction: null, turn: 1 });
  });

  it('调整先攻保留当前行动方，最后一方后只结算一次', async () => {
    const { state, next, red, blue } = table();
    state.mutateAndBroadcast(draft => replaceInitiativeOrder(draft, [blue, red]));
    expect(state.getState()).toMatchObject({ activeFaction: red, initiativeIndex: 1 });
    await next();
    expect(state.getState()).toMatchObject({ phase: 'SETTLEMENT', turnCount: 1 });
    expect(state.getState().activeFaction).toBeUndefined();
    await next();
    expect(state.getState()).toMatchObject({ phase: 'FACTION_ACTION', activeFaction: blue, initiativeIndex: 0, turnCount: 2 });
    expect(state.getState().logs.filter(e => e.type === 'round_end')).toHaveLength(1);
  });
});
