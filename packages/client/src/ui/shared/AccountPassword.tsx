/**
 * 账号密码设置：登录后可用。
 * 账号可以没有密码；已有密码时修改或移除需要当前密码。
 */

import React, { useEffect, useId, useState } from "react";
import { Button, Flex, Text, TextField } from "@radix-ui/themes";
import { Ellipsis, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import type { SocketNetworkManager } from "@/network";
import { notify } from "./Notification";

interface AccountPasswordProps {
	networkManager: SocketNetworkManager;
}

type FieldKey = "current" | "new" | "confirm" | "form";

const MIN_LENGTH = 6;

export const AccountPassword: React.FC<AccountPasswordProps> = ({ networkManager }) => {
	const [currentPassword, setCurrentPassword] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [busy, setBusy] = useState(false);
	/** 仅在保存或移除成功后可知，初始状态未知 */
	const [hasPassword, setHasPassword] = useState<boolean | null>(null);
	const [error, setError] = useState<{ field: FieldKey; message: string } | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [confirmRemove, setConfirmRemove] = useState(false);
	const baseId = useId();
	const ids = {
		current: `${baseId}-current`,
		new: `${baseId}-new`,
		confirm: `${baseId}-confirm`,
	};

	useEffect(() => {
		if (!confirmRemove) return;
		const timer = setTimeout(() => setConfirmRemove(false), 4000);
		return () => clearTimeout(timer);
	}, [confirmRemove]);

	const edit = (setter: (value: string) => void) => (value: string) => {
		setter(value);
		setError(null);
		setStatus(null);
	};

	const submit = async (remove: boolean) => {
		if (busy) return;
		if (!remove) {
			if (newPassword.length < MIN_LENGTH) {
				setError({ field: "new", message: `新密码至少 ${MIN_LENGTH} 位` });
				return;
			}
			if (newPassword !== confirmPassword) {
				setError({ field: "confirm", message: "两次输入不一致" });
				return;
			}
		}
		const current = currentPassword;
		setBusy(true);
		setError(null);
		setStatus(null);
		try {
			const result = await networkManager.setPassword(current, remove ? "" : newPassword);
			if (!result.success) {
				const message = result.error || (remove ? "移除失败" : "保存失败");
				setError({ field: !remove && message.startsWith("当前密码") ? "current" : "form", message });
				setConfirmRemove(false);
				notify.error(message);
				return;
			}
			setHasPassword(Boolean(result.hasPassword));
			setCurrentPassword("");
			setNewPassword("");
			setConfirmPassword("");
			setConfirmRemove(false);
			const text = result.hasPassword ? "密码已保存，下次登录须填写" : "密码已移除，登录可留空";
			setStatus(text);
			notify.success(text);
		} finally {
			setBusy(false);
		}
	};

	const saveDisabledReason = busy
		? "提交中"
		: !newPassword || !confirmPassword
			? "填写新密码与确认后保存"
			: hasPassword === true && !currentPassword
				? "先填写当前密码"
				: undefined;
	const removeDisabledReason = busy
		? "提交中"
		: hasPassword === false
			? "账号未设置密码"
			: !currentPassword
				? "先填写当前密码"
				: undefined;

	return (
		<Flex direction="column" gap="2">
			<Flex align="center" justify="between" gap="2">
				<Flex align="center" gap="2">
					<KeyRound size={14} aria-hidden="true" />
					<Text size="2" weight="bold">账号密码</Text>
				</Flex>
				<Text size="1" color={hasPassword ? "grass" : "gray"} className="radix-status-text" aria-live="polite">
					{hasPassword === null ? "需当前密码才能改" : hasPassword ? "已设置" : "未设置"}
				</Text>
			</Flex>
			<Text size="1" color="gray">
				未设置可直接登录；填写新密码即设置，已有密码需先填当前密码。
			</Text>

			{error?.field === "form" && (
				<Text role="alert" size="1" className="radix-field-error">{error.message}</Text>
			)}

			<Flex direction="column" gap="1">
				<TextField.Root
					id={ids.current}
					type="password"
					aria-label="当前密码"
					placeholder="当前密码（未设置可留空）"
					value={currentPassword}
					onChange={(e) => edit(setCurrentPassword)(e.target.value)}
					maxLength={128}
					disabled={busy}
					autoComplete="current-password"
					aria-invalid={error?.field === "current" || undefined}
				/>
				{error?.field === "current" && (
					<Text role="alert" size="1" className="radix-field-error">{error.message}</Text>
				)}
			</Flex>

			<Flex gap="2" className="radix-password-row">
				<Flex direction="column" gap="1" className="radix-password-cell">
					<TextField.Root
						id={ids.new}
						type="password"
						aria-label="新密码"
						placeholder={`新密码（至少 ${MIN_LENGTH} 位）`}
						value={newPassword}
						onChange={(e) => edit(setNewPassword)(e.target.value)}
						maxLength={128}
						disabled={busy}
						autoComplete="new-password"
						aria-invalid={error?.field === "new" || undefined}
					/>
					{error?.field === "new" && (
						<Text role="alert" size="1" className="radix-field-error">{error.message}</Text>
					)}
				</Flex>
				<Flex direction="column" gap="1" className="radix-password-cell">
					<TextField.Root
						id={ids.confirm}
						type="password"
						aria-label="确认新密码"
						placeholder="确认新密码"
						value={confirmPassword}
						onChange={(e) => edit(setConfirmPassword)(e.target.value)}
						maxLength={128}
						disabled={busy}
						autoComplete="new-password"
						aria-invalid={error?.field === "confirm" || undefined}
					/>
					{error?.field === "confirm" && (
						<Text role="alert" size="1" className="radix-field-error">{error.message}</Text>
					)}
				</Flex>
			</Flex>

			<Flex align="start" justify="between" gap="2" wrap="wrap">
				<Flex direction="column" gap="1">
					<Button size="1" disabled={Boolean(saveDisabledReason)} onClick={() => void submit(false)}>
						{busy && !confirmRemove ? (
							<Ellipsis size={14} className="radix-spin" aria-hidden="true" />
						) : (
							<ShieldCheck size={14} aria-hidden="true" />
						)}
						保存密码
					</Button>
					{saveDisabledReason && (
						<Text size="1" color="gray">{saveDisabledReason}</Text>
					)}
				</Flex>
				<Flex direction="column" align="end" gap="1">
					{confirmRemove ? (
						<Flex gap="2">
							<Button size="1" variant="soft" color="gray" disabled={busy} onClick={() => setConfirmRemove(false)}>
								取消
							</Button>
							<Button size="1" color="red" disabled={busy} onClick={() => void submit(true)} autoFocus>
								{busy ? <Ellipsis size={14} className="radix-spin" aria-hidden="true" /> : <ShieldOff size={14} aria-hidden="true" />}
								确认移除
							</Button>
						</Flex>
					) : (
						<Button
							size="1"
							variant="soft"
							color="red"
							disabled={Boolean(removeDisabledReason)}
							onClick={() => {
								setError(null);
								setStatus(null);
								setConfirmRemove(true);
							}}
						>
							<ShieldOff size={14} aria-hidden="true" />
							移除密码
						</Button>
					)}
					{!confirmRemove && removeDisabledReason && (
						<Text size="1" color="gray">{removeDisabledReason}</Text>
					)}
				</Flex>
			</Flex>

			{status && (
				<Text role="status" size="1" color="grass" className="radix-status-text">
					{status}
				</Text>
			)}
		</Flex>
	);
};

export default AccountPassword;
