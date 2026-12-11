/**
 * DMControlSidebarPanel - DM控制面板
 * 房主专用：回合推进、派系管理、阶段切换
 */

import React, { useRef, useEffect } from "react";
import { ChevronDown, ChevronUp, FastForward, ArrowRight } from "lucide-react";
import { Button, Flex, Text, Badge, Card, Separator } from "@radix-ui/themes";

import { textureManager } from "@/renderer/systems/TextureManager";
import { useGameAction } from "@/hooks/useGameAction";
import {
    useGamePlayers,
    useGamePhase,
    useGameTurnCount,
    useGameActiveFaction,
    useGamePlayerId,
    useGameState,
} from "@/state/stores/gameStore";
import { GamePhase, eliminationWinner } from "@vt/data";
import { notify } from "@/ui/shared/Notification";

export const DMControlSidebarPanel: React.FC = () => {
    const { send } = useGameAction();

    const players = useGamePlayers();
    const phase = useGamePhase();
    const turnCount = useGameTurnCount();
    const activeFaction = useGameActiveFaction();
    const gameState = useGameState();
    const playerId = useGamePlayerId();
    const currentPlayer = playerId ? players[playerId] : undefined;
    const isHost = currentPlayer?.role === "HOST" || gameState?.ownerId === playerId;

    const activeFactionPlayers = Object.values(players).filter(
        (p) => p.faction === activeFaction && p.connected
    );
    const totalCount = activeFactionPlayers.length;
    const readyCount = activeFactionPlayers.filter((p) => p.isReady).length;
    const allReady = totalCount > 0 && readyCount === totalCount;

    const prevAllReady = useRef(allReady);
    useEffect(() => {
        if (allReady && !prevAllReady.current) {
            notify.success("活跃派系全员就绪");
        }
        prevAllReady.current = allReady;
    }, [allReady]);

    if (!isHost) return null;
    if (gameState?.battleResult) return <Text size="2">推演已结束。可在顶栏保存战局，或载入结案前的存档。</Text>;
    const candidate = gameState ? eliminationWinner(gameState.tokens) : undefined;

    const handleAdvanceTurn = async () => {
        await send("edit:room", { action: "force_end_turn" });
    };

    const handleMoveFaction = async (index: number, direction: 1 | -1) => {
        const order = [...(gameState?.initiativeOrder ?? [])];
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= order.length) return;
        [order[index], order[targetIndex]] = [order[targetIndex], order[index]];
        await send("edit:faction:reorder", { initiativeOrder: order });
    };

    const factions = gameState?.factions ?? {};
    const initiativeOrder = gameState?.initiativeOrder ?? [];
    const currentIdx = activeFaction ? initiativeOrder.indexOf(activeFaction) : -1;
    const isLastFaction = currentIdx === initiativeOrder.length - 1;
    const currentDef = activeFaction ? factions[activeFaction] : undefined;
    const isActionPhase = phase === GamePhase.FACTION_ACTION;

    const getPhaseStyle = (p: GamePhase) => {
        if (p === GamePhase.SETTLEMENT) return { bg: "rgba(245,158,11,0.15)", color: "#f59e0b" };
        return { bg: "rgba(74,158,255,0.15)", color: "#4a9eff" };
    };
    const ps = getPhaseStyle(phase);

    return (
        <Flex direction="column" gap="2" style={{ height: "100%" }}>
            <Flex align="center" gap="2" style={{ flexShrink: 0 }}>
                <Badge color="gold" size="1">DM</Badge>
                <Text size="2" weight="bold">控制面板</Text>
            </Flex>

            <Card style={{ padding: "8px 10px" }}>
                <Flex justify="between" align="center" mb="2">
                    <Text size="1" weight="bold" color="gray">回合 {turnCount}</Text>
                    <Badge size="1" style={{ background: ps.bg, color: ps.color }}>
                        {phase === GamePhase.FACTION_ACTION ? "派系行动" : phase === GamePhase.SETTLEMENT ? "结算" : phase}
                    </Badge>
                </Flex>
                {currentDef && (
                    <Flex align="center" gap="2" mt="1">
					<span style={{ width: 12, height: 12, borderRadius: 3, background: currentDef.flagAssetId ? `url(${textureManager.getTextureUrl(currentDef.flagAssetId)}) center/cover` : currentDef.color, flexShrink: 0 }} />
                        <Text size="1" weight="bold">{currentDef.name}</Text>
                        <Text size="1" color="gray">行动中</Text>
                    </Flex>
                )}
                {isActionPhase && activeFaction && totalCount > 0 && (
                    <Flex justify="between" align="center" mt="1">
                        <Text size="1" color={allReady ? "green" : "gray"}>
                            {allReady ? "✓ 全员就绪" : `就绪 ${readyCount}/${totalCount}`}
                        </Text>
                    </Flex>
                )}
            </Card>

            {initiativeOrder.length > 0 && (
                <Card style={{ padding: "6px 8px" }}>
                    <Text size="1" color="gray" mb="2">先攻顺序</Text>
                    <Flex direction="column" gap="1">
                        {initiativeOrder.map((fid, idx) => {
                            const def = factions[fid];
                            const isActive = idx === currentIdx;
                            const done = idx < currentIdx;
                            return (
                                <Flex key={fid} align="center" gap="2" style={{
                                    padding: "4px 6px", borderRadius: 4,
                                    background: isActive ? "rgba(74,158,255,0.12)" : "transparent",
                                    opacity: done ? 0.45 : 1,
                                }}>
                                    <Text size="1" color="gray" style={{ width: 14, textAlign: "center" }}>{idx + 1}</Text>
                                    <span style={{ width: 10, height: 10, borderRadius: 2, background: def?.flagAssetId ? `url(${textureManager.getTextureUrl(def.flagAssetId)}) center/cover` : def?.color ?? "#888", flexShrink: 0 }} />
                                    <Text size="1" style={{ flex: 1, fontWeight: isActive ? 700 : 400 }}>{def?.name ?? fid}</Text>
                                    <Flex direction="column" gap="0">
                                        <button onClick={() => handleMoveFaction(idx, -1)} disabled={idx === 0}
                                            style={{ border: "none", background: "transparent", color: idx === 0 ? "#333" : "#6b8aaa", cursor: idx === 0 ? "default" : "pointer", padding: 0, lineHeight: 1, display: "flex" }}>
                                            <ChevronUp size={10} />
                                        </button>
                                        <button onClick={() => handleMoveFaction(idx, 1)} disabled={idx === initiativeOrder.length - 1}
                                            style={{ border: "none", background: "transparent", color: idx === initiativeOrder.length - 1 ? "#333" : "#6b8aaa", cursor: idx === initiativeOrder.length - 1 ? "default" : "pointer", padding: 0, lineHeight: 1, display: "flex" }}>
                                            <ChevronDown size={10} />
                                        </button>
                                    </Flex>
                                    {isActive && <ArrowRight size={12} style={{ color: "#4a9eff" }} />}
                                </Flex>
                            );
                        })}
                    </Flex>
                </Card>
            )}

            <Button size="2" variant="solid"
                color={isLastFaction ? "red" : "blue"}
                onClick={handleAdvanceTurn}
                disabled={!initiativeOrder.length}
                style={{ width: "100%", fontWeight: 600 }}>
                <FastForward size={14} />
                {isActionPhase ? (isLastFaction ? "结算回合" : "下一派系") : `开始第 ${turnCount + 1} 回合`}
            </Button>

            <Separator size="4" />

            <Card style={{ padding: "6px 8px" }}>
                <Text as="p" size="1" color="gray">歼灭目标：至少两方参战，消灭其他派系的全部舰船。</Text>
                {candidate !== undefined && (
                    <Button mt="2" size="2" onClick={() => send("edit:room", { action: "finish_battle" })}>
                        {candidate === null ? "确认全灭平局" : `确认${factions[candidate]?.name ?? candidate}获胜`}
                    </Button>
                )}
            </Card>

            <Card style={{ padding: "6px 8px" }}>
                <Text size="1" color="gray" mb="2">阶段切换</Text>
                <Flex gap="1" wrap="wrap">
                    <Button size="1" variant="soft" onClick={() => send("edit:room", { action: "set_phase", phase: "FACTION_ACTION" })}>派系行动</Button>
                    <Button size="1" variant="soft" color="amber" onClick={() => send("edit:room", { action: "set_phase", phase: "SETTLEMENT" })}>结算</Button>
                </Flex>
            </Card>
        </Flex>
    );
};

export default DMControlSidebarPanel;
