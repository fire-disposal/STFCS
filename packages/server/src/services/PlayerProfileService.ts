import { presetShips, presetWeapons, type InventoryToken, type WeaponJSON, type GameSave } from "@vt/data";
import type { RoomArchive } from "@vt/data";
import { PlayerInfoService } from "./PlayerInfoService.js";
import { generateId } from "../utils/id.js";

/**
 * 旧存档的 saveJson 直接是房间状态；新存档的 saveJson 是 GameSave。
 * 统一成 GameSave，让旧档案也能列出来并载入。
 */
function normalizeSave(archive: RoomArchive): GameSave {
	const raw = archive.saveJson as unknown;
	if (raw && typeof raw === "object" && "$id" in raw && "snapshot" in raw) {
		return raw as GameSave;
	}
	return {
		$id: archive.$id,
		metadata: {
			name: archive.name,
			createdAt: archive.createdAt,
			updatedAt: archive.updatedAt,
		},
		snapshot: raw as GameSave["snapshot"],
		createdAt: archive.createdAt,
	};
}

export class PlayerProfileService {
	constructor(private playerInfoService: PlayerInfoService) { }

	async createAccount(userId: string, playerName?: string): Promise<void> {
		const existingShips = await this.playerInfoService.getShips(userId);
		if (existingShips.length > 0) {
			console.log(`[PlayerProfileService] 用户 ${playerName ?? userId} 已有 ${existingShips.length} 艘舰船，跳过预设导入`);
			return;
		}

		for (const preset of presetShips) {
			const ship: InventoryToken = {
				$id: generateId("ship", userId),
				$presetRef: preset.$id,
				spec: preset.spec,
				metadata: {
					...preset.metadata,
				},
			};
			await this.playerInfoService.addShip(userId, ship);
		}

		for (const preset of presetWeapons) {
			const weapon: WeaponJSON = {
				...JSON.parse(JSON.stringify(preset)),
				$id: generateId("weapon", userId),
			};
			await this.playerInfoService.addWeapon(userId, weapon);
		}

		console.log(`[PlayerProfileService] 已为用户 ${playerName ?? userId} 导入 ${presetShips.length} 艘舰船、${presetWeapons.length} 件武器`);
	}

	async getPlayerShips(userId: string): Promise<InventoryToken[]> {
		return await this.playerInfoService.getShips(userId);
	}

	async getPlayerWeapons(userId: string): Promise<WeaponJSON[]> {
		return await this.playerInfoService.getWeapons(userId);
	}

	async getPlayerShip(userId: string, shipId: string): Promise<InventoryToken | null> {
		const ships = await this.playerInfoService.getShips(userId);
		return ships.find((s) => s.$id === shipId) ?? null;
	}

	async getPlayerWeapon(userId: string, weaponId: string): Promise<WeaponJSON | null> {
		const weapons = await this.playerInfoService.getWeapons(userId);
		return weapons.find((w) => w.$id === weaponId) ?? null;
	}

	async deletePlayerShip(userId: string, shipId: string): Promise<boolean> {
		return await this.playerInfoService.deleteShip(userId, shipId);
	}

	async deletePlayerWeapon(userId: string, weaponId: string): Promise<boolean> {
		return await this.playerInfoService.deleteWeapon(userId, weaponId);
	}

	async createSave(userId: string, name: string, snapshot: GameSave["snapshot"]): Promise<GameSave> {
		const save: GameSave = {
			$id: generateId("save", userId),
			metadata: { name, createdAt: Date.now(), updatedAt: Date.now() },
			snapshot,
			createdAt: Date.now(),
		};

		const archive: RoomArchive = {
			$id: save.$id,
			name,
			saveJson: save,
			metadata: {
				roomId: snapshot.roomId,
				roomName: name,
				mapWidth: snapshot.map?.size?.width ?? 2000,
				mapHeight: snapshot.map?.size?.height ?? 2000,
				maxPlayers: Object.keys(snapshot.players).length,
				playerCount: Object.keys(snapshot.players).length,
				totalTurns: snapshot.turnCount,
				winnerFaction: snapshot.battleResult?.winnerFaction ?? undefined,
				gameDuration: Date.now() - snapshot.createdAt,
			},
			playerIds: Object.keys(snapshot.players),
			isAutoSave: false,
			tags: [],
			createdAt: Date.now(),
			updatedAt: Date.now(),
		};

		await this.playerInfoService.addRoomSave(userId, archive);
		return save;
	}

	async listSaves(userId: string): Promise<GameSave[]> {
		const archives = await this.playerInfoService.getRoomSaves(userId);
		return archives.map((a) => normalizeSave(a));
	}
}