/**
 * 统一 WebSocket 事件 Schema - 重构版
 *
 * 接口合并优化：
 * - customize: 存档操作（InventoryToken/WeaponJSON）
 * - edit: 实例编辑（CombatToken，广播BattleLogEdit）
 * - game: 战斗操作（使用 GameActionDef）
 * - sync: Patch 同步（替代 Delta）
 */

import { z } from "zod"
import {
  FactionDefSchema,
  CombatTokenSchema,
  InventoryTokenSchema,
  WeaponJSONSchema,
  GameRoomStateSchema,
  GamePhaseSchema,
  PointSchema,
  AssetListItemSchema,
  BattleLogEventSchema,
} from "./GameSchemas.js"
import type { BattleLogEvent } from "./GameSchemas.js"

export const WsRequestSchema = z.object({
  requestId: z.string(),
  event: z.string(),
  payload: z.any(),
})
export type WsRequest = z.infer<typeof WsRequestSchema>

export const WsResponseSchema = z.object({
  requestId: z.string(),
  success: z.boolean(),
  data: z.any().optional(),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }).optional(),
})
export type WsResponse = z.infer<typeof WsResponseSchema>

export const EmptySchema = z.object({})
export const VoidSchema = z.undefined()

export interface EditLogContext {
  playerId: string
  playerName: string
  reason?: string
}

interface WsEventDef<P extends z.ZodTypeAny, R extends z.ZodTypeAny> {
  payload: P
  response: R
}

type ExtractPayload<T> = T extends WsEventDef<infer P, infer _> ? z.infer<P> : never
type ExtractResponse<T> = T extends WsEventDef<infer _, infer R> ? z.infer<R> : never

// ============================================================
// auth 命名空间
// ============================================================

export const AuthLoginDef = {
  payload: z.object({
    playerName: z.string().min(1).max(50),
    /** 可选：账号未设密码时填写即设置；已设密码时必须匹配 */
    password: z.string().max(128).optional(),
  }),
  response: z.object({
    playerId: z.string(),
    playerName: z.string(),
    isHost: z.boolean(),
    role: z.enum(["HOST", "PLAYER"]),
    created: z.boolean().optional(),
    hasPassword: z.boolean().optional(),
  }),
} as const satisfies WsEventDef<any, any>

/**
 * 登录后设置/修改/移除密码。
 * newPassword 为空字符串表示移除密码；已有密码时必须提供 currentPassword。
 */
export const AuthPasswordDef = {
  payload: z.object({
    currentPassword: z.string().max(128).optional(),
    newPassword: z.string().max(128),
  }),
  response: z.object({ hasPassword: z.boolean() }),
} as const satisfies WsEventDef<any, any>

export const AuthLogoutDef = {
  payload: EmptySchema,
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

// ============================================================
// profile 命名空间
// ============================================================

const ClientProfileSchema = z.object({
  playerId: z.string(),
  nickname: z.string(),
  avatar: z.string().nullable(),
})

export const ProfileGetDef = {
  payload: EmptySchema,
  response: z.object({ profile: ClientProfileSchema }),
} as const satisfies WsEventDef<any, any>

export const ProfileUpdateDef = {
  payload: z.object({
    nickname: z.string().optional(),
    avatar: z.string().optional(),
    avatarAssetId: z.string().optional(),
  }),
  response: z.object({ profile: ClientProfileSchema }),
} as const satisfies WsEventDef<any, any>

// ============================================================
// room 命名空间
// ============================================================

const RoomInfoSchema = z.object({
  roomId: z.string(),
  name: z.string(),
  ownerId: z.string(),
  ownerName: z.string(),
  playerCount: z.number(),
  maxPlayers: z.number(),
  phase: z.string(),
  turnCount: z.number(),
  createdAt: z.number(),
})
export type RoomInfo = z.infer<typeof RoomInfoSchema>

export const RoomCreateDef = {
  payload: z.object({
    name: z.string().min(1).max(100),
    maxPlayers: z.number().min(1).max(8).optional(),
    mapWidth: z.number().min(500).optional(),
    mapHeight: z.number().min(500).optional(),
  }),
  response: z.object({
    roomId: z.string(),
    roomName: z.string(),
    ownerId: z.string(),
    isHost: z.boolean(),
  }),
} as const satisfies WsEventDef<any, any>

export const RoomListDef = {
  payload: EmptySchema,
  response: z.object({ rooms: z.array(RoomInfoSchema) }),
} as const satisfies WsEventDef<any, any>

export const RoomJoinDef = {
  payload: z.object({ roomId: z.string() }),
  response: z.object({
    roomId: z.string(),
    roomName: z.string(),
    ownerId: z.string(),
    isHost: z.boolean(),
    role: z.enum(["HOST", "PLAYER"]).nullable(),
    state: GameRoomStateSchema,
  }),
} as const satisfies WsEventDef<any, any>

export const RoomLeaveDef = {
  payload: EmptySchema,
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

export const RoomRejoinDef = {
  payload: z.object({ roomId: z.string() }),
  response: z.object({
    success: z.boolean(),
    state: GameRoomStateSchema.optional(),
    role: z.enum(["HOST", "PLAYER"]).optional(),
  }),
} as const satisfies WsEventDef<any, any>

export const RoomActionDef = {
  payload: z.object({
    action: z.enum(["ready", "start", "kick", "transfer_host", "set_factions"]),
    targetId: z.string().optional(),
    factions: z.array(z.string()).optional(),
    initiativeOrder: z.array(z.string()).optional(),
  }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>
export type RoomActionPayload = z.infer<typeof RoomActionDef.payload>

export const RoomGetAssetsDef = {
  payload: z.object({}),
  response: z.object({
    assetIds: z.array(z.string()),
  }),
} as const satisfies WsEventDef<any, any>

export const RoomDeleteDef = {
  payload: z.object({ roomId: z.string() }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

export const CustomizeTokenDef = {
  payload: z.object({
    action: z.enum(["list", "get", "upsert", "delete", "copy_preset"]),
    tokenId: z.string().optional(),
    token: InventoryTokenSchema.optional(),
    presetId: z.string().optional(),
  }),
  response: z.union([
    z.object({ ships: z.array(InventoryTokenSchema) }),
    z.object({ ship: InventoryTokenSchema }),
    VoidSchema,
  ]),
} as const satisfies WsEventDef<any, any>
export type CustomizeTokenPayload = z.infer<typeof CustomizeTokenDef.payload>

export const CustomizeWeaponDef = {
  payload: z.object({
    action: z.enum(["list", "get", "upsert", "delete", "copy_preset"]),
    weaponId: z.string().optional(),
    weapon: WeaponJSONSchema.optional(),
    presetId: z.string().optional(),
  }),
  response: z.union([
    z.object({ weapons: z.array(WeaponJSONSchema) }),
    z.object({ weapon: WeaponJSONSchema }),
    VoidSchema,
  ]),
} as const satisfies WsEventDef<any, any>
export type CustomizeWeaponPayload = z.infer<typeof CustomizeWeaponDef.payload>

// ============================================================
// save 命名空间
// ============================================================

const SaveBuildSchema = z.object({
  $id: z.string(),
  metadata: z.object({
    name: z.string(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
  }),
  snapshot: GameRoomStateSchema,
  createdAt: z.number(),
  updatedAt: z.number().optional(),
})
export type SaveBuild = z.infer<typeof SaveBuildSchema>

export const SaveActionDef = {
  payload: z.object({
    action: z.enum(["list", "create", "load", "delete"]),
    saveId: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
  }),
  response: z.union([
    z.object({ saves: z.array(SaveBuildSchema) }),
    z.object({ save: SaveBuildSchema }),
    VoidSchema,
  ]),
} as const satisfies WsEventDef<any, any>
export type SaveActionPayload = z.infer<typeof SaveActionDef.payload>

// ============================================================
// asset 命名空间
// ============================================================

export const AssetUploadDef = {
  payload: z.object({
    type: z.enum(["ship_texture", "weapon_texture", "faction_flag"]),
    filename: z.string().min(1).max(255),
    mimeType: z.string(),
    data: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
  }),
  response: z.object({ assetId: z.string() }),
} as const satisfies WsEventDef<any, any>

export const AssetActionDef = {
  payload: z.object({
    action: z.enum(["list", "batch_get", "delete"]),
    assetIds: z.array(z.string()).optional(),
    assetId: z.string().optional(),
    type: z.enum(["ship_texture", "weapon_texture"]).optional(),
    ownerId: z.string().optional(),
    includeData: z.boolean().optional(),
  }),
  response: z.union([
    z.object({ assets: z.array(AssetListItemSchema) }),
    z.object({
      results: z.array(z.object({
        assetId: z.string(),
        info: AssetListItemSchema.nullable(),
        data: z.string().optional(),
      }))
    }),
    VoidSchema,
  ]),
} as const satisfies WsEventDef<any, any>
export type AssetActionPayload = z.infer<typeof AssetActionDef.payload>

// ============================================================
// preset 命名空间
// ============================================================

export const PresetListTokensDef = {
  payload: z.object({
    size: z.string().optional(),
    class: z.string().optional(),
  }),
  response: z.object({ presets: z.array(InventoryTokenSchema) }),
} as const satisfies WsEventDef<any, any>

export const PresetListWeaponsDef = {
  payload: z.object({
    size: z.string().optional(),
    damageType: z.string().optional(),
  }),
  response: z.object({ presets: z.array(WeaponJSONSchema) }),
} as const satisfies WsEventDef<any, any>

export const PresetGetTokenDef = {
  payload: z.object({ presetId: z.string() }),
  response: z.object({ preset: InventoryTokenSchema }),
} as const satisfies WsEventDef<any, any>

export const PresetGetWeaponDef = {
  payload: z.object({ presetId: z.string() }),
  response: z.object({ preset: WeaponJSONSchema }),
} as const satisfies WsEventDef<any, any>

// ============================================================
// game 命名空间
// ============================================================

export const GameActionDef = {
  payload: z.object({
    action: z.enum(["move", "rotate", "attack", "deviation", "shield_toggle", "shield_rotate", "vent", "end_turn", "advance_phase"]),
    tokenId: z.string(),
    forward: z.number().optional(),
    strafe: z.number().optional(),
    angle: z.number().optional(),
    active: z.boolean().optional(),
    direction: z.number().optional(),
    allocations: z.array(z.object({
      mountId: z.string(),
      targets: z.array(z.object({
        targetId: z.string(),
        shots: z.number(),
        quadrant: z.number().optional(),
      })),
    })).optional(),
  }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>
export type GameActionPayload = z.infer<typeof GameActionDef.payload>

export const GameQueryDef = {
  payload: z.object({
    type: z.enum(["targets", "movement", "ownership", "combat_state", "weapon_state"]),
    tokenId: z.string(),
    mountId: z.string().optional(),
  }),
  response: z.object({ result: z.any() }),
} as const satisfies WsEventDef<any, any>
export type GameQueryPayload = z.infer<typeof GameQueryDef.payload>

// ============================================================
// edit 命名空间（实例编辑，广播BattleLogEdit）
// ============================================================

export const EditTokenDef = {
  payload: z.object({
    action: z.enum(["modify", "remove", "heal", "damage", "restore", "reset", "rename"]),
    tokenId: z.string().optional(),
    token: CombatTokenSchema.optional(),
    path: z.string().optional(),
    value: z.any().optional(),
    amount: z.number().optional(),
    faction: z.string().optional(),
    position: PointSchema.optional(),
    heading: z.number().optional(),
    reason: z.string().optional(),
    displayName: z.string().optional(),
  }),
  response: z.union([
    z.object({ tokenId: z.string(), displayName: z.string().optional() }),
    VoidSchema,
  ]),
} as const satisfies WsEventDef<any, any>
export type EditTokenPayload = z.infer<typeof EditTokenDef.payload>

export const EditRoomDef = {
  payload: z.object({
    action: z.enum(["set_modifier", "remove_modifier", "force_end_turn", "finish_battle", "set_phase", "set_turn", "set_faction"]),
    key: z.string().optional(),
    value: z.number().optional(),
    faction: z.string().optional(),
    phase: GamePhaseSchema.optional(),
    turn: z.number().optional(),
    playerId: z.string().optional(),
  }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>
export type EditRoomPayload = z.infer<typeof EditRoomDef.payload>

// ============================================================
// deploy 命名空间（舰船部署，从预设创建实例）
// ============================================================

export const DeployTokenDef = {
  payload: z.object({
    preset: InventoryTokenSchema,
    position: PointSchema,
    heading: z.number().optional(),
    faction: z.string().optional(),
  }),
  response: z.object({ tokenId: z.string(), displayName: z.string() }),
} as const satisfies WsEventDef<any, any>
export type DeployTokenPayload = z.infer<typeof DeployTokenDef.payload>

// ============================================================
// faction 命名空间（派系浏览/CRUD）
// ============================================================

export const FactionListDef = {
  payload: z.object({}),
  response: z.object({ factions: z.array(FactionDefSchema) }),
} as const satisfies WsEventDef<any, any>

export const FactionGetDef = {
  payload: z.object({ factionId: z.string() }),
  response: z.object({ faction: FactionDefSchema.nullable() }),
} as const satisfies WsEventDef<any, any>

export const EditFactionCreateDef = {
  payload: z.object({ name: z.string(), color: z.string(), flagAssetId: z.string().optional(), flagData: z.string().optional() }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

export const EditFactionUpdateDef = {
  payload: z.object({ factionId: z.string(), name: z.string().optional(), color: z.string().optional(), flagAssetId: z.string().optional() }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

export const EditFactionDeleteDef = {
  payload: z.object({ factionId: z.string() }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

export const EditFactionReorderDef = {
  payload: z.object({ initiativeOrder: z.array(z.string()) }),
  response: VoidSchema,
} as const satisfies WsEventDef<any, any>

// ---- 旧 EditFactionDef 删除，替换为上面 4 个 ----
// ============================================================
// sync 命名空间（Patch 格式）
// ============================================================

export const PatchOpSchema = z.enum(["add", "remove", "replace", "move", "copy", "test"])
export type PatchOp = z.infer<typeof PatchOpSchema>

export const StatePatchSchema = z.object({
  op: PatchOpSchema,
  path: z.array(z.union([z.string(), z.number()])),
  value: z.any().optional(),
  old: z.any().optional(),
})
export type StatePatch = z.infer<typeof StatePatchSchema>

export const StatePatchPayloadSchema = z.object({
  patches: z.array(StatePatchSchema),
  timestamp: z.number(),
})
export type StatePatchPayload = z.infer<typeof StatePatchPayloadSchema>

export const SyncRequestFullDef = {
  payload: EmptySchema,
  response: GameRoomStateSchema,
} as const satisfies WsEventDef<any, any>

export const GameRollDiceDef = {
  payload: z.object({ diceType: z.string(), count: z.number().int().min(1).max(20) }),
  response: z.object({ diceType: z.string(), count: z.number(), results: z.array(z.number()), sum: z.number() }),
} as const satisfies WsEventDef<any, any>

// ============================================================
// BattleLog（战斗日志）
// ============================================================

export const BattleLogPayloadSchema = z.object({
  log: BattleLogEventSchema,
})
export type BattleLogPayload = z.infer<typeof BattleLogPayloadSchema>

// ============================================================
// WsEventDefinitions（合并后的接口）
// ============================================================

export const WsEventDefinitions = {
  "auth:login": AuthLoginDef,
  "auth:password": AuthPasswordDef,
  "auth:logout": AuthLogoutDef,
  "profile:get": ProfileGetDef,
  "profile:update": ProfileUpdateDef,
  "room:create": RoomCreateDef,
  "room:list": RoomListDef,
  "room:join": RoomJoinDef,
  "room:leave": RoomLeaveDef,
  "room:rejoin": RoomRejoinDef,
  "room:action": RoomActionDef,
  "room:get_assets": RoomGetAssetsDef,
  "room:delete": RoomDeleteDef,
  "customize:token": CustomizeTokenDef,
  "customize:weapon": CustomizeWeaponDef,
  "save:action": SaveActionDef,
  "asset:upload": AssetUploadDef,
  "asset:action": AssetActionDef,
  "preset:list_tokens": PresetListTokensDef,
  "preset:list_weapons": PresetListWeaponsDef,
  "preset:get_token": PresetGetTokenDef,
  "preset:get_weapon": PresetGetWeaponDef,
  "game:action": GameActionDef,
  "game:query": GameQueryDef,
  "game:roll_dice": GameRollDiceDef,
  "edit:token": EditTokenDef,
  "edit:room": EditRoomDef,
  "deploy:token": DeployTokenDef,
  "faction:list": FactionListDef,
  "faction:get": FactionGetDef,
  "edit:faction:create": EditFactionCreateDef,
  "edit:faction:update": EditFactionUpdateDef,
  "edit:faction:delete": EditFactionDeleteDef,
  "edit:faction:reorder": EditFactionReorderDef,
  "sync:request_full": SyncRequestFullDef,
} as const satisfies Record<string, WsEventDef<any, any>>

export type WsEventName = keyof typeof WsEventDefinitions
export type WsPayload<E extends WsEventName> = ExtractPayload<(typeof WsEventDefinitions)[E]>
export type WsResponseData<E extends WsEventName> = ExtractResponse<(typeof WsEventDefinitions)[E]>

// ============================================================
// 辅助函数
// ============================================================

export function validateWsPayload<E extends WsEventName>(
  event: E,
  payload: unknown
): { success: true; data: WsPayload<E> } | { success: false; error: string } {
  const schema = WsEventDefinitions[event]?.payload
  if (!schema) return { success: false, error: `Unknown event: ${event}` }
  const result = schema.safeParse(payload)
  if (result.success) return { success: true, data: result.data as WsPayload<E> }
  return { success: false, error: result.error.message }
}

export function validateWsResponse<E extends WsEventName>(
  event: E,
  data: unknown
): { success: true; data: WsResponseData<E> } | { success: false; error: string } {
  const schema = WsEventDefinitions[event]?.response
  if (!schema) return { success: false, error: `Unknown event: ${event}` }
  const result = schema.safeParse(data)
  if (result.success) return { success: true, data: result.data as WsResponseData<E> }
  return { success: false, error: result.error.message }
}

export function createWsResponse<T>(
  requestId: string,
  success: boolean,
  data?: T,
  error?: { code: string; message: string }
): WsResponse {
  return { requestId, success, data, error }
}

export function createWsBroadcast(type: string, payload: unknown): { type: string; timestamp: number; payload: unknown } {
  return { type, timestamp: Date.now(), payload }
}

// Patch 工具函数
export function createPatch(op: PatchOp, path: (string | number)[], value?: unknown, old?: unknown): StatePatch {
  return { op, path, value, old }
}

export function createPatchPayload(patches: StatePatch[]): StatePatchPayload {
  return { patches, timestamp: Date.now() }
}

// BattleLog 工具函数
export function createBattleLogEvent(
	type: string,
	data: Record<string, unknown> = {},
	timestamp?: number
): BattleLogEvent {
	return { type, data, timestamp: timestamp ?? Date.now() }
}